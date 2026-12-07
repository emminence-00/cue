/**
 * Free media providers used by the Find tool.
 *
 * Openverse and Wikimedia Commons work with no key at all. Pexels, Pixabay and
 * Giphy are enabled automatically when their free API keys are present in the
 * environment. Every provider returns the same AssetResult shape so the editor
 * treats downloads identically regardless of where they came from.
 */

import {
  guessMime,
  mimeForKind,
  type AssetKind,
  type AssetResult,
  type AssetSearchResponse,
  type AssetSourceId,
} from "@/lib/assets";
import { allowAssetUrls } from "./registry";

const USER_AGENT = "CueEditor/0.1 (local browser video editor; asset search)";
const OPENVERSE_API = "https://api.openverse.org/v1";
const COMMONS_API = "https://commons.wikimedia.org/w/api.php";
/** Wikipedia exposes the same shared MediaWiki file index if Commons is unreachable. */
const COMMONS_FALLBACK_API = "https://en.wikipedia.org/w/api.php";
const PAGE_SIZE = 18;
const MAX_FETCH = 96;
const CACHE_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 15_000;
const RETRIES = 2;

type Provider = {
  id: AssetSourceId;
  label: string;
  /** Returns up to `count` results, newest/relevant first. */
  run: (count: number) => Promise<AssetResult[]>;
};

type SearchArgs = { query: string; kind: AssetKind; offset: number; providers?: AssetSourceId[] };

type Cached = { at: number; data: AssetSearchResponse };
const cache = new Map<string, Cached>();

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  let lastError = "unknown error";
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json", ...headers },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
      if (res.ok) return (await res.json()) as T;
      lastError = `Upstream returned ${res.status}`;
      // Retry transient upstream failures, not bad keys or bad requests.
      if (res.status < 500 && res.status !== 429) break;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    if (attempt < RETRIES) await wait(250 * (attempt + 1));
  }
  throw new Error(lastError);
}

function stripHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:amp|quot|#39|lt|gt|nbsp);/g, (entity) => {
      switch (entity) {
        case "&amp;":
          return "&";
        case "&quot;":
          return '"';
        case "&#39;":
          return "'";
        case "&lt;":
          return "<";
        case "&gt;":
          return ">";
        default:
          return " ";
      }
    })
    .replace(/\s+/g, " ")
    .trim();
}

function licenseLabel(license: unknown, version: unknown): string {
  const id = String(license ?? "").trim();
  const ver = String(version ?? "").trim();
  if (!id) return "Open license";
  if (id === "cc0") return "CC0";
  if (id === "pdm") return "Public domain";
  return `CC ${id.toUpperCase()} ${ver}`.trim();
}

function titleFromUrl(url: string): string {
  try {
    const name = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
    return name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || "Media";
  } catch {
    return "Media";
  }
}

function validMime(mime: string, kind: AssetKind): boolean {
  return mimeForKind(kind).has(mime.split(";")[0].toLowerCase());
}

