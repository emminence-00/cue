import type { ReferenceMeta, ReferencePlatform } from "./types";

const SOCIAL_HOSTS = new Set([
  "instagram.com",
  "www.instagram.com",
  "m.instagram.com",
  "tiktok.com",
  "www.tiktok.com",
  "vm.tiktok.com",
  "vt.tiktok.com",
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

const CDN_HINTS = [
  "cdninstagram",
  "fbcdn",
  "igcdn",
  "tiktokcdn",
  "byteimg",
  "muscdn",
  "p16-sign",
];

const MEDIA_EXT = /\.(mp4|m4v|webm|mov|ogv|ogg|mp3|m4a|wav|jpg|jpeg|png|webp)(\?|$)/i;
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** Reject loopback, literal IPs and credential-bearing URLs before any fetch. */
function safeHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost")) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":")) return false;
  return true;
}

export function proxyMediaUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (!["http:", "https:"].includes(parsed.protocol) || !safeHost(parsed.hostname)) return null;
    return `/api/reference/media?url=${encodeURIComponent(parsed.toString())}`;
  } catch {
    return null;
  }
}

/** Only social post pages and direct media files are ever fetched by this app. */
export function classifyUrl(raw: string): { url: URL; platform: ReferencePlatform; kind: "page" | "media" } | null {
  try {
    const url = new URL(raw.trim());
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    if (!safeHost(url.hostname)) return null;

    const host = url.hostname.toLowerCase();
    if (SOCIAL_HOSTS.has(host)) {
      const platform = host.includes("instagram")
        ? "instagram"
        : host.includes("youtube") || host.includes("youtu.be")
          ? "youtube"
          : "tiktok";
      return { url, platform, kind: "page" };
    }
    if (
      host.endsWith(".instagram.com") ||
      host.endsWith(".tiktok.com") ||
      CDN_HINTS.some((hint) => host.includes(hint)) ||
      MEDIA_EXT.test(url.pathname)
    ) {
      return { url, platform: "direct", kind: "media" };
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = 9000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      cache: "no-store",
      headers: { "user-agent": UA, "accept-language": "en-US,en;q=0.9", ...(init.headers || {}) },
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Follow short links one hop at a time so every destination can be validated. */
async function resolveRedirects(url: URL): Promise<URL> {
  let current = url;
  for (let hop = 0; hop < 4; hop += 1) {
    const classified = classifyUrl(current.toString());
    if (!classified || classified.kind !== "page") break;
    const res = await fetchWithTimeout(
      current.toString(),
      { method: "GET", redirect: "manual", headers: { range: "bytes=0-0" } },
      6000,
    );
    const location = res.headers.get("location");
    if (!location || res.status < 300 || res.status >= 400) break;
    const next = new URL(location, current);
    const valid = classifyUrl(next.toString());
    if (!valid) break;
    current = next;
  }
  return current;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&nbsp;/gi, " ");
}

function metaContent(html: string, keys: string[]): string {
  for (const key of keys) {
    const tag = html.match(new RegExp(`<meta\\b[^>]*?(?:property|name)=["']${key}["'][^>]*>`, "i"))?.[0];
    const content = tag?.match(/\bcontent=["']([^"']*)["']/i)?.[1];
    if (content) return decodeEntities(content);
  }
  return "";
}

function decodeJsonString(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw.replace(/\\u0026/gi, "&").replace(/\\\//g, "/").replace(/\\"/g, '"');
  }
}

function findJsonString(text: string, keys: string[]): string {
  for (const key of keys) {
    const re = new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, "g");
    let match: RegExpExecArray | null;
    while ((match = re.exec(text))) {
      const value = decodeJsonString(match[1]);
      if (/^https?:\/\//i.test(value)) return value.replace(/\\u0026/gi, "&");
    }
  }
  return "";
}

function findDuration(text: string): number | null {
  const match = text.match(/"(?:duration|videoDuration|video_duration)"\s*:\s*"?(\d+(?:\.\d+)?)"?/i);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  return value > 1000 ? value / 1000 : value;
}

async function fetchHtml(url: string): Promise<string> {
  const res = await fetchWithTimeout(url, {
    headers: { accept: "text/html,application/xhtml+xml" },
  });
  if (!res.ok) return "";
  const buffer = await res.arrayBuffer();
  return new TextDecoder().decode(buffer.slice(0, 2_000_000));
}

/** Resolve public post metadata. Direct video/image links skip the scraping path. */
export async function fetchReferenceMeta(input: string): Promise<ReferenceMeta> {
  const classified = classifyUrl(input);
  if (!classified) throw new Error("Use a YouTube, Instagram or TikTok link, or a direct video URL.");

  const canonical = classified.kind === "page" ? (await resolveRedirects(classified.url)).toString() : classified.url.toString();
  const platform = classified.platform;

  if (platform === "youtube") {
    const id = canonical.match(/[?&]v=([a-z0-9_-]{11})/i)?.[1]
      || canonical.match(/(?:youtu\.be\/|shorts\/|embed\/)([a-z0-9_-]{11})/i)?.[1]
      || null;
    let title = "";
    let author = "";
    let thumbnail: string | null = null;
    if (id) {
      try {
        const res = await fetchWithTimeout(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`,
          { headers: { accept: "application/json" } },
          7000,
        );
        if (res.ok) {
          const data = (await res.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
          title = data.title || "";
          author = data.author_name || "";
          thumbnail = data.thumbnail_url || null;
        }
      } catch {
        /* oEmbed is optional. */
      }
    }
    return {
      url: input.trim(),
      canonical,
      platform,
      title: decodeEntities(title).slice(0, 200) || "YouTube video",
      author: decodeEntities(author).slice(0, 100),
      thumbnail: proxyMediaUrl(thumbnail),
      mediaUrl: null,
      duration: null,
      width: null,
      height: null,
      note: null,
      youtubeId: id || undefined,
    };
  }

  if (classified.kind === "media") {
    return {
      url: input.trim(),
      canonical,
      platform,
      title: decodeURIComponent(classified.url.pathname.split("/").pop() || "Direct media"),
      author: "Direct link",
      thumbnail: null,
      mediaUrl: proxyMediaUrl(canonical),
      duration: null,
      width: null,
      height: null,
      note: null,
    };
  }

  let title = "";
  let author = "";
  let thumbnail = "";
  let mediaUrl = "";
  let duration: number | null = null;

  if (platform === "tiktok") {
    try {
      const res = await fetchWithTimeout(
        `https://www.tiktok.com/oembed?url=${encodeURIComponent(canonical)}`,
        { headers: { accept: "application/json" } },
        7000,
      );
      if (res.ok) {
        const data = (await res.json()) as {
          title?: string;
          author_name?: string;
          thumbnail_url?: string;
        };
        title = data.title || "";
        author = data.author_name || "";
        thumbnail = data.thumbnail_url || "";
      }
    } catch {
      /* oEmbed is optional; the page HTML below is the fallback. */
    }
  }

  let html = await fetchHtml(canonical);
  if (platform === "instagram" && !html) {
    const shortcode = canonical.match(/\/(?:p|reel|tv)\/([^/?#]+)/)?.[1];
    if (shortcode) {
      const kind = canonical.includes("/reel/") ? "reel" : canonical.includes("/tv/") ? "tv" : "p";
      html = await fetchHtml(`https://www.instagram.com/${kind}/${shortcode}/embed/captioned/`);
    }
  }

  if (html) {
    title ||= metaContent(html, ["og:title", "twitter:title"]) || html.match(/<title>([^<]*)<\/title>/i)?.[1] || "";
    author ||= metaContent(html, ["og:site_name"]);
    thumbnail ||= metaContent(html, ["og:image", "twitter:image"]);
    mediaUrl ||= metaContent(html, ["og:video:secure_url", "og:video", "twitter:player:stream"]);
    mediaUrl ||= findJsonString(html, ["playAddr", "downloadAddr", "contentUrl", "video_url", "play_url", "src"]);
    duration ||= findDuration(html);
  }

  if (platform === "tiktok") {
    author = author.replace(/^TikTok\s*-\s*/i, "").trim();
    title = title.replace(/\s*\| TikTok.*$/i, "").replace(/\s*&amp;\s*/g, "&").trim();
  }
  if (platform === "instagram") {
    title = title.replace(/\s*• Instagram.*$/i, "").replace(/\s*\(.*\)\s*$/i, "").trim();
  }

  const note = mediaUrl
    ? null
    : "Post metadata decoded, but Instagram/TikTok blocked direct playback. Upload the same video file below to decode its edit — nothing is uploaded.";

  return {
    url: input.trim(),
    canonical,
    platform,
    title: decodeEntities(title).slice(0, 200) || `${platform} post`,
    author: decodeEntities(author).slice(0, 100),
    thumbnail: proxyMediaUrl(thumbnail),
    mediaUrl: proxyMediaUrl(mediaUrl),
    duration,
    width: null,
    height: null,
    note,
  };
}
