/**
 * Shared, DOM-free helpers for the asset-aware assistant. Used by the
 * LangGraph nodes on the server and by the browser-side command resolver.
 */
import type { AssetKind } from "@/lib/assets";
import type { EditorCore } from "@/lib/editor/types";
import {
  AUTO_COMMAND_TYPES,
  type AssetDescriptor,
  type AssetIntent,
  type AssistantCommand,
  type AssetCandidate,
  type TimelineSnapshot,
} from "./types";

const MEDIA_WORDS: { kind: AssetKind; pattern: RegExp }[] = [
  { kind: "audio", pattern: /\b(music|song|track|audio|sound\s*effect|sfx|soundtrack|voice\s*over|ambience|beat)\b/i },
  { kind: "sticker", pattern: /\b(sticker|emoji|gif|animated\s*sticker)\b/i },
  { kind: "image", pattern: /\b(photo|image|picture|still|backdrop|image\s*overlay|thumbnail)\b/i },
  { kind: "video", pattern: /\b(video|videos|footage|shot|shots|clip|clips|b-roll|broll|background|stock|film|films|movie|movies|documentary|doc|reel|reels|montage|slideshow)\b/i },
];

const ASK_ACTION = /\b(add|insert|place|put|overlay|find|search|get|grab|fetch|download|bring\s+in|drop\s+in|need|want|use|make|create|build|generate|produce|shoot|assemble|compile|write|design|storyboard)\b/i;
const EXISTING_REF = /\b(clip|segment|track|element)\s*#?\d+\b|\b(this|that|selected|current|it)\b/i;

/**
 * Creation scaffolding: "make me a 5 minute video on X" is a request to
 * assemble media about X, not an edit to what already exists. The verbs and
 * filler words around them carry no search value — only the topic does.
 */
const CREATION_VERB = /^\s*(?:please\s+)?(?:can|could|would)\s+you\s+/i;
const CREATE = /^\s*(?:make|create|build|generate|produce|shoot|assemble|compile|write|design|storyboard|cut)\s+(?:me\s+|us\s+)?(?:a|an|the|some|new|one)?\s*/i;
const DURATION = /^[\d.:]+\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b\s*/i;
const MEDIA_NOUN = /^(?:short|long|full|quick|full-length|feature|mini|micro)?\s*(?:video|videos|film|films|movie|movies|edit|edits|documentary|doc|essay|montage|reel|reels|clip|clips|piece|sequence|storyboard|animation|motion graphic|slideshow|video essay|video montage|video edit|video documentary)\b\s*/i;
const TOPIC_PREP = /^(?:on|about|of|for|covering|regarding|re|featuring|with|showcasing|explaining)\s+(?:a|an|the|some)?\s*/i;
const ARTICLES = /^(?:a|an|the|some)\s+/i;

/** Nouns that mark a request as one for assembled media about a subject. */
const SUBJECT_MEDIA_NOUN = /\b(video|videos|footage|film|films|movie|movies|documentary|doc|reel|reels|montage|slideshow|edit|edits|essay|clip|clips)\b/i;

/**
 * The subject of a creation request: "make a 5 minute video on Malala
 * Yousufzai" -> "Malala Yousufzai". Returns null when the request is not a
 * creation request or no topic can be isolated.
 */
