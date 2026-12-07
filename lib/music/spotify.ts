/**
 * Spotify as the Music tool's trending source.
 *
 * Server-only and DOM-free: the client-credentials token, every API call and
 * the in-process token cache live here, and only serialisable `MusicTrack`
 * objects cross back over HTTP. Spotify owns the audio of the tracks it lists,
 * so a row is never registered with the asset allowlist and never reaches
 * `/api/assets/download` — the user asks for an extraction and the bytes come
 * back from `/api/music/extract` instead (see `./extract`).
 *
 * Needs SPOTIFY_CLIENT_ID + SPOTIFY_CLIENT_SECRET from
 * https://developer.spotify.com/dashboard. Without them `hasSpotifyKeys()`
 * is false and the feed degrades to the creator-safe providers.
 */

import { peakWindow, type MusicCollection, type MusicTrack } from "./types";

const API = "https://api.spotify.com/v1";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const USER_AGENT = "CueEditor/0.1 (local browser video editor; music library)";
const TIMEOUT_MS = 20_000;
/** Rows per feed, matching the other providers in `trending.ts`. */
const LIMIT = 12;
/** How many albums the new-releases call expands into full tracks. */
const NEW_RELEASE_ALBUMS = 10;
/** Featured playlists to sample tracks from on the trending path. */
const FEATURED_PLAYLISTS = 2;
const FEATURED_TRACKS = 8;
/** Refresh the token a little before it actually expires. */
const TOKEN_SKEW_S = 60;

interface TokenCache {
  value: string;
  expiresAt: number;
}

let token: TokenCache | null = null;

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

export function hasSpotifyKeys(): boolean {
  return Boolean(env("SPOTIFY_CLIENT_ID") && env("SPOTIFY_CLIENT_SECRET"));
}

/**
 * Client-credentials access token, cached in-process until it is near expiry.
 * A new deploy restarts the process, so the cache never outlives the keys.
 */
