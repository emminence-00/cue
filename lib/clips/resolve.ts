/**
 * Resolve a YouTube or TikTok post link into metadata plus a fetchable media
 * URL. Bytes never touch a Cue route: the resolver returns a URL, registers it
 * in the short-lived asset allowlist, and the browser imports the file through
 * the same proxy every other download uses.
 *
 * Each platform gets one keyless path and degrades to a clear note when it
 * refuses, because both change their scraping surface often:
 *  - TikTok: the public tikwm JSON endpoint returns a watermark-free CDN URL.
 *  - YouTube: public Invidious API instances expose progressive MP4 streams.
 */

import { allowAssetUrls } from "@/lib/assets/registry";
import { classifyUrl } from "@/lib/reference/link";
import { youtubeId } from "@/lib/reference/youtube";
import type { ClipPlatform, ClipSource } from "./types";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** Longest clip the import path accepts: stills, scene pass and vision calls all scale with it. */
export const MAX_CLIP_SECONDS = 300;
/** Matches the download proxy's own limit, checked before the browser fetches. */
const MAX_SOURCE_BYTES = 55 * 1024 * 1024;

/** Public Invidious API instances, tried in order until one answers. */
const INVIDIOUS_INSTANCES = [
  "https://yewtu.be",
  "https://invidious.nerdvpn.de",
  "https://yt.chocolatemoo53.com",
  "https://inv.nadeko.net",
  "https://invidious.f5.si",
  "https://id.420129.xyz",
];

const TIKWM_API = "https://www.tikwm.com/api/";

function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

async function fetchJson<T>(url: string, ms = 9000): Promise<T> {
  const res = await fetch(url, {
    headers: { "user-agent": UA, accept: "application/json" },
    signal: AbortSignal.timeout(ms),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Upstream returned ${res.status}`);
  return (await res.json()) as T;
}

/**
 * Follow a media URL's redirect hops without downloading the body, registering
 * every hop in the allowlist. The download proxy refuses redirects to hosts it
 * has not seen, and platform CDNs hand out a signed URL that forwards once.
 */
async function finalizeMediaUrl(start: string): Promise<string> {
  let current = start;
  for (let hop = 0; hop < 3; hop += 1) {
    allowAssetUrls([current]);
    const res = await fetch(current, {
      headers: { "user-agent": UA, range: "bytes=0-0" },
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    void res.body?.cancel();
    const location = res.headers.get("location");
    if (!location || res.status < 300 || res.status >= 400) return current;
    const next = new URL(location, current);
    if (next.protocol !== "https:") return current;
    current = next.toString();
  }
  return current;
}

/** TikTok: one public JSON call returns the watermark-free MP4 CDN URL. */
async function tiktokSource(url: string): Promise<ClipSource> {
  const base: Omit<ClipSource, "mediaUrl" | "note"> = {
    platform: "tiktok",
    url,
    title: "TikTok video",
    author: "",
    duration: null,
    width: null,
    height: null,
    thumbnail: null,
  };

  let data: Record<string, unknown> = {};
  try {
    const json = await fetchJson<{ code?: number; msg?: string; data?: Record<string, unknown> }>(
      `${TIKWM_API}?url=${encodeURIComponent(url)}`,
    );
    if (json.code === 0 && json.data) data = json.data;
  } catch {
    /* The failure note below is the user-facing path. */
  }

  const play = text(data.hdplay) || text(data.play);
  const title = text(data.title);
  const duration = Number(data.duration);
  const size = Number(data.size);
  const source: ClipSource = {
    ...base,
    title: title.slice(0, 120) || "TikTok video",
    author: text(data.author).slice(0, 100),
    duration: Number.isFinite(duration) && duration > 0 ? Math.round(duration) : null,
    width: null,
    height: null,
    thumbnail: text(data.cover) || text(data.origin_cover) || null,
    mediaUrl: play ? await finalizeMediaUrl(play) : null,
    note: play
      ? null
      : "TikTok would not hand out a playable file for this post. Save the video and drop it onto the editor; the import path is identical.",
  };

  if (source.duration && source.duration > MAX_CLIP_SECONDS) {
    return {
      ...source,
      mediaUrl: null,
      note: `That clip is ${source.duration}s; the importer accepts up to ${MAX_CLIP_SECONDS}s so the frame pass and vision reads stay quick.`,
    };
  }
  if (source.mediaUrl && size > 0 && size > MAX_SOURCE_BYTES) {
    return {
      ...source,
      mediaUrl: null,
      note: "That clip's file is over the 55 MB import limit. Trim it in TikTok first, or drop a shorter recording on the editor.",
    };
  }
  return source;
}

/** YouTube: public Invidious instances expose progressive MP4 stream URLs. */
async function youtubeSource(url: string): Promise<ClipSource> {
  const id = youtubeId(url);
  const base: Omit<ClipSource, "mediaUrl" | "note"> = {
    platform: "youtube",
    url,
    title: "YouTube video",
    author: "",
    duration: null,
    width: null,
    height: null,
    thumbnail: id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null,
  };
  if (!id) {
    return {
      ...base,
      mediaUrl: null,
      note: "That does not look like a YouTube video link. Use a watch, shorts or youtu.be URL.",
    };
  }

  let failure = "";
  for (const instance of INVIDIOUS_INSTANCES) {
    try {
      const video = await fetchJson<{
        title?: string;
        author?: string;
        lengthSeconds?: number;
        formatStreams?: { itag?: string; container?: string; type?: string }[];
      }>(
        `${instance}/api/v1/videos/${id}?fields=title,author,lengthSeconds,formatStreams`,
        8000,
      );
      const streams = Array.isArray(video.formatStreams) ? video.formatStreams : [];
      // Progressive streams carry video and audio in one file, so the browser
      // can decode the clip without a separate audio track.
      const mp4 = streams.find((stream) => /mp4/i.test(`${stream.container ?? ""} ${stream.type ?? ""}`));
      if (!mp4?.itag) {
        failure = "no progressive MP4 stream";
        continue;
      }
      const length = Number(video.lengthSeconds);
      const streamUrl = await finalizeMediaUrl(
        `${instance}/latest_version?id=${encodeURIComponent(id)}&itag=${encodeURIComponent(mp4.itag)}&local=true`,
      );
      return {
        ...base,
        title: (video.title ?? "").slice(0, 120) || "YouTube video",
        author: (video.author ?? "").slice(0, 100),
        duration: Number.isFinite(length) && length > 0 ? Math.round(length) : null,
        mediaUrl: streamUrl,
        note: null,
      };
    } catch (error) {
      failure = error instanceof Error ? error.message : "unreachable";
    }
  }

  return {
    ...base,
    mediaUrl: null,
    note: `No public YouTube instance would serve this video's stream (${failure || "all skipped"}). Save the clip and drop the file onto the editor and Cue decodes local files without any network call.`,
  };
}

/** Resolve a social post link for the clip importer. */
export async function resolveClipSource(input: string): Promise<ClipSource> {
  const classified = classifyUrl(input);
  if (!classified) {
    throw new Error("Use a YouTube or TikTok link: watch, shorts, youtu.be or a tiktok.com video URL.");
  }
  if (classified.platform !== "youtube" && classified.platform !== "tiktok") {
    throw new Error("The clip importer takes YouTube and TikTok links. Other platforms have no keyless media path.");
  }
  const canonical = classified.url.toString();
  const platform: ClipPlatform = classified.platform;
  return platform === "tiktok" ? tiktokSource(canonical) : youtubeSource(canonical);
}