export function topicQueryFromText(text: string): string | null {
  if (!SUBJECT_MEDIA_NOUN.test(text)) return null;
  let query = text
    .trim()
    .replace(/[“”"'`]/g, "")
    .replace(/\s+/g, " ")
    .replace(/[?!.,;:]+\s*$/, "");

  if (!/\b(make|create|build|generate|produce|shoot|assemble|compile|write|design|storyboard)\b/i.test(query)) {
    return null;
  }
  query = query.replace(CREATION_VERB, "").replace(CREATE, "");
  // Peel durations ("5 minute", "90 seconds") before and after the media noun.
  for (let i = 0; i < 4; i += 1) {
    const before = query;
    query = query.replace(DURATION, "").replace(MEDIA_NOUN, "").replace(TOPIC_PREP, "").replace(ARTICLES, "");
    if (before === query) break;
  }
  query = query.trim();
  if (query.length < 3) return null;
  return query.slice(0, 80);
}

export function assetKindFromText(text: string): AssetKind | null {
  return MEDIA_WORDS.find((entry) => entry.pattern.test(text))?.kind ?? null;
}

/** True when the request may require media that is not in the project yet. */
export function mightNeedAssets(prompt: string): boolean {
  if (!ASK_ACTION.test(prompt)) return false;
  const kind = assetKindFromText(prompt);
  if (!kind) return false;
  // "add music under this", "put a beat behind it": the music is new media even
  // though "this/it" refers to the existing picture. Never treat that as an
  // edit to an already imported audio clip.
  const NEW_AUDIO = /\b(add|insert|place|put|find|search|get|grab|fetch|download|bring\s+in|drop\s+in|need|want)\b/i;
  if (kind === "audio" && NEW_AUDIO.test(prompt)) return true;
  // "move clip 2", "make this clip mono" — wording about what already exists.
  if (EXISTING_REF.test(prompt) && !/\b(stock|find|search|download|new|some|a\s+)\b/i.test(prompt)) return false;
  return true;
}

/** Pull a usable stock search phrase out of a natural-language request. */
export function assetQueryFromText(text: string): string {
  // "make a 5 minute video on Malala" searches for Malala, not for the verb.
  const topic = topicQueryFromText(text);
  if (topic) return topic;

  let query = text
    // Durations ("5 minute", "90 seconds") never belong in a search query.
    .replace(/\b\d+(?:\.\d+)?\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b/gi, " ")
    .replace(/^\s*(?:please\s+)?(?:can|could|would)\s+you\s+/i, "")
    .replace(/^\s*(?:i\s+(?:want|need)\s+(?:to\s+)?)/i, "")
    .replace(/^\s*(?:add|insert|place|put|overlay|find|search\s+for?|get|grab|fetch|download|bring\s+in|drop\s+in|use|need|want)\s+/i, "")
    .replace(/^\s*(?:me\s+)?(?:a|an|some|the|new)\s+/i, "")
    // "music under this at 0.4 volume" is a query for music, not for the clip
    // underneath it or for the numeric volume instruction.
    .replace(/\b(?:under|behind|beneath|over)\s+(?:this|that|it|the\s+(?:video|clip|footage|edit|sequence))\b.*$/i, "")
    .replace(/\b(?:at|with)\s+\d+(?:\.\d+)?\s*(?:%|percent)?\s*volume\b.*$/i, "")
    .replace(/\bvolume\s+(?:at|to)\s+\d+(?:\.\d+)?\s*(?:%|percent)?\b.*$/i, "")
    .replace(/\b(?:to\s+)?(?:the\s+)?(?:timeline|frame|canvas|sequence|layer|lane|project)\b.*$/i, "")
    .replace(/\band\s+(?:add|place|put|overlay|insert|use)\s+it\b.*$/i, "")
    .replace(/\b(?:at\s+(?:the\s+)?playhead|on\s+(?:top|frame)|as\s+(?:an?\s+)?(?:overlay|b-roll|broll))\b.*$/i, "")
    .replace(/[“”"'`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (query.length > 80) query = query.slice(0, 80).trim();
  return query;
}

/** Deterministic fallback when there is no provider or the model declines. */
export function localAssetIntents(prompt: string): AssetIntent[] {
  if (!mightNeedAssets(prompt)) return [];
  const kind = assetKindFromText(prompt);
  const query = assetQueryFromText(prompt);
  if (!kind || query.length < 3) return [];
  return [{ query, kind }];
}

/** The media bin as the model sees it: names and usage, never blob URLs. */
export function assetDescriptors(snapshot: TimelineSnapshot): AssetDescriptor[] {
  const used = new Map<string, number>();
  for (const segment of snapshot.segments) used.set(segment.clipId, (used.get(segment.clipId) ?? 0) + 1);
  for (const element of snapshot.elements) {
    if (element.clipId) used.set(element.clipId, (used.get(element.clipId) ?? 0) + 1);
  }
  for (const audio of snapshot.audioLayers) used.set(audio.clipId, (used.get(audio.clipId) ?? 0) + 1);
  return snapshot.clips.map((clip) => ({
    ...clip,
    used: used.get(clip.id) ?? 0,
  }));
}

export function candidateMap(candidates: AssetCandidate[]): Map<string, AssetCandidate> {
  return new Map(candidates.map((candidate) => [candidate.ref.toLowerCase(), candidate]));
}

const STOP_WORDS = new Set([
  "add", "find", "some", "with", "that", "this", "from", "into", "over", "shot",
  "shots", "video", "footage", "image", "photo", "picture", "music", "audio",
  "track", "sound", "background", "stock", "clip", "clips",
]);

/** Shorter queries tend to match Wikimedia/Openverse titles better. */
export function simplerQueries(query: string): string[] {
  const words = query.toLowerCase().replace(/[^\w\s-]/g, " ").split(/\s+/).filter(Boolean);
  if (words.length <= 3) return [];
  const unique = [...new Set([
    words.slice(0, 2).join(" "),
    words.slice(-2).join(" "),
    words.slice(0, 3).join(" "),
  ])];
  return unique.filter((value) => value.length >= 3 && value !== query.toLowerCase());
}

/** Cheap relevance ranking for query-driven imports without an AI provider. */
export function rankCandidates(
  results: AssetCandidate[],
  preferred?: AssetKind,
  query?: string,
): AssetCandidate[] {
  const tokens = (query ?? "")
    .toLowerCase()
    .split(/[^\w]+/)
    .filter((word) => word.length > 3 && !STOP_WORDS.has(word));
  const score = (candidate: AssetCandidate) => {
    let value = 0;
    if (preferred && candidate.kind === preferred) value += 4;
    else if (preferred === "video" && candidate.kind === "image") value += 1;
    const title = candidate.title.toLowerCase();
    value += tokens.filter((token) => title.includes(token)).length * 3;
    if (candidate.duration && candidate.duration >= 3) value += 2;
    if (candidate.width >= 1280 || candidate.height >= 720) value += 1;
    if (/pexels|pixabay/i.test(candidate.source)) value += 1;
    return value;
  };
  return [...results].sort((a, b) => score(b) - score(a));
}

/** Verify asset commands before any edit reaches the browser. */
export function validAssetCommands(
  commands: AssistantCommand[],
  core: EditorCore,
  candidates: AssetCandidate[],
): boolean {
  const refs = candidateMap(candidates);
  return commands.every((cmd) => {
    if (!cmd || cmd.type !== "useAsset") return true;
    if (!["timeline", "overlay", "audio"].includes(cmd.placement)) return false;
    if (cmd.at !== undefined && !Number.isFinite(cmd.at)) return false;
    if (cmd.duration !== undefined && (!Number.isFinite(cmd.duration) || cmd.duration <= 0)) return false;
    if (cmd.x !== undefined && !Number.isFinite(cmd.x)) return false;
    if (cmd.y !== undefined && !Number.isFinite(cmd.y)) return false;
    if (cmd.volume !== undefined && !Number.isFinite(cmd.volume)) return false;

    const ref = String(cmd.asset ?? "").trim();
    if (/^s\d+$/i.test(ref)) return refs.has(ref.toLowerCase());
    if (ref) {
      return core.clips.some(
        (clip) => clip.id === ref || clip.name.toLowerCase() === ref.toLowerCase(),
      );
    }
    return typeof cmd.query === "string" && cmd.query.trim().length >= 2;
  });
}

/** How many asset searches a single request may schedule. */
export const MAX_ASSET_INTENTS = 2;
export const MAX_ASSET_CANDIDATES = 8;

/**
 * Commands the browser resolves by working on the real media (stock imports,
 * link imports, briefs and the auto-edit tools). The server can only check
 * their shape.
 */
export function isDeferredCommand(cmd: unknown): boolean {
  const type = (cmd as { type?: unknown } | null)?.type;
  return (
    type === "useAsset" ||
    type === "buildBrief" ||
    type === "importClip" ||
    (typeof type === "string" && (AUTO_COMMAND_TYPES as readonly string[]).includes(type))
  );
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const bounded = (value: unknown, min: number, max: number) => finite(value) && value >= min && value <= max;

/** Shape-check the auto commands before they reach the browser. */
export function validDeferredCommand(cmd: AssistantCommand): boolean {
  switch (cmd.type) {
    case "importClip": {
      if (!cmd.url || typeof cmd.url !== "string") return false;
      // Only the two platforms the resolver can actually serve.
      if (!/^https?:\/\/(?:www\.|m\.|vm\.)?(?:youtube\.com|youtu\.be|tiktok\.com)\//i.test(cmd.url)) return false;
      if (cmd.at !== undefined && !finite(cmd.at)) return false;
      return true;
    }
    case "autoCut":
      if (cmd.sensitivity !== undefined && !bounded(cmd.sensitivity, 0, 1)) return false;
      if (cmd.minSilence !== undefined && (!finite(cmd.minSilence) || cmd.minSilence < 0.2)) return false;
      return true;
    case "splitScenes":
    case "cutOnBeats":
      return true;
    case "highlights":
      return cmd.runtime === undefined || bounded(cmd.runtime, 5, 600);
    case "duckMusic":
      return cmd.amount === undefined || bounded(cmd.amount, 0.2, 0.95);
    default:
      return false;
  }
}