/** Keeps bad upstream records from reaching the results grid. */
function normalize(asset: AssetResult, kind: AssetKind): AssetResult | null {
  const mime = asset.mime.split(";")[0].toLowerCase();
  if (!validMime(mime, kind)) return null;
  if (!/^https:\/\//.test(asset.url)) return null;
  return { ...asset, kind, mime };
}

/* ------------------------------------------------------------------ */
/* Openverse — images, transparent PNG stickers and music/audio (no key). */
/* ------------------------------------------------------------------ */

interface OpenverseImage {
  id: string;
  title: string;
  url: string;
  thumbnail: string | null;
  creator: string | null;
  source: string;
  license: string;
  license_version: string;
  foreign_landing_url: string;
  detail_url: string;
  height: number | null;
  width: number | null;
}

interface OpenverseAudio extends OpenverseImage {
  duration: number | null;
  filetype: string | null;
  genres: string[] | null;
}

async function openverse(
  query: string,
  kind: AssetKind,
  count: number,
): Promise<AssetResult[]> {
  const isAudio = kind === "audio";
  const isSticker = kind === "sticker";
  const endpoint = isAudio ? "audio" : "images";
  const pageCount = Math.min(count, 20); // anonymous Openverse caps page_size at 20
  const term = isSticker ? `${query} sticker` : query;

  const params = new URLSearchParams({
    q: term,
    page: "1",
    page_size: String(pageCount),
    license_type: "commercial,modification",
  });
  if (isSticker) params.set("extension", "png");

  const list = async (searchParams: URLSearchParams) => {
    const json = await fetchJson<{ results?: Array<OpenverseImage | OpenverseAudio> }>(
      `${OPENVERSE_API}/${endpoint}/?${searchParams}`,
    );
    return json.results ?? [];
  };

  let items = await list(params);
  // Transparent PNG stickers are a narrow slice; retry without the extension
  // filter so a query like "retro icon" still returns something useful.
  if (isSticker && items.length < 4) {
    const broad = new URLSearchParams(params);
    broad.delete("extension");
    broad.set("q", query);
    items = [...items, ...(await list(broad))];
  }

  const seen = new Set<string>();
  const results: AssetResult[] = [];
  for (const item of items) {
    if (!item.url || seen.has(item.url)) continue;
    seen.add(item.url);
    const audio = isAudio ? (item as OpenverseAudio) : null;
    const mapped: AssetResult = {
      id: `openverse:${item.id}`,
      kind,
      title: stripHtml(item.title) || titleFromUrl(item.url),
      thumb: item.thumbnail,
      url: item.url,
      mime: guessMime(item.url, kind),
      width: Number(item.width) || 0,
      height: Number(item.height) || 0,
      credit: stripHtml(item.creator) || item.source || "Openverse",
      license: licenseLabel(item.license, item.license_version),
      page: item.foreign_landing_url || item.detail_url || "https://openverse.org/",
      source: "openverse",
      sourceLabel: `Openverse · ${item.source || "open license"}`,
      duration: audio?.duration ? Math.round(audio.duration / 1000) : null,
    };
    const clean = normalize(mapped, kind);
    if (clean) results.push(clean);
    if (results.length >= count) break;
  }
  return results;
}

/* ------------------------------------------------------------------ */
/* Wikimedia Commons — freely licensed footage and stills (no key).     */
/* ------------------------------------------------------------------ */

interface CommonsPage {
  pageid?: number;
  title?: string;
  index?: number;
  imageinfo?: Array<{
    url?: string;
    thumburl?: string;
    mime?: string;
    width?: number;
    height?: number;
    descriptionurl?: string;
    extmetadata?: Record<string, { value?: string }>;
  }>;
}

function commonsTerm(query: string, kind: AssetKind): string {
  if (kind === "video") return `${query} filetype:video`;
  if (kind === "sticker") return `${query} sticker filetype:bitmap`;
  return `${query} filetype:bitmap`;
}

async function fetchCommonsFrom(
  api: string,
  query: string,
  kind: AssetKind,
  count: number,
): Promise<AssetResult[]> {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    generator: "search",
    gsrnamespace: "6",
    gsrsearch: commonsTerm(query, kind),
    gsrlimit: String(Math.min(count, 50)),
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiurlwidth: "420",
    iiextmetadatafilter: "Artist|LicenseShortName",
  });

  const json = await fetchJson<{
    query?: { pages?: Record<string, CommonsPage> };
  }>(`${api}?${params}`);

  const pages = Object.values(json.query?.pages ?? {}).sort(
    (a, b) => (a.index ?? 0) - (b.index ?? 0),
  );

  const results: AssetResult[] = [];
  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!info?.url || !info.mime) continue;
    const meta = info.extmetadata ?? {};
    const mapped: AssetResult = {
      id: `commons:${page.pageid ?? page.title ?? results.length}`,
      kind,
      title: String(page.title ?? "Asset").replace(/^File:/i, ""),
      thumb: info.thumburl ?? (kind === "video" ? null : info.url),
      url: info.url,
      mime: info.mime,
      width: Number(info.width) || 0,
      height: Number(info.height) || 0,
      credit: stripHtml(meta.Artist?.value) || "Wikimedia Commons",
      license: stripHtml(meta.LicenseShortName?.value) || "Free license",
      page: String(info.descriptionurl ?? "https://commons.wikimedia.org/"),
      source: "commons",
      sourceLabel: "Wikimedia Commons",
      duration: null,
    };
    const clean = normalize(mapped, kind);
    if (clean) results.push(clean);
    if (results.length >= count) break;
  }
  return results;
}

