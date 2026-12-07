/** Types shared by the Music library UI and its server feed. */

export type MusicView = "licensed" | "viral" | "clip";
export type MusicPlatform = "tiktok" | "youtube";
export type MusicSource = "jamendo" | "openverse" | "spotify";

export interface MusicCollection {
  id: string;
  label: string;
  description: string;
  /** Jamendo tag query, used when a client id is configured. */
  jamendoTags: string;
  /** Openverse audio query, used with no key and as a fallback. */
  openverseQuery: string;
  /**
   * Spotify search term, used when client credentials are configured. Empty
   * means "For You": the trending endpoints (new releases + featured).
   */
  spotifyQuery: string;
}

/** Short-form editing moods, ordered the way a "For You" music shelf reads. */
export const MUSIC_COLLECTIONS: MusicCollection[] = [
  {
    id: "for-you",
    label: "For You",
    description: "This week's chart across every platform",
    jamendoTags: "electronic+pop+dance",
    openverseQuery: "electronic beat",
    spotifyQuery: "",
  },
  {
    id: "hype",
    label: "Hype",
    description: "Hard drops and fast cuts",
    jamendoTags: "trap+edm+workout",
    openverseQuery: "hype electronic",
    spotifyQuery: "hype trap energetic",
  },
  {
    id: "lofi",
    label: "Lo-fi",
    description: "Slow, warm, easy to talk over",
    jamendoTags: "lofi+chill+hiphop",
    openverseQuery: "lofi",
    spotifyQuery: "lofi chill beats",
  },
  {
    id: "cinematic",
    label: "Cinematic",
    description: "Big builds for story edits",
    jamendoTags: "cinematic+orchestral+epic",
    openverseQuery: "cinematic instrumental",
    spotifyQuery: "cinematic orchestral",
  },
  {
    id: "vlog",
    label: "Vlog",
    description: "Bright, upbeat, everyday",
    jamendoTags: "upbeat+indie+pop",
    openverseQuery: "upbeat acoustic",
    spotifyQuery: "upbeat indie pop",
  },
  {
    id: "dark",
    label: "Dark",
    description: "Tension for true-crime and mystery",
    jamendoTags: "dark+ambient+suspense",
    openverseQuery: "dark ambient",
    spotifyQuery: "dark ambient",
  },
  {
    id: "comedy",
    label: "Comedy",
    description: "Playful stings and goofy loops",
    jamendoTags: "funny+comedy+ukulele",
    openverseQuery: "funny music",
    spotifyQuery: "funny comedy music",
  },
  {
    id: "workout",
    label: "Workout",
    description: "Steady energy for transformations",
    jamendoTags: "workout+edm+energetic",
    openverseQuery: "workout music",
    spotifyQuery: "workout edm",
  },
];

export function musicCollection(id: string): MusicCollection {
  return MUSIC_COLLECTIONS.find((item) => item.id === id) ?? MUSIC_COLLECTIONS[0];
}

/** A licensed track that can be downloaded through Cue's asset proxy. */
export interface MusicTrack {
  id: string;
  kind: "track";
  title: string;
  artist: string;
  thumb: string | null;
  /**
   * File URL for proxy-downloadable tracks. Platform-owned tracks (Spotify)
   * carry their page URL instead: they are never registered with the asset
   * allowlist and only reach the browser through /api/music/extract.
   */
  url: string;
  mime: string;
  duration: number | null;
  license: string;
  credit: string;
  page: string;
  source: MusicSource;
  sourceLabel: string;
  mood: string;
  rank: number;
  badge: "Chart" | "Pick";
  /** Spotify only: `spotify:track:<id>`, the handle extraction works from. */
  spotifyUri?: string;
  /** Spotify popularity, 0-100. Shown as PEAK <n> and used for ranking. */
  popularity?: number;
  /** Spotify 30-second preview URL, played in the browser only. */
  previewUrl?: string | null;
  /** Highlight window in seconds — see `peakWindow`. */
  peakFrom?: number | null;
  peakTo?: number | null;
}

/**
 * The highlight window a short-form edit wants out of a track: the closing
 * stretch, where the drop usually lands. Spotify's `duration_ms` is the only
 * duration source, so the same window is derived for every platform track.
 */
export function peakWindow(seconds: number | null): { from: number; to: number } | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null;
  const span = Math.min(60, Math.max(12, seconds * 0.4));
  return {
    from: Math.round(Math.max(0, seconds - span)),
    to: Math.round(seconds),
  };
}

/** A trending sound shown for discovery; its audio is not imported. */
export interface ViralSound {
  id: string;
  kind: "sound";
  title: string;
  artist: string;
  thumb: string | null;
  duration: number | null;
  page: string;
  platform: MusicPlatform;
  contextPlays: number | null;
  rank: number;
  previewUrl: string | null;
}

export interface MusicFeedResponse {
  view: MusicView;
  collection: string;
  platform: MusicPlatform;
  region: string;
  query: string;
  tracks: MusicTrack[];
  sounds: ViralSound[];
  /** Human-readable list of the providers that answered. */
  source: string;
  warnings: string[];
  refreshedAt: number;
}

export function parseMusicView(value: string | null): MusicView {
  return value === "viral" || value === "clip" ? value : "licensed";
}

export function parseMusicPlatform(value: string | null): MusicPlatform {
  return value === "youtube" ? "youtube" : "tiktok";
}

export function parseRegion(value: string | null): string {
  const clean = (value ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(clean) ? clean : "US";
}
