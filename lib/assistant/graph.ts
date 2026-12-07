import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { callJson, getProviderStatus } from "@/lib/ai";
import { searchAssets } from "@/lib/assets/providers";
import { searchSfxLibrary } from "@/lib/sfx/library";
import { emptyCore, type EditorCore } from "@/lib/editor/types";
import {
  MAX_ASSET_CANDIDATES,
  MAX_ASSET_INTENTS,
  assetDescriptors,
  isDeferredCommand,
  localAssetIntents,
  mightNeedAssets,
  rankCandidates,
  simplerQueries,
  validAssetCommands,
  validDeferredCommand,
} from "./assets";
import { resolveCommands } from "./commands";
import { planLocally } from "./local";
import {
  ASSET_INTENT_SYSTEM,
  ASSISTANT_SYSTEM,
  buildAssetPrompt,
  isAssistantReply,
} from "./prompt";
import { snapshotToCore } from "./snapshot";
import type {
  AssetCandidate,
  AssetDescriptor,
  AssetIntent,
  AssetKind,
  AssistantCommand,
  AssistantReply,
  AssistantResponse,
  TimelineSnapshot,
} from "./types";

interface HistoryTurn {
  role: string;
  content: string;
}

/** Last-write-wins channel with a default value (LangGraph requires a reducer for defaults). */
const latest = <T>(fallback: () => T) =>
  Annotation<T>({ reducer: (_current: T, update: T) => update, default: fallback });

const ASSET_KINDS = new Set<AssetKind>(["video", "image", "sticker", "audio"]);

/** Upper bound on commands one reply may dispatch; larger plans get trimmed. */
const MAX_REPLY_COMMANDS = 24;

/**
 * Asset-aware assistant state machine:
 *
 *   START → prepare ─┬─ discover → search ─┐
 *                    ├─ search ────────────┤→ generate → verify → END
 *                    └─────────────────────┘        │         └→ retry → generate
 *                                                  │         └→ fallback → END
 *                                             no model ─────────┘
 *
 * `prepare` always produces a local plan, so every path ends with a usable reply.
 * The discover/search branch finds licensed stock media before the model writes
 * its multi-step edit plan; the browser imports any chosen candidate locally.
 */
const AssistantState = Annotation.Root({
  prompt: Annotation<string>(),
  snapshot: Annotation<TimelineSnapshot>(),
  history: Annotation<HistoryTurn[]>(),
  core: latest<EditorCore>(emptyCore),
  inventory: latest<AssetDescriptor[]>(() => []),
  plan: latest<AssistantReply>(() => ({ message: "", commands: [] })),
  intents: latest<AssetIntent[]>(() => []),
  searchNote: latest<string>(() => ""),
  candidates: latest<AssetCandidate[]>(() => []),
  draft: latest<AssistantReply | null>(() => null),
  mode: latest<"ai" | "local">(() => "local"),
  note: latest<string>(() => ""),
  attempt: Annotation<number>({
    reducer: (current, update) => current + update,
    default: () => 0,
  }),
  accepted: latest<boolean>(() => false),
  /** False once the model's reply is unusable and retrying would only be slower. */
  usable: latest<boolean>(() => true),
  reply: latest<AssistantReply | null>(() => null),
});

type State = typeof AssistantState.State;

function prepare(state: State) {
  const core = snapshotToCore(state.snapshot);
  return {
    core,
    inventory: assetDescriptors(state.snapshot),
    plan: planLocally(state.prompt, core),
    intents: localAssetIntents(state.prompt),
  };
}

/** Ask the model what media, if any, this request actually needs. */
async function discover(state: State) {
  try {
    const result = await callJson<unknown>(
      ASSET_INTENT_SYSTEM,
      JSON.stringify({
        request: state.prompt,
        conversation: state.history.slice(-6),
        mediaBin: state.inventory.map(({ name, kind, duration, used }) => ({
          name,
          kind,
          duration,
          used,
        })),
        frame: state.snapshot.aspect,
      }),
      null,
      0.3,
    );
    const raw = (result as { searches?: unknown; reason?: unknown } | null)?.searches;
    const searches = Array.isArray(raw)
      ? raw
          .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
          .map((item) => ({
            query: String(item.query ?? "").trim().slice(0, 80),
            kind: String(item.kind ?? "") as AssetKind,
          }))
          .filter((item) => item.query.length >= 3 && ASSET_KINDS.has(item.kind))
          .slice(0, MAX_ASSET_INTENTS)
      : [];
    return {
      intents: searches,
      searchNote: searches.length
        ? String((result as { reason?: unknown })?.reason ?? "").slice(0, 160)
        : "The request can be done with existing media.",
    };
  } catch {
    return { intents: state.intents, searchNote: "Used the local media guess." };
  }
}