async function fetchCommons(
  query: string,
  kind: AssetKind,
  count: number,
): Promise<AssetResult[]> {
  try {
    return await fetchCommonsFrom(COMMONS_API, query, kind, count);
  } catch {
    return fetchCommonsFrom(COMMONS_FALLBACK_API, query, kind, count);
  }
}

async function commons(query: string, kind: AssetKind, count: number): Promise<AssetResult[]> {
  const results = await fetchCommons(query, kind, count);
  // "Sticker" is not a Commons file type; broaden the search when it comes up short.
  if (kind === "sticker" && results.length < Math.min(5, count)) {
    const fallback = await fetchCommons(query, "image", count);
    const seen = new Set(results.map((r) => r.id));
    for (const item of fallback) {
      if (seen.has(item.id)) continue;
      results.push({ ...item, kind: "sticker" });
      if (results.length >= count) break;
    }
  }
  return results;
}

/* ------------------------------------------------------------------ */
/* Pexels — HD stock photos and footage (free key).                     */
/* ------------------------------------------------------------------ */

interface PexelsPhoto {
  id: number;
  width: number;
  height: number;
  url: string;
  photographer: string;
  alt: string | null;
  src: { original?: string; large?: string; medium?: string };
}

interface PexelsVideo {
  id: number;
  width: number;
  height: number;
  duration: number;
  url: string;
  image: string;
  user: { name?: string };
  video_files: Array<{
    link?: string;
    file_type?: string;
    quality?: string;
    width?: number;
    height?: number;
  }>;
}

async function pexels(query: string, kind: AssetKind, count: number): Promise<AssetResult[]> {
  const key = env("PEXELS_API_KEY");
  if (!key) return [];
  const isVideo = kind === "video";
  const params = new URLSearchParams({
    query,
    page: "1",
    per_page: String(Math.min(count, 40)),
  });
  const path = isVideo ? "videos/search" : "search";
  const json = await fetchJson<{ photos?: PexelsPhoto[]; videos?: PexelsVideo[] }>(
    `https://api.pexels.com/v1/${path}?${params}`,
    { Authorization: key },
  );

  const results: AssetResult[] = [];
  if (isVideo) {
    for (const video of json.videos ?? []) {
      const files = (video.video_files ?? [])
        .filter((file) => file.link && (!file.file_type || file.file_type === "video/mp4"))
        .sort((a, b) => {
          const score = (f: typeof a) =>
            (f.quality === "hd" ? 100 : 0) + Math.min(50, Math.round((f.width ?? 0) / 40));
          return score(b) - score(a);
        });
      const file = files[0];
      if (!file?.link) continue;
      const clean = normalize(
        {
          id: `pexels:${video.id}`,
          kind,
          title: `Pexels video ${video.id}`,
          thumb: video.image || null,
          url: file.link,
          mime: "video/mp4",
          width: Number(file.width) || Number(video.width) || 0,
          height: Number(file.height) || Number(video.height) || 0,
          credit: video.user?.name || "Pexels",
          license: "Pexels License",
          page: video.url,
          source: "pexels",
          sourceLabel: "Pexels",
          duration: Number(video.duration) || null,
        },
        kind,
      );
      if (clean) results.push(clean);
    }
  } else {
    for (const photo of json.photos ?? []) {
      const url = photo.src?.large || photo.src?.original;
      if (!url) continue;
      const clean = normalize(
        {
          id: `pexels:${photo.id}`,
          kind,
          title: stripHtml(photo.alt) || `Pexels photo ${photo.id}`,
          thumb: photo.src?.medium || url,
          url,
          mime: guessMime(url, kind),
          width: Number(photo.width) || 0,
          height: Number(photo.height) || 0,
          credit: photo.photographer || "Pexels",
          license: "Pexels License",
          page: photo.url,
          source: "pexels",
          sourceLabel: "Pexels",
          duration: null,
        },
        kind,
      );
      if (clean) results.push(clean);
    }
  }
  return results.slice(0, count);
}

