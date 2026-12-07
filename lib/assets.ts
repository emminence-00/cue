/** Asset search types and helpers shared by the API routes and the editor UI. */

export type AssetKind = "video" | "image" | "sticker" | "audio";

/**
 * "freesfx" is not a Find-panel provider: it is the CC0 sound-effect library
 * behind the Effects shelf (lib/sfx/library.ts), which registers its own URLs
 * in the download allowlist. Nothing in `providers.ts` queries it.
 */
export type AssetSourceId =
  | "openverse"
  | "commons"
  | "pexels"
  | "pixabay"
  | "giphy"
  | "google"
  | "freesfx";

export interface AssetResult {
  id: string;
  kind: AssetKind;
  title: string;
  /** Scaled preview used only in the results grid. */
  thumb: string | null;
  /** Original file URL. Downloaded through our own route before import. */
  url: string;
  mime: string;
  width: number;
  height: number;
  credit: string;
  license: string;
  /** Source page, for attribution. */
  page: string;
  /** Provider that produced this result. */
  source: AssetSourceId;
  sourceLabel: string;
  /** Seconds. Used for video and music results. */
  duration: number | null;
}

export interface AssetSearchResponse {
  results: AssetResult[];
  nextOffset: number | null;
  /** Human-readable list of the sources that answered this query. */
  source: string;
  sources: AssetSourceId[];
  /** Non-fatal problems (e.g. a keyed provider that did not respond). */
  warnings: string[];
}

export interface AssetSourceInfo {
  id: AssetSourceId;
  label: string;
  kinds: AssetKind[];
  /** Env var needed to enable it. Empty means it works with no key. */
  env: string | null;
  signup: string | null;
  note: string;
}

export const ASSET_SOURCES: AssetSourceInfo[] = [
  {
    id: "openverse",
    label: "Openverse",
    kinds: ["image", "sticker", "audio"],
    env: null,
    signup: "https://openverse.org/",
    note: "Creative Commons photos, transparent PNG stickers and music/audio. No key needed.",
  },
  {
    id: "commons",
    label: "Wikimedia Commons",
    kinds: ["video", "image"],
    env: null,
    signup: "https://commons.wikimedia.org/",
    note: "Freely licensed footage and stills. No key needed.",
  },
  {
    id: "pexels",
    label: "Pexels",
    kinds: ["video", "image"],
    env: "PEXELS_API_KEY",
    signup: "https://www.pexels.com/api/",
    note: "High-quality HD stock footage and photos. Free API key.",
  },
  {
    id: "pixabay",
    label: "Pixabay",
    kinds: ["video", "image"],
    env: "PIXABAY_API_KEY",
    signup: "https://pixabay.com/api/docs/",
    note: "Royalty-free stock footage and photos. Free API key.",
  },
  {
    id: "giphy",
    label: "Giphy",
    kinds: ["sticker", "video"],
    env: "GIPHY_API_KEY",
    signup: "https://developers.giphy.com/",
    note: "Animated stickers and short GIF loops. Free API key.",
  },
  {
    id: "google",
    label: "Google Images",
    kinds: ["image"],
    env: "GOOGLE_API_KEY",
    signup: "https://developers.google.com/custom-search/v1/introduction",
    note: "Real Google image results through the official Custom Search API — needs an API key plus a Programmable Search Engine id (GOOGLE_CSE_ID). Results are license-filtered by default.",
  },
];

export const ASSET_TABS: { id: AssetKind; label: string }[] = [
  { id: "video", label: "Videos" },
  { id: "image", label: "Images" },
  { id: "sticker", label: "Stickers" },
  { id: "audio", label: "Music" },
];

/** Only formats the browser editor can actually decode and render to canvas. */
export const VIDEO_MIMES = new Set(["video/webm", "video/mp4"]);
export const IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);
export const AUDIO_MIMES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/mp4",
  "audio/x-m4a",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/webm",
  "audio/aac",
  "audio/flac",
]);

export function mimeForKind(kind: AssetKind): Set<string> {
  if (kind === "video") return VIDEO_MIMES;
  if (kind === "audio") return AUDIO_MIMES;
  return IMAGE_MIMES;
}

/** Best-effort MIME from a URL when an API does not return one. */
export function guessMime(url: string, kind: AssetKind): string {
  const path = url.split("?")[0].split("#")[0].toLowerCase();
  if (path.endsWith(".mp4") || path.endsWith(".m4v")) return "video/mp4";
  if (path.endsWith(".webm")) return kind === "audio" ? "audio/webm" : "video/webm";
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  if (path.endsWith(".webp")) return "image/webp";
  if (path.endsWith(".gif")) return "image/gif";
  if (path.endsWith(".avif")) return "image/avif";
  if (path.endsWith(".mp3")) return "audio/mpeg";
  if (path.endsWith(".wav")) return "audio/wav";
  if (path.endsWith(".ogg") || path.endsWith(".oga")) return "audio/ogg";
  if (path.endsWith(".m4a")) return "audio/mp4";
  return kind === "audio" ? "audio/mpeg" : kind === "video" ? "video/mp4" : "image/jpeg";
}

const EXTENSIONS: Record<string, string> = {
  "video/webm": "webm",
  "video/mp4": "mp4",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/ogg": "ogg",
  "audio/webm": "webm",
  "audio/aac": "aac",
  "audio/flac": "flac",
};

/** Safe, descriptive filename for a downloaded search result. */
export function assetFileName(asset: Pick<AssetResult, "title" | "mime">): string {
  const base = asset.title
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9-_ ]+/g, "")
    .trim()
    .slice(0, 90)
    .replace(/\s+/g, "-");
  const ext = EXTENSIONS[asset.mime.split(";")[0].toLowerCase()] ?? "bin";
  return `${base || "asset"}.${ext}`;
}

export const EMPTY_SEARCH: AssetSearchResponse = {
  results: [],
  nextOffset: null,
  source: "Free media providers",
  sources: [],
  warnings: [],
};

export function parseAssetKind(value: string | null): AssetKind {
  return value === "video" || value === "sticker" || value === "audio" ? value : "image";
}

export function formatDuration(seconds: number | null): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.round(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