async function accessToken(): Promise<string> {
  const id = env("SPOTIFY_CLIENT_ID");
  const secret = env("SPOTIFY_CLIENT_SECRET");
  if (!id || !secret) throw new Error("Spotify keys are not configured.");

  if (token && token.expiresAt - Date.now() > TOKEN_SKEW_S * 1000) return token.value;

  // Basic auth with the concatenated pair; the secret is never logged.
  const basic = Buffer.from(`${id}:${secret}`).toString("base64");
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": USER_AGENT,
    },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Spotify token request failed (${res.status}).`);

  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  const value = typeof json.access_token === "string" ? json.access_token : "";
  if (!value) throw new Error("Spotify returned no access token.");
  const lifetime = Number.isFinite(json.expires_in) && (json.expires_in ?? 0) > 0 ? Number(json.expires_in) : 3600;
  token = { value, expiresAt: Date.now() + (lifetime - TOKEN_SKEW_S) * 1000 };
  return value;
}

/** Retry once with a fresh token: a cached token can be revoked early. */
async function apiGet<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const url = new URL(`${API}${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  for (const attempt of [0, 1]) {
    const bearer = await accessToken();
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${bearer}`, Accept: "application/json", "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (res.ok) return (await res.json()) as T;
    if (res.status === 401 && attempt === 0) {
      token = null;
      continue;
    }
    const detail = await res.text().catch(() => "");
    let message = detail.slice(0, 200);
    try {
      message = (JSON.parse(detail) as { error?: { message?: string } }).error?.message ?? message;
    } catch {
      /* Keep the trimmed body — it is the most useful thing to show. */
    }
    throw new Error(`Spotify returned ${res.status}${message ? ` (${message})` : ""}`);
  }
  throw new Error("Spotify rejected the request.");
}

/* ------------------------------------------------------------------ */
/* Shapes                                                              */
/* ------------------------------------------------------------------ */

interface SpotifyImage {
  url?: string;
  width?: number;
  height?: number;
}

interface SpotifyAlbum {
  id?: string;
  name?: string;
  images?: SpotifyImage[];
  release_date?: string;
}

interface SpotifyArtist {
  id?: string;
  name?: string;
}

export interface SpotifyTrackMeta {
  /** Base62 track id, e.g. `2P4OICZRVAQcYAV2JReRfj`. */
  id: string;
  uri: string;
  title: string;
  artist: string;
  album: string;
  /** Largest album cover Spotify serves, embedded as ID3 art on extraction. */
  thumb: string | null;
  /** Exact API duration in milliseconds. */
  durationMs: number;
  /** 0-100 popularity from the API. */
  popularity: number;
  /** Release year, written as the ID3 date tag. */
  year: string | null;
  previewUrl: string | null;
  page: string;
  peakFrom: number | null;
  peakTo: number | null;
}

interface SpotifyTrack {
  id?: string;
  uri?: string;
  name?: string;
  duration_ms?: number;
  popularity?: number;
  preview_url?: string | null;
  external_urls?: { spotify?: string };
  album?: SpotifyAlbum;
  artists?: SpotifyArtist[];
  track_number?: number;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** `spotify:track:<id>`, an open.spotify.com URL, or a bare track id. */
export function spotifyTrackId(value: string): string | null {
  const raw = value.trim();
  const uri = raw.match(/^spotify:track:([A-Za-z0-9]{8,64})$/);
  if (uri) return uri[1];
  const link = raw.match(/^https:\/\/open\.spotify\.com\/(?:[a-z]{2}\/)?track\/([A-Za-z0-9]{8,64})/);
  if (link) return link[1];
  if (raw.length === 22 && /^[A-Za-z0-9]+$/.test(raw)) return raw;
  return null;
}

function largestImage(images: SpotifyImage[] | undefined): string | null {
  const https = (images ?? []).filter((image) => /^https:\/\//.test(text(image.url)));
  if (https.length === 0) return null;
  return https.sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0].url?.trim() ?? null;
}

/** Album art, then the artist list, then Spotify's own page link. */
function trackMeta(item: SpotifyTrack): SpotifyTrackMeta | null {
  const id = text(item.id);
  if (!id) return null;
  const seconds = Number(item.duration_ms) > 0 ? Number(item.duration_ms) / 1000 : null;
  const peak = peakWindow(seconds);
  const artists = (item.artists ?? []).map((artist) => text(artist.name)).filter(Boolean);
  return {
    id,
    uri: text(item.uri) || `spotify:track:${id}`,
    title: text(item.name) || "Untitled track",
    artist: artists.join(", ") || "Unknown artist",
    album: text(item.album?.name) || (artists[0] ?? "Spotify"),
    thumb: largestImage(item.album?.images),
    durationMs: Number(item.duration_ms) > 0 ? Math.round(Number(item.duration_ms)) : 0,
    popularity: Number.isFinite(item.popularity) ? Math.max(0, Math.min(100, Math.round(Number(item.popularity)))) : 0,
    year: /^\d{4}/.test(text(item.album?.release_date)) ? text(item.album?.release_date).slice(0, 4) : null,
    previewUrl: /^https:\/\//.test(text(item.preview_url)) ? text(item.preview_url) : null,
    page: text(item.external_urls?.spotify) || `https://open.spotify.com/track/${id}`,
    peakFrom: peak?.from ?? null,
    peakTo: peak?.to ?? null,
  };
}

/** Map one API track onto the shared row shape. */
export function spotifyToTrack(meta: SpotifyTrackMeta, mood: string): MusicTrack {
  return {
    id: `spotify:${meta.id}`,
    kind: "track",
    title: meta.title,
    artist: meta.artist,
    thumb: meta.thumb,
    // Deliberately not a file: the page URL never enters the asset allowlist.
    url: meta.page,
    mime: "audio/mpeg",
    duration: meta.durationMs > 0 ? Math.round(meta.durationMs / 1000) : null,
    license: "Platform-owned (not CC)",
    credit: meta.artist,
    page: meta.page,
    source: "spotify",
    sourceLabel: "Spotify",
    mood,
    rank: 1,
    badge: "Chart",
    spotifyUri: meta.uri,
    popularity: meta.popularity,
    previewUrl: meta.previewUrl,
    peakFrom: meta.peakFrom,
    peakTo: meta.peakTo,
  };
}

/* ------------------------------------------------------------------ */
/* Feeds                                                               */
/* ------------------------------------------------------------------ */

export interface SpotifyTrendingArgs {
  /** What the user typed. Typed queries always go through the Search API. */
  query: string;
  collection: MusicCollection;
  limit?: number;
}

interface SearchResponse {
  tracks?: { items?: SpotifyTrack[] };
}

/** Official Search API, ranked by popularity — the chart Spotify itself serves. */
async function searchTracks(term: string): Promise<SpotifyTrackMeta[]> {
  const json = await apiGet<SearchResponse>("/search", {
    q: term.slice(0, 120),
    type: "track",
    limit: "50",
  });
  return (json.tracks?.items ?? []).map(trackMeta).filter((item): item is SpotifyTrackMeta => item !== null);
}