/* ------------------------------------------------------------------ */
/* Pixabay — stock photos and footage (free key).                       */
/* ------------------------------------------------------------------ */

interface PixabayHit {
  id: number;
  pageURL: string;
  type: string;
  tags?: string;
  previewURL?: string;
  webformatURL?: string;
  largeImageURL?: string;
  user?: string;
  duration?: number;
  videos?: Record<
    string,
    { url?: string; width?: number; height?: number; size?: number }
  >;
}

async function pixabay(query: string, kind: AssetKind, count: number): Promise<AssetResult[]> {
  const key = env("PIXABAY_API_KEY");
  if (!key) return [];
  const isVideo = kind === "video";
  const params = new URLSearchParams({
    key,
    q: query,
    page: "1",
    per_page: String(Math.min(count, 40)),
    ...(isVideo ? { video_type: "film" } : { image_type: "photo" }),
  });
  const path = isVideo ? "videos" : "";
  const json = await fetchJson<{ hits?: PixabayHit[] }>(
    `https://pixabay.com/api/${path}?${params}`,
  );

  const results: AssetResult[] = [];
  for (const hit of json.hits ?? []) {
    let url = "";
    let width = 0;
    let height = 0;
    let thumb: string | null = null;
    let duration: number | null = null;
    if (isVideo) {
      const variants = hit.videos ?? {};
      const file = variants.large ?? variants.medium ?? variants.small ?? variants.tiny;
      url = file?.url ?? "";
      width = Number(file?.width) || 0;
      height = Number(file?.height) || 0;
      duration = Number(hit.duration) || null;
    } else {
      url = hit.largeImageURL || hit.webformatURL || "";
      thumb = hit.previewURL || hit.webformatURL || null;
    }
    if (!url) continue;
    const title =
      String(hit.tags ?? "")
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean)
        .slice(0, 4)
        .join(" ") || `Pixabay ${isVideo ? "video" : "photo"} ${hit.id}`;
    const clean = normalize(
      {
        id: `pixabay:${hit.id}`,
        kind,
        title,
        thumb,
        url,
        mime: guessMime(url, kind),
        width,
        height,
        credit: hit.user || "Pixabay",
        license: "Pixabay License",
        page: hit.pageURL,
        source: "pixabay",
        sourceLabel: "Pixabay",
        duration,
      },
      kind,
    );
    if (clean) results.push(clean);
  }
  return results.slice(0, count);
}

/* ------------------------------------------------------------------ */
/* Google Images — official Custom Search JSON API (key + engine id).   */
/* ------------------------------------------------------------------ */

interface GoogleImageItem {
  title?: string;
  link?: string;
  displayLink?: string;
  mime?: string;
  snippet?: string;
  image?: {
    contextLink?: string;
    height?: number;
    width?: number;
    byteSize?: number;
    thumbnailLink?: string;
    thumbnailHeight?: number;
    thumbnailWidth?: number;
  };
}

/**
 * Google's image index through the official API. No scraping, no ToS grey
 * area: this is a documented, metered Google product.
 *
 * `rights` filters the index to licences that allow reuse
 * (cc_publicdomain | cc_attribute | cc_sharealike | cc_noncommercial |
 * cc_nonderived). It is on by default — Google image search without it
 * returns copyrighted press photos, which is exactly what an editor must not
 * import. Set GOOGLE_IMAGES_RIGHTS to empty to search the whole index, and
 * set GOOGLE_IMAGES_LICENSE_NOTE to describe what you intend to do with it.
 */
export const GOOGLE_IMAGE_RIGHTS = "cc_publicdomain|cc_attribute|cc_sharealike|cc_noncommercial|cc_nonderived";