/** Search the free providers on the server; only bytes stay in the browser. */
async function search(state: State) {
  const seen = new Set<string>();
  const intents = state.intents.filter((intent) => {
    const key = `${intent.kind}:${intent.query.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, MAX_ASSET_INTENTS);
  if (intents.length === 0) return { candidates: [] };

  const collect = async (queries: { query: string; kind: AssetKind }[]) => {
    const settled = await Promise.allSettled(
      queries.map((intent) => searchAssets({ query: intent.query, kind: intent.kind, offset: 0 })),
    );
    const found: import("@/lib/assets").AssetResult[] = [];
    for (const outcome of settled) {
      if (outcome.status !== "fulfilled") continue;
      found.push(...outcome.value.results);
    }
    // Sound effects come from the CC0 free-sfx-library first: its catalogue
    // knows what each file is (name, category, source), so the ranked
    // candidates the model picks from are real whooshes and risers rather
    // than whatever field recording a title match returns.
    const effectQueries = queries.filter((intent) => intent.kind === "audio");
    if (effectQueries.length > 0) {
      const sfx = await Promise.allSettled(
        effectQueries.map((intent) => searchSfxLibrary(intent.query, 4)),
      );
      for (const outcome of sfx) {
        if (outcome.status !== "fulfilled") continue;
        found.push(...outcome.value);
      }
    }
    return found;
  };

  let results = await collect(intents);
  const preferred = intents[0]?.kind;

  // Free providers (especially Commons) match titles literally. A specific
  // phrase like "drone shot over mountain peaks" can return nothing while
  // "mountain peaks" works, so retry with simpler slices of the same request.
  if (results.length === 0) {
    const fallbacks = [
      ...new Set([
        ...localAssetIntents(state.prompt).map((intent) => intent.query),
        ...intents.flatMap((intent) => simplerQueries(intent.query)),
      ]),
    ]
      .filter((query) => query.length >= 3)
      .slice(0, 2)
      .map((query) => ({ query, kind: preferred ?? "video" as AssetKind }));
    if (fallbacks.length) results = await collect(fallbacks);
  }

  // Footage libraries carry few named people or places; Commons usually has
  // stills of them. A still sequence with captions beats an empty result.
  if (results.length === 0 && preferred === "video") {
    const fallbackQueries = [
      ...new Set([...localAssetIntents(state.prompt).map((intent) => intent.query), ...intents.map((intent) => intent.query)]),
    ]
      .filter((query) => query.length >= 3)
      .slice(0, 2)
      .map((query) => ({ query, kind: "image" as AssetKind }));
    if (fallbackQueries.length) results = await collect(fallbackQueries);
  }

  const byUrl = new Set<string>();
  const unique: AssetCandidate[] = [];
  for (const asset of results) {
    if (byUrl.has(asset.url)) continue;
    byUrl.add(asset.url);
    unique.push({ ...asset, ref: `S${unique.length + 1}` });
  }
  return {
    candidates: rankCandidates(unique, preferred, intents[0]?.query)
      .slice(0, MAX_ASSET_CANDIDATES)
      .map((asset, index) => ({ ...asset, ref: `S${index + 1}` })),
  };
}

async function draft(state: State) {
  const status = getProviderStatus();
  if (!status.configured) return { draft: null };

  const payload = JSON.stringify({
    correction: state.note || undefined,
    conversation: state.history.slice(-8),
    request: state.prompt,
    timeline: state.snapshot,
  });
  const system =
    ASSISTANT_SYSTEM +
    buildAssetPrompt(state.inventory, state.candidates, state.searchNote);

  try {
    // Planning is a precision task: a low temperature keeps clip numbers and
    // times anchored to the snapshot instead of drifting into inventions.
    const candidate = await callJson<unknown>(system, payload, null, 0.15);
    if (!isAssistantReply(candidate)) throw new Error("Malformed assistant response");
    // One reply may lay down a full sequence (topic requests want clips,
    // captions and music), but it stays bounded so a runaway model cannot
    // queue an unbounded batch. Say so when a plan is truncated.
    const commands = candidate.commands.slice(0, MAX_REPLY_COMMANDS);
    const dropped = candidate.commands.length - commands.length;
    if (dropped > 0) {
      state.note = `The plan was trimmed to the first ${MAX_REPLY_COMMANDS} commands (${dropped} more were dropped).`;
    }
    // A model can answer a request for new media with a clarifying question
    // instead of a useAsset command. The local planner already knows how to
    // search, import and place that media, so hand the whole request to it.
    if (
      mightNeedAssets(state.prompt) &&
      state.plan.commands.some((cmd) => cmd?.type === "useAsset") &&
      !commands.some((cmd) => cmd?.type === "useAsset")
    ) {
      return { draft: null, note: "The model omitted the requested media; used the local media plan." };
    }
    return {
      draft: {
        message: candidate.message.trim(),
        plan: (candidate.plan ?? []).slice(0, 6).map((step) => String(step).trim()).filter(Boolean),
        commands,
      },
      mode: "ai" as const,
    };
  } catch {
    return { draft: null, note: "The model response was unusable." };
  }
}

function verify(state: State) {
  const commands = state.draft?.commands ?? [];
  /**
   * Accept a plan per command, not all-or-nothing: one bad command in a
   * twelve-step plan used to throw the whole reply away and fall back to the
   * local planner, which understands far less. Valid commands survive, the
   * rest are dropped and noted.
   */
  const usable: AssistantCommand[] = [];
  let assetOk = true;
  for (const cmd of commands) {
    if (!cmd) continue;
    if (isDeferredCommand(cmd)) {
      if (cmd.type === "useAsset") {
        if (validAssetCommands([cmd], state.core, state.candidates)) usable.push(cmd);
        else assetOk = false;
      } else if (validDeferredCommand(cmd)) {
        usable.push(cmd);
      } else {
        assetOk = false;
      }
      continue;
    }
    if (resolveCommands([cmd], state.core).length > 0) usable.push(cmd);
  }
  const dropped = commands.length - usable.length;
  if (commands.length > 0 && usable.length === 0) {
    return { accepted: false, note: "None of those commands matched the timeline or the available assets." };
  }
  // A model that answers with only a clarifying question applies no edit. The
  // local planner already understands these requests, so use it instead of
  // spending a second slow round trip on the same question.
  if (commands.length === 0 && state.plan.commands.length > 0) {
    return {
      accepted: false,
      usable: false,
      note: "The model asked for more detail; used the local edit plan.",
    };
  }
  return {
    accepted: true,
    reply: state.draft
      ? {
          ...state.draft,
          commands: usable,
          ...(dropped > 0 && !assetOk
            ? { message: `${state.draft.message} Dropped ${dropped} command${dropped === 1 ? "" : "s"} that didn't fit the timeline.`.trim() }
            : {}),
        }
      : null,
    note: dropped > 0 ? `Dropped ${dropped} command${dropped === 1 ? "" : "s"} that didn't fit the timeline.` : undefined,
  };
}

