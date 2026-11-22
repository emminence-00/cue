/**
 * Shared, DOM-free helpers for the asset-aware assistant. Used by the
 * LangGraph nodes on the server and by the browser-side command resolver.
 */
import type { AssetKind } from "@/lib/assets";
import type { EditorCore } from "@/lib/editor/types";
import type { AssetDescriptor, AssetIntent, AssistantCommand, AssetCandidate, TimelineSnapshot } from "./types";

const MEDIA_WORDS: { kind: AssetKind; pattern: RegExp }[] = [
  { kind: "audio", pattern: /\b(music|song|track|audio|sound\s*effect|sfx|soundtrack|voice\s*over|ambience|beat)\b/i },
  { kind: "sticker", pattern: /\b(sticker|emoji|gif|animated\s*sticker)\b/i },
  { kind: "image", pattern: /\b(photo|image|picture|still|backdrop|image\s*overlay|thumbnail)\b/i },
  { kind: "video", pattern: /\b(video|footage|shot|shots|clip|clips|b-roll|broll|background|stock)\b/i },
];

const ASK_ACTION = /\b(add|insert|place|put|overlay|find|search|get|grab|fetch|download|bring\s+in|drop\s+in|need|want|use)\b/i;
const EXISTING_REF = /\b(clip|segment|track|element)\s*#?\d+\b|\b(this|that|selected|current|it)\b/i;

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
  let query = text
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
