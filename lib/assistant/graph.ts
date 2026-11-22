import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { callJson, getProviderStatus } from "@/lib/ai";
import { searchAssets } from "@/lib/assets/providers";
import { emptyCore, type EditorCore } from "@/lib/editor/types";
import {
  MAX_ASSET_CANDIDATES,
  MAX_ASSET_INTENTS,
  assetDescriptors,
  localAssetIntents,
  mightNeedAssets,
  rankCandidates,
  simplerQueries,
  validAssetCommands,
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
    const candidate = await callJson<unknown>(system, payload);
    if (!isAssistantReply(candidate)) throw new Error("Malformed assistant response");
    const commands = candidate.commands.slice(0, 14);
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
  const ordinary = commands.filter((cmd) => cmd?.type !== "useAsset");
  const resolved = resolveCommands(ordinary, state.core);
  const assetsOk = validAssetCommands(commands, state.core, state.candidates);
  if (commands.length > 0 && (resolved.length !== ordinary.length || !assetsOk)) {
    return { accepted: false, note: "Some commands did not match the timeline or the available assets." };
  }
  return { accepted: true, reply: state.draft };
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

export async function runAssistant(input: {
  prompt: string;
  snapshot: TimelineSnapshot;
  history: HistoryTurn[];
}): Promise<AssistantResponse> {
  const result = await assistantGraph.invoke(input);
  const status = getProviderStatus();

  return {
    reply: result.reply ?? { message: "I couldn't plan that edit.", commands: [] },
    mode: result.mode,
    provider: result.mode === "ai" ? status.provider : null,
    assets: result.candidates,
    engine: "langgraph",
  };
}