function retry() {
  return { attempt: 1 };
}

function fallback(state: State) {
  const plan = state.plan;
  return {
    reply: {
      ...plan,
      plan: plan.plan?.length
        ? plan.plan
        : resolveCommands(plan.commands, state.core).map((item) => item.label),
    },
    mode: "local" as const,
  };
}

function routePrepare(state: State): "discover" | "search" | "generate" {
  // Auto-edit requests ("remove the silence") need no media discovery — skip
  // straight to plan generation and save a model round trip.
  if (state.plan.commands.some((cmd) => isDeferredCommand(cmd) && cmd.type !== "useAsset")) {
    return "generate";
  }
  if (getProviderStatus().configured && mightNeedAssets(state.prompt)) return "discover";
  if (state.intents.length > 0) return "search";
  return "generate";
}

function routeDiscover(state: State): "search" | "generate" {
  return state.intents.length > 0 ? "search" : "generate";
}

function routeDraft(state: State): "verify" | "fallback" {
  return state.draft ? "verify" : "fallback";
}

function routeVerify(state: State): "retry" | "fallback" | typeof END {
  if (state.accepted) return END;
  if (!state.usable) return "fallback";
  return state.attempt >= 1 ? "fallback" : "retry";
}

const workflow = new StateGraph(AssistantState)
  .addNode("prepare", prepare)
  .addNode("discover", discover)
  .addNode("search", search)
  .addNode("generate", draft)
  .addNode("verify", verify)
  .addNode("retry", retry)
  .addNode("fallback", fallback)
  .addEdge(START, "prepare")
  .addConditionalEdges("prepare", routePrepare, ["discover", "search", "generate"])
  .addConditionalEdges("discover", routeDiscover, ["search", "generate"])
  .addEdge("search", "generate")
  .addConditionalEdges("generate", routeDraft, ["verify", "fallback"])
  .addConditionalEdges("verify", routeVerify, ["retry", "fallback", END])
  .addEdge("retry", "generate")
  .addEdge("fallback", END);

