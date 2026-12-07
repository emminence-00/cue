/**
 * Trending music feeds for the editor's Music tool.
 *
 * Three kinds of results are kept deliberately separate:
 *  - licensed tracks (Jamendo when configured, Openverse with no key) can be
 *    downloaded through Cue's asset proxy and used in an exported video;
 *  - Spotify tracks are platform-owned: they are never registered with the
 *    asset proxy, and importing one is an explicit extraction through
 *    /api/music/extract that the user triggers from the panel;
 *  - viral sounds (TikTok public feed, optional YouTube chart) are discovery
 *    only. Their audio belongs to the platform, so the UI never imports it.
 */

import { allowAssetUrls } from "@/lib/assets/registry";
import { guessMime } from "@/lib/assets";
import { searchAssets } from "@/lib/assets/providers";
import { hasSpotifyKeys, spotifyTrending } from "./spotify";
import {
  musicCollection,
  type MusicFeedResponse,
  type MusicPlatform,
  type MusicTrack,
  type MusicView,
  type ViralSound,
} from "./types";

const JAMENDO_API = "https://api.jamendo.com/v3.0/tracks/";
const TIKTOK_FEED = "https://www.tikwm.com/api/feed/list";
const YOUTUBE_API = "https://www.googleapis.com/youtube/v3/videos";
const USER_AGENT = "CueEditor/0.1 (local browser video editor; music library)";
const TIMEOUT_MS = 20_000;
const CACHE_MS = 10 * 60 * 1000;
const VIRAL_CACHE_MS = 5 * 60 * 1000;
const LIMIT = 12;

type Cached = { at: number; data: MusicFeedResponse };
const cache = new Map<string, Cached>();

export interface MusicFeedArgs {
  view: MusicView;
  collection: string;
  platform: MusicPlatform;
  region: string;
  query: string;
  refresh: boolean;
}

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

export function hasJamendoKey(): boolean {
  return Boolean(env("JAMENDO_CLIENT_ID"));
}

export function hasYouTubeKey(): boolean {
  return Boolean(env("YOUTUBE_API_KEY"));
}

async function fetchJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json", ...headers },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Upstream returned ${res.status}`);
  return (await res.json()) as T;
}

function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

