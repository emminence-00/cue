/** Shapes for importing a clip from a social link and its vision read. */

export type ClipPlatform = "youtube" | "tiktok";

/** What the server could resolve for a link: metadata plus a fetchable URL. */
export interface ClipSource {
  platform: ClipPlatform;
  /** Canonical post URL the metadata came from. */
  url: string;
  title: string;
  author: string;
  /** Seconds, when the platform reports one. */
  duration: number | null;
  width: number | null;
  height: number | null;
  /** Same-origin thumbnail URL, when one exists. */
  thumbnail: string | null;
  /**
   * Final HTTPS media URL, pre-registered in the asset allowlist so the
   * browser can pull the bytes through `/api/assets/download`. Null when the
   * platform refused a stream, the caller then asks for a local file.
   */
  mediaUrl: string | null;
  /** Why playback is unavailable, or how the request was degraded. */
  note: string | null;
}

/** One sampled still alongside the vision sentence written about it. */
export interface ClipStill {
  /** Source time of the frame, seconds. */
  at: number;
  /** Data URL of the JPEG still, for the contact sheet. */
  image: string;
  /** Plain sentence from the vision model, when a key was supplied. */
  note?: string;
}

/** Everything the import pipeline learned about the clip. */
export interface ClipRead {
  source: ClipSource;
  /** The imported clip, ready for the reducer. */
  clip: import("@/lib/quick").QClip;
  /** One still every `interval` seconds, in the order they were sampled. */
  stills: ClipStill[];
  /** Hard cut points in source time, seconds. */
  cuts: number[];
  /** True when at least one still carries a vision sentence. */
  described: boolean;
  /** Shot boundaries derived from the cuts, for markers and the shot sheet. */
  shots: { start: number; end: number; note?: string }[];
  /** Compact plain-language context stored on the clip for the assistant. */
  shotSheet: string;
}