export const assistantGraph = workflow.compile();

/** Fold a finished run into the response shape the browser expects. */
function responseOf(result: Partial<State>): AssistantResponse {
  const status = getProviderStatus();
  return {
    reply: result.reply ?? { message: "I couldn't plan that edit.", commands: [] },
    mode: result.mode ?? "local",
    provider: result.mode === "ai" ? status.provider : null,
    assets: result.candidates ?? [],
    engine: "langgraph",
    note: result.note ? String(result.note).slice(0, 200) : undefined,
  };
}

export async function runAssistant(input: {
  prompt: string;
  snapshot: TimelineSnapshot;
  history: HistoryTurn[];
}): Promise<AssistantResponse> {
  const result = await assistantGraph.invoke(input);
  return responseOf(result);
}

/** Human-readable label for a graph node, shown live in the composer. */
export function nodeLabel(node: string): string {
  switch (node) {
    case "prepare":
      return "Reading the timeline";
    case "discover":
      return "Deciding what media is missing";
    case "search":
      return "Searching licensed stock";
    case "generate":
      return "Writing the edit plan";
    case "verify":
      return "Checking the plan against the timeline";
    case "retry":
      return "Retrying the plan";
    case "fallback":
      return "Switching to the local planner";
    default:
      return "Working";
  }
}

/** One progress tick emitted while the graph runs. */
export interface AssistantStreamEvent {
  /** The graph node that just ran, or "done"/"error" for the final tick. */
  stage: string;
  label: string;
  /** Set on the final tick. */
  result?: AssistantResponse;
  /** Set on the "error" tick. */
  error?: string;
}

/**
 * Stream graph progress. `streamMode: ["updates","values"]` gives both the
 * node name that just ran (for the live trace) and a full state snapshot (so
 * the final chunk is the finished run, including stock candidates).
 */
export async function* streamAssistant(input: {
  prompt: string;
  snapshot: TimelineSnapshot;
  history: HistoryTurn[];
}): AsyncGenerator<AssistantStreamEvent> {
  let latest: Partial<State> = {};
  try {
    const stream = await assistantGraph.stream(input, {
      streamMode: ["updates", "values"],
      subgraphs: false,
    });
    for await (const chunk of stream as AsyncIterable<unknown>) {
      // Multiple stream modes yield [mode, payload] pairs.
      const isPair = Array.isArray(chunk) && chunk.length === 2;
      const mode = isPair ? String((chunk as unknown[])[0]) : "values";
      const payload = (isPair ? (chunk as unknown[])[1] : chunk) as unknown;

      if (mode === "updates") {
        if (payload && typeof payload === "object") {
          for (const node of Object.keys(payload as Record<string, unknown>)) {
            yield { stage: node, label: nodeLabel(node) };
          }
        }
        continue;
      }

      if (payload && typeof payload === "object" && !Array.isArray(payload)) {
        latest = payload as Partial<State>;
      }
    }
  } catch (error) {
    yield {
      stage: "error",
      label: "The request failed",
      error: error instanceof Error ? error.message : "Assistant request failed",
    };
    return;
  }

  yield { stage: "done", label: "Ready", result: responseOf(latest) };
}