function count(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/* ------------------------------------------------------------------ */
/* Licensed tracks                                                     */
/* ------------------------------------------------------------------ */

interface JamendoTrack {
  id?: string | number;
  name?: string;
  artist_name?: string;
  image?: string;
  album_image?: string;
  audio?: string;
  audiodownload?: string;
  duration?: number | string;
  shareurl?: string;
  license?: string;
}

/** Only licences that are safe to publish (including monetised) edits. */
const CREATOR_LICENSES = new Set(["cc0", "pdm", "cc-by", "cc-by-sa"]);

function jamendoLicense(value: string): string | null {
  const id = value.toLowerCase().trim();
  if (!CREATOR_LICENSES.has(id)) return null;
  if (id === "cc0") return "CC0";
  if (id === "pdm") return "Public domain";
  return `CC BY${id === "cc-by-sa" ? "-SA" : ""}`;
}

async function jamendoTracks(term: string, tags: string, query: string): Promise<MusicTrack[]> {
  const clientId = env("JAMENDO_CLIENT_ID");
  if (!clientId) return [];

  const params = new URLSearchParams({
    client_id: clientId,
    format: "json",
    limit: String(LIMIT),
    order: "popularity_week",
    audioformat: "mp3",
  });
  if (query) params.set("namesearch", query);
  else params.set("tags", tags);

  const json = await fetchJson<{ results?: JamendoTrack[] }>(`${JAMENDO_API}?${params}`);
  const tracks: MusicTrack[] = [];
  for (const item of json.results ?? []) {
    const license = jamendoLicense(text(item.license));
    const url = text(item.audio) || text(item.audiodownload);
    if (!license || !/^https:\/\//.test(url)) continue;
    tracks.push({
      id: `jamendo:${item.id ?? url}`,
      kind: "track",
      title: text(item.name) || "Untitled track",
      artist: text(item.artist_name) || "Jamendo artist",
      thumb: text(item.image) || text(item.album_image) || null,
      url,
      mime: "audio/mpeg",
      duration: count(item.duration),
      license,
      credit: text(item.artist_name) || "Jamendo",
      page: text(item.shareurl) || "https://www.jamendo.com/",
      source: "jamendo",
      sourceLabel: "Jamendo",
      mood: query || "Weekly chart",
      rank: tracks.length + 1,
      badge: "Chart",
    });
    if (tracks.length >= LIMIT) break;
  }
  return tracks;
}

async function openverseTracks(term: string, mood: string): Promise<MusicTrack[]> {
  const search = await searchAssets({ query: term, kind: "audio", offset: 0 });
  return search.results.map((item, index) => ({
    id: item.id,
    kind: "track" as const,
    title: item.title,
    artist: item.credit || item.sourceLabel,
    thumb: item.thumb,
    url: item.url,
    mime: item.mime,
    duration: item.duration,
    license: item.license,
    credit: item.credit,
    page: item.page,
    source: "openverse" as const,
    sourceLabel: item.sourceLabel,
    mood,
    rank: index + 1,
    badge: "Pick" as const,
  }));
}

/* ------------------------------------------------------------------ */
/* Viral sounds — discovery only, never imported                       */
/* ------------------------------------------------------------------ */

interface TikwmVideo {
  video_id?: string;
  play_count?: number;
  music_info?: {
    id?: string;
    title?: string;
    author?: string;
    play?: string;
    cover?: string;
    duration?: number;
  };
}

function cleanSoundTitle(value: string): string {
  const raw = value.trim();
  if (!/^original sound/i.test(raw)) return raw;
  return raw.replace(/^original sound\s*[-–—]?\s*/i, "") || "Original sound";
}

async function tiktokSounds(region: string): Promise<ViralSound[]> {
  const params = new URLSearchParams({ region, count: "5" });
  const json = await fetchJson<{ code?: number; msg?: string; data?: TikwmVideo[] }>(
    `${TIKTOK_FEED}?${params}`,
  );
  if (json.code !== 0 || !Array.isArray(json.data)) {
    throw new Error(text(json.msg) || "TikTok feed did not respond");
  }

  const sounds: ViralSound[] = [];
  const seen = new Set<string>();
  for (const video of json.data) {
    const music = video.music_info;
    if (!music) continue;
    const id = text(music.id);
    const title = cleanSoundTitle(text(music.title));
    if (!title) continue;
    const key = id || title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const videoId = text(video.video_id);
    sounds.push({
      id: `tiktok:${key}`,
      kind: "sound",
      title,
      artist: text(music.author) || "TikTok creator",
      thumb: text(music.cover) || null,
      duration: count(music.duration),
      page: videoId
        ? `https://www.tiktok.com/video/${encodeURIComponent(videoId)}`
        : "https://www.tiktok.com/",
      platform: "tiktok",
      contextPlays: count(video.play_count),
      rank: sounds.length + 1,
      // Transient, signed CDN URL for in-browser preview only. Never proxied.
      previewUrl: /^https:\/\//.test(text(music.play)) ? text(music.play) : null,
    });
    if (sounds.length >= LIMIT) break;
  }
  return sounds;
}

interface YouTubeVideo {
  id?: string;
  snippet?: { title?: string; channelTitle?: string; thumbnails?: { medium?: { url?: string } } };
  statistics?: { viewCount?: string };
  contentDetails?: { duration?: string };
}

async function youtubeSounds(region: string, query = ""): Promise<ViralSound[]> {
  const key = env("YOUTUBE_API_KEY");
  if (!key) return [];

  // Search beats the chart whenever the user typed something — "the song from
  // that Reel" is a name lookup, not a chart position.
  const searching = query.trim().length >= 2;
  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    videoCategoryId: "10",
    maxResults: String(LIMIT),
    key,
  });
  let ids: string[] = [];
  if (searching) {
    params.set("q", query.trim());
    const found = await fetchJson<{ items?: { id?: { videoId?: string } }[] }>(
      `https://www.googleapis.com/youtube/v3/search?${params}`,
    );
    ids = (found.items ?? []).map((item) => text(item.id?.videoId)).filter(Boolean).slice(0, LIMIT);
    if (ids.length === 0) return [];
  } else {
    params.set("chart", "mostPopular");
    params.set("regionCode", region);
    const chart = await fetchJson<{ items?: YouTubeVideo[] }>(`${YOUTUBE_API}?${params}`);
    ids = (chart.items ?? []).map((item) => text(item.id)).filter(Boolean);
  }

  if (ids.length === 0) return [];
  // One details call fills in titles, channels, durations and view counts.
  const details = await fetchJson<{ items?: YouTubeVideo[] }>(
    `${YOUTUBE_API}?${new URLSearchParams({ part: "snippet,statistics,contentDetails", id: ids.join(","), key })}`,
  );
  return (details.items ?? []).map((item, index) => {
    const id = text(item.id);
    const iso = text(item.contentDetails?.duration);
    const seconds = iso ? isoDurationSeconds(iso) : null;
    return {
      id: `youtube:${id}`,
      kind: "sound" as const,
      title: text(item.snippet?.title) || "Music video",
      artist: text(item.snippet?.channelTitle) || "YouTube",
      thumb: text(item.snippet?.thumbnails?.medium?.url) || null,
      duration: seconds,
      page: id ? `https://www.youtube.com/watch?v=${encodeURIComponent(id)}` : "https://www.youtube.com/",
      platform: "youtube" as const,
      contextPlays: count(item.statistics?.viewCount),
      rank: index + 1,
      previewUrl: null,
    };
  });
}