interface NewReleasesResponse {
  albums?: { items?: SpotifyAlbum[] };
}

/**
 * New releases expand through the batch track endpoint: album items alone
 * carry no popularity, duration or cover big enough to embed.
 */
async function newReleaseTracks(): Promise<SpotifyTrackMeta[]> {
  const releases = await apiGet<NewReleasesResponse>("/browse/new-releases", {
    limit: String(NEW_RELEASE_ALBUMS),
  });
  const ids = (releases.albums?.items ?? []).map((album) => text(album.id)).filter(Boolean);
  if (ids.length === 0) return [];
  const batch = await apiGet<{ tracks?: (SpotifyTrack | null)[] }>("/tracks", { ids: ids.join(",") });
  return (batch.tracks ?? []).map((item) => (item ? trackMeta(item) : null)).filter((item): item is SpotifyTrackMeta => item !== null);
}

interface FeaturedPlaylistsResponse {
  playlists?: { items?: { id?: string }[] };
}

/**
 * Featured playlists sample what Spotify is editorialising this week. One
 * playlist failing only costs that playlist, never the whole feed.
 */
async function featuredTracks(): Promise<SpotifyTrackMeta[]> {
  const playlists = await apiGet<FeaturedPlaylistsResponse>("/browse/featured-playlists", {
    limit: String(FEATURED_PLAYLISTS),
  });
  const ids = (playlists.playlists?.items ?? []).map((item) => text(item.id)).filter(Boolean);
  const settled = await Promise.allSettled(
    ids.map((id) =>
      apiGet<{ items?: { track?: SpotifyTrack | null }[] }>(`/playlists/${id}/tracks`, {
        limit: String(FEATURED_TRACKS),
      }),
    ),
  );
  const found: SpotifyTrackMeta[] = [];
  for (const outcome of settled) {
    if (outcome.status !== "fulfilled") continue;
    for (const item of outcome.value.items ?? []) {
      const meta = item?.track ? trackMeta(item.track) : null;
      if (meta) found.push(meta);
    }
  }
  return found;
}

/** Ranked, deduped rows for the Trending tab. */
export async function spotifyTrending(args: SpotifyTrendingArgs): Promise<MusicTrack[]> {
  const limit = Math.max(1, Math.min(LIMIT, args.limit ?? LIMIT));
  const typed = args.query.trim();
  const mood = typed ? `Match: ${typed}` : args.collection.label;

  let found: SpotifyTrackMeta[];
  if (typed.length >= 2) {
    found = await searchTracks(typed);
  } else {
    // The no-query path is the "For You" chart: new releases plus featured
    // playlists, merged and ranked by popularity. New releases are required,
    // featured playlists are best-effort.
    const [releases, featured] = await Promise.allSettled([newReleaseTracks(), featuredTracks()]);
    found = releases.status === "fulfilled" ? releases.value : [];
    if (featured.status === "fulfilled") found = found.concat(featured.value);
    if (found.length === 0) {
      const detail =
        releases.status === "rejected" && releases.reason instanceof Error
          ? releases.reason.message
          : "Spotify returned no tracks";
      throw new Error(detail);
    }
  }

  const ranked = found.sort((a, b) => b.popularity - a.popularity);
  const seen = new Set<string>();
  const unique: SpotifyTrackMeta[] = [];
  for (const meta of ranked) {
    if (seen.has(meta.id)) continue;
    seen.add(meta.id);
    unique.push(meta);
    if (unique.length >= limit) break;
  }
  return unique.map((meta, index) => ({ ...spotifyToTrack(meta, mood), rank: index + 1 }));
}

/* ------------------------------------------------------------------ */
/* Extraction metadata                                                 */
/* ------------------------------------------------------------------ */

/** Full metadata for the audio bytes `extractSpotifyTrack` goes and finds. */
export async function spotifyTrack(uriOrId: string): Promise<SpotifyTrackMeta> {
  const id = spotifyTrackId(uriOrId);
  if (!id) throw new Error("That is not a Spotify track link.");
  const json = await apiGet<SpotifyTrack>(`/tracks/${encodeURIComponent(id)}`);
  const meta = trackMeta(json);
  if (!meta) throw new Error("Spotify did not return that track.");
  return meta;
}