async function googleImages(query: string, kind: AssetKind, count: number, offset = 0): Promise<AssetResult[]> {
  if (kind !== "image") return [];
  const key = env("GOOGLE_API_KEY");
  const cx = env("GOOGLE_CSE_ID");
  if (!key || !cx) return [];

  const rights = env("GOOGLE_IMAGES_RIGHTS") || GOOGLE_IMAGE_RIGHTS;
  const params = new URLSearchParams({
    key,
    cx,
    q: query,
    searchType: "image",
    num: String(Math.min(10, Math.max(1, count))),
    safe: "high",
    ...(offset > 0 ? { start: String(offset + 1) } : {}),
    ...(rights ? { rights } : {}),
  });
  const json = await fetchJson<{ items?: GoogleImageItem[] }>(
    `https://www.googleapis.com/customsearch/v1?${params}`,
  );

  const results: AssetResult[] = [];
  (json.items ?? []).forEach((item, index) => {
    const url = item.link ?? "";
    if (!url) return;
    const width = Number(item.image?.width) || 0;
    const height = Number(item.image?.height) || 0;
    const clean: AssetResult = {
      id: `google:${offset + index}:${(item.title ?? "image").slice(0, 40)}`,
      kind: "image",
      title: (item.title ?? "Google image").replace(/\s+/g, " ").slice(0, 120),
      // Google's own thumbnail host: safe to render and small.
      thumb: item.image?.thumbnailLink ?? null,
      url,
      mime: item.mime && /^image\//.test(item.mime) ? item.mime : guessMime(url, "image"),
      width,
      height,
      credit: item.displayLink ?? "Google Images",
      license: rights ? "CC / public domain (filtered)" : "Varies — check the source page",
      page: item.image?.contextLink ?? url,
      source: "google",
      sourceLabel: "Google Images",
      duration: null,
    };
    results.push(clean);
  });
  return results.slice(0, count);
}

/* ------------------------------------------------------------------ */
/* Giphy — animated stickers and short MP4 loops (free key).            */
/* ------------------------------------------------------------------ */

interface GiphyImage {
  url?: string;
  webp?: string;
  mp4?: string;
  width?: string;
  height?: string;
}
interface GiphyItem {
  id: string;
  title: string;
  bitly_url?: string;
  url?: string;
  images: {
    original?: GiphyImage;
    fixed_width?: GiphyImage;
    fixed_height?: GiphyImage;
  };
}

async function giphy(query: string, kind: AssetKind, count: number): Promise<AssetResult[]> {
  const key = env("GIPHY_API_KEY");
  if (!key) return [];
  const isSticker = kind === "sticker";
  const params = new URLSearchParams({
    api_key: key,
    q: query,
    limit: String(Math.min(count, 50)),
    offset: "0",
    rating: "g",
  });
  const endpoint = isSticker ? "stickers" : "gifs";
  const json = await fetchJson<{ data?: GiphyItem[] }>(
    `https://api.giphy.com/v1/${endpoint}/search?${params}`,
  );

  const results: AssetResult[] = [];
  for (const item of json.data ?? []) {
    const original = item.images?.original;
    const fixed = item.images?.fixed_width ?? item.images?.fixed_height;
    const thumb = fixed?.webp || fixed?.url || original?.url || null;
    // The video tab needs a real MP4; GIFs are not decodable as video on canvas.
    const url = isSticker ? original?.url || fixed?.url || "" : original?.mp4 || fixed?.mp4 || "";
    if (!url) continue;
    const clean = normalize(
      {
        id: `giphy:${item.id}`,
        kind,
        title: stripHtml(item.title) || `Giphy ${item.id}`,
        thumb,
        url,
        mime: isSticker ? "image/gif" : "video/mp4",
        width: Number(original?.width) || 0,
        height: Number(original?.height) || 0,
        credit: "Giphy",
        license: "Giphy Terms",
        page: item.bitly_url || item.url || "https://giphy.com/",
        source: "giphy",
        sourceLabel: "Giphy",
        duration: null,
      },
      kind,
    );
    if (clean) results.push(clean);
  }
  return results.slice(0, count);
}

/* ------------------------------------------------------------------ */
/* Provider selection and aggregation.                                  */
/* ------------------------------------------------------------------ */