/** ISO-8601 duration (PT4M13S) to seconds; YouTube always sends this shape. */
function isoDurationSeconds(value: string): number | null {
  const match = value.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return null;
  const [, days, hours, minutes, seconds] = match;
  const total =
    Number(days ?? 0) * 86400 + Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0);
  return total > 0 ? total : null;
}

/* ------------------------------------------------------------------ */
/* Aggregation                                                         */
/* ------------------------------------------------------------------ */

export async function getMusicFeed(args: MusicFeedArgs): Promise<MusicFeedResponse> {
  const { view, collection, platform, region, query, refresh } = args;
  const spotify = hasSpotifyKeys();
  const key = `${view}:${collection}:${platform}:${region}:${query.toLowerCase()}${spotify ? ":spotify" : ""}`;
  const hit = cache.get(key);
  const ttl = view === "viral" ? VIRAL_CACHE_MS : CACHE_MS;
  if (!refresh && hit && Date.now() - hit.at < ttl) return hit.data;

  const warnings: string[] = [];
  const labels: string[] = [];
  let tracks: MusicTrack[] = [];
  let sounds: ViralSound[] = [];

  if (view === "licensed") {
    const mood = musicCollection(collection).label;
    const term = query || musicCollection(collection).openverseQuery;
    const jobs: Array<{ label: string; run: () => Promise<MusicTrack[]> }> = [];

    // With Spotify credentials the licensed tab is Spotify-powered: richer
    // charts, real durations and popularity. Without them it stays exactly
    // the creator-safe feed it has always been.
    if (spotify) {
      jobs.push({ label: "Spotify", run: () => spotifyTrending({ query, collection: musicCollection(collection) }) });
    } else {
      warnings.push(
        "Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET for the Spotify feed — showing creator-safe tracks instead.",
      );
      jobs.push({ label: "Jamendo", run: () => jamendoTracks(term, musicCollection(collection).jamendoTags, query) });
      jobs.push({ label: "Openverse", run: () => openverseTracks(term, query ? `Match: ${query}` : mood) });
    }

    const settled = await Promise.allSettled(jobs.map((job) => job.run()));
    settled.forEach((outcome, index) => {
      const label = jobs[index].label;
      if (outcome.status === "fulfilled") {
        if (outcome.value.length > 0) {
          tracks = tracks.concat(outcome.value);
          labels.push(label);
        } else if (spotify) {
          warnings.push("Spotify returned nothing for that search — try a broader term.");
        }
      } else {
        const detail = outcome.reason instanceof Error ? outcome.reason.message : "unknown error";
        warnings.push(`${label} did not respond (${detail}).`);
      }
    });
    if (!spotify && !hasJamendoKey()) warnings.push("Add JAMENDO_CLIENT_ID for weekly popularity charts.");

    // The download proxy trusts exactly the URLs returned by these providers.
    // Platform-owned rows are not registered: their audio only ever arrives
    // through /api/music/extract.
    allowAssetUrls(tracks.filter((track) => track.source !== "spotify").map((track) => track.url));
    tracks = tracks.slice(0, LIMIT).map((track, index) => ({ ...track, rank: index + 1 }));
  } else {
    const jobs: Array<{ label: string; run: () => Promise<ViralSound[]> }> = [];
    if (platform === "tiktok") {
      jobs.push({ label: "TikTok", run: () => tiktokSounds(region) });
    } else {
      if (!hasYouTubeKey()) {
        warnings.push(
          query.trim().length >= 2
            ? "Add YOUTUBE_API_KEY to search YouTube music by name."
            : "Add YOUTUBE_API_KEY to load the YouTube music chart.",
        );
      }
      jobs.push({ label: "YouTube", run: () => youtubeSounds(region, query) });
    }

    const settled = await Promise.allSettled(jobs.map((job) => job.run()));
    settled.forEach((outcome, index) => {
      const label = jobs[index].label;
      if (outcome.status === "fulfilled" && outcome.value.length > 0) {
        sounds = sounds.concat(outcome.value);
        labels.push(label);
      } else if (outcome.status === "rejected") {
        const detail = outcome.reason instanceof Error ? outcome.reason.message : "unknown error";
        warnings.push(`${label} chart is unavailable right now (${detail}).`);
      }
    });
    sounds = sounds.slice(0, LIMIT).map((sound, index) => ({ ...sound, rank: index + 1 }));
  }

  const data: MusicFeedResponse = {
    view,
    collection,
    platform,
    region,
    query,
    tracks,
    sounds,
    source: labels.length ? labels.join(" + ") : "No provider responded",
    warnings,
    refreshedAt: Date.now(),
  };

  if (tracks.length > 0 || sounds.length > 0) {
    if (cache.size > 60) cache.delete(cache.keys().next().value as string);
    cache.set(key, { at: Date.now(), data });
  }
  return data;
}