function providersFor(query: string, kind: AssetKind): Provider[] {
  const providers: Provider[] = [];
  // Openverse first: it has the most permissive licenses and works with no key.
  providers.push({ id: "openverse", label: "Openverse", run: (n) => openverse(query, kind, n) });

  if (kind === "video" || kind === "image") {
    providers.push({
      id: "commons",
      label: "Wikimedia Commons",
      run: (n) => commons(query, kind, n),
    });
    if (env("PEXELS_API_KEY")) {
      providers.push({ id: "pexels", label: "Pexels", run: (n) => pexels(query, kind, n) });
    }
    if (env("PIXABAY_API_KEY")) {
      providers.push({ id: "pixabay", label: "Pixabay", run: (n) => pixabay(query, kind, n) });
    }
  }
  if (kind === "sticker" || kind === "video") {
    if (env("GIPHY_API_KEY")) {
      providers.push({ id: "giphy", label: "Giphy", run: (n) => giphy(query, kind, n) });
    }
  }
  if (kind === "image" && env("GOOGLE_API_KEY") && env("GOOGLE_CSE_ID")) {
    providers.push({ id: "google", label: "Google Images", run: (n) => googleImages(query, kind, n) });
  }
  return providers;
}

/**
 * Interleave provider buckets rather than concatenating them so the first
 * screen always mixes sources. Each provider is asked for a proportional
 * share of the requested window, keeping positions stable across pages.
 */
function interleave(buckets: AssetResult[][]): AssetResult[] {
  const merged: AssetResult[] = [];
  const seen = new Set<string>();
  const longest = Math.max(0, ...buckets.map((bucket) => bucket.length));
  for (let i = 0; i < longest; i++) {
    for (const bucket of buckets) {
      const item = bucket[i];
      if (!item) continue;
      const key = `${item.kind}:${item.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
  }
  return merged;
}

export async function searchAssets({
  query,
  kind,
  offset,
  providers: only,
}: SearchArgs): Promise<AssetSearchResponse> {
  const key = `${kind}:${query.toLowerCase()}:${offset}:${(only ?? []).join(",")}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;

  const target = Math.min(offset + PAGE_SIZE, MAX_FETCH);
  const wanted = providersFor(query, kind).filter((provider) => !only || only.includes(provider.id as AssetSourceId));
  const providers = wanted.length > 0 ? wanted : providersFor(query, kind);
  const share = Math.max(PAGE_SIZE, Math.ceil(target / Math.max(1, providers.length)));
  const settled = await Promise.allSettled(
    providers.map((provider) => provider.run(Math.min(share, 50))),
  );

  const buckets: AssetResult[][] = [];
  const sources: AssetSourceId[] = [];
  const warnings: string[] = [];
  settled.forEach((outcome, index) => {
    const provider = providers[index];
    if (outcome.status === "fulfilled") {
      if (outcome.value.length > 0) {
        buckets.push(outcome.value);
        sources.push(provider.id);
      }
    } else {
      const detail = outcome.reason instanceof Error ? outcome.reason.message : "unknown error";
      warnings.push(`${provider.label} did not respond (${detail}).`);
    }
  });

  const merged = interleave(buckets);
  allowAssetUrls(merged.map((item) => item.url));
  const results = merged.slice(offset, offset + PAGE_SIZE);
  const hasMore = offset + PAGE_SIZE < Math.min(merged.length, MAX_FETCH);
  const data: AssetSearchResponse = {
    results,
    nextOffset: hasMore ? offset + PAGE_SIZE : null,
    source: sources.length
      ? sources.map((id) => providers.find((p) => p.id === id)?.label ?? id).join(" + ")
      : "Free media providers",
    sources,
    warnings,
  };

  // Do not pin a transient outage in the cache — the next search should retry.
  if (merged.length > 0) {
    if (cache.size > 80) cache.delete(cache.keys().next().value as string);
    cache.set(key, { at: Date.now(), data });
  }
  return data;
}

/** Report which optional providers have credentials configured. */
export function configuredSources(): AssetSourceId[] {
  const ids: AssetSourceId[] = ["openverse", "commons"];
  if (env("PEXELS_API_KEY")) ids.push("pexels");
  if (env("PIXABAY_API_KEY")) ids.push("pixabay");
  if (env("GIPHY_API_KEY")) ids.push("giphy");
  return ids;
}
