/**
 * CC0 / public-domain sound-effect library (Robj1925/free-sfx-library).
 *
 * The repo ships 7,863 CC0/public-domain/Unlicense files plus a
 * machine-readable CATALOG.csv (path, source, category, duration_s,
 * sample_rate, channels, format, sha256). File bytes are served from
 * raw.githubusercontent.com, and every URL this module returns is registered
 * in the asset allowlist so it downloads through /api/assets/download exactly
 * like any other stock result — no key, no account, no per-request rate limit
 * beyond GitHub's raw CDN.
 *
 * The catalog is ~1.4 MB of CSV, so it is fetched once and kept in-process:
 * a 30-minute TTL on the parsed rows, a bounded cache of ranked results per
 * phrase, and a hard row ceiling so a malformed upstream file cannot grow
 * without limit. When GitHub is unreachable the shelf degrades to an empty
 * result instead of failing the request; a stale catalog is preferred over
 * none, because a working shelf beats a correct-to-the-second one.
 */

import { guessMime, type AssetResult } from "@/lib/assets";
import { allowAssetUrls } from "@/lib/assets/registry";

const RAW_BASE = "https://raw.githubusercontent.com/Robj1925/free-sfx-library/main/";
const PAGE_BASE = "https://github.com/Robj1925/free-sfx-library/blob/main/";
const CATALOG_URL = `${RAW_BASE}CATALOG.csv`;
const USER_AGENT = "CueEditor/0.1 (local browser video editor; sound effects)";
const CATALOG_TTL_MS = 30 * 60 * 1000;
/** A failed fetch is never pinned for the full TTL — the next search retries. */
const RETRY_MS = 60 * 1000;
const QUERY_TTL_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 25_000;
/** The published catalog is ~7.9k rows; this is headroom, not a target. */
const MAX_ROWS = 20_000;
const MAX_CACHED_QUERIES = 200;
/** Every entry here is CC0 / public domain / Unlicense. */
const SFX_LICENSE = "CC0 1.0";
const SOURCE_LABEL = "Free SFX library";

/** One catalog row: the parts an editor needs, nothing else. */
interface SfxEntry {
  /** Repo-relative path, e.g. "sounds/sfx-kit/whooshes/whoosh-fast-hard.wav". */
  path: string;
  /** Pack it came from — the honest credit for attribution. */
  source: string;
  /** The pack's own grouping, e.g. "whooshes". */
  category: string;
  /** Seconds, as reported by the catalog. */
  duration: number;
  /** Filename without extension, readable as a title. */
  title: string;
  /** Lowercase title words, used for keyword scoring. */
  tokens: string[];
  url: string;
  page: string;
  id: string;
}

interface Catalog {
  at: number;
  entries: SfxEntry[];
  /** Why the catalog is empty, when it is. */
  error: string | null;
}

interface Ranked {
  at: number;
  data: AssetResult[];
}

let catalog: Catalog | null = null;
const ranked = new Map<string, Ranked>();

/**
 * Spellings people actually type, mapped to the words the catalog uses. A
 * query is expanded by these before scoring so "swoosh" still finds
 * "whoosh-fast-hard" and "camera shutter click" still finds "camera-shutter".
 */
const SYNONYMS: Record<string, string[]> = {
  swoosh: ["whoosh", "woosh", "swipe", "swish"],
  woosh: ["whoosh"],
  swish: ["whoosh", "swipe"],
  swipe: ["whoosh", "swish"],
  sweep: ["whoosh", "swipe"],
  rise: ["riser", "rising", "build"],
  riser: ["rise", "build", "tension"],
  building: ["build", "riser"],
  buildup: ["build", "riser"],
  hit: ["impact", "boom", "crash"],
  impact: ["hit", "boom", "crash"],
  boom: ["impact", "hit", "sub"],
  slam: ["impact", "hit"],
  drop: ["bass", "sub"],
  bass: ["drop", "sub"],
  sub: ["bass", "drop"],
  scratch: ["vinyl", "record"],
  vinyl: ["scratch", "record"],
  record: ["vinyl", "scratch"],
  camera: ["shutter", "flash"],
  shutter: ["camera", "click"],
  click: ["button", "ui"],
  ui: ["interface", "button"],
  button: ["click", "ui"],
  interface: ["ui", "click"],
  coin: ["pickup", "money"],
  pickup: ["coin", "item"],
  powerup: ["power", "charge"],
  power: ["powerup", "charge"],
  charge: ["powerup", "power"],
  footstep: ["step", "footsteps", "walk"],
  footsteps: ["step", "footstep"],
  steps: ["footstep", "step"],
  walking: ["footstep", "step"],
  door: ["doorbell", "open", "close"],
  dice: ["dice", "roll", "shuffle"],
  foley: ["cloth", "fabric", "touch", "slide", "paper", "wood"],
  ambience: ["ambient", "room", "tone", "bed"],
  ambient: ["ambience", "room", "tone"],
  applause: ["crowd", "cheer", "cheering", "clapping", "celebration"],
  crowd: ["applause", "cheering", "clapping"],
  pop: ["bubble"],
  error: ["fail", "failure", "negative", "knock"],
  fail: ["error", "failure"],
  success: ["confirm", "positive", "complete", "chime", "ding"],
  confirm: ["success", "positive"],
  notification: ["alert", "chime", "ding", "beep", "message"],
  alert: ["notification", "chime"],
  glitch: ["digital", "distortion"],
  transition: ["whoosh", "swipe"],
  jingle: ["intro", "logo", "sting"],
};

/* ------------------------------------------------------------------ */
/* Catalog fetch and parse                                              */
/* ------------------------------------------------------------------ */

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One retry, then give up quietly. A dropped connection mid-fetch must not
 * take the whole effects shelf down with it.
 */
async function fetchCatalogText(): Promise<{ text: string } | { error: string }> {
  let detail = "unknown error";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(CATALOG_URL, {
        headers: { "User-Agent": USER_AGENT, Accept: "text/csv,text/plain,*/*" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
      if (res.ok) return { text: await res.text() };
      detail = `Upstream returned ${res.status}`;
      // 404/410 will not fix themselves; a 5xx or 429 might.
      if (res.status < 500 && res.status !== 429) break;
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    }
    if (attempt === 0) await wait(400);
  }
  return { error: detail };
}

/**
 * RFC 4180 field/row split: quoted fields may hold commas, newlines and
 * doubled quotes. The catalog's own category column uses all three.
 */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    if (row.some((value) => value !== "")) rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
          continue;
        }
        quoted = false;
        continue;
      }
      field += ch;
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
      continue;
    }
    if (ch === ",") {
      endField();
      continue;
    }
    if (ch === "\n") {
      endRow();
      continue;
    }
    if (ch !== "\r") field += ch;
  }
  endRow();
  return rows;
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
}

function tokensOf(title: string): string[] {
  return normalize(title)
    .split(" ")
    .filter((word) => word.length > 1);
}

/**
 * Only repo-relative audio paths are followed. Spaces and "#" are legal in
 * file names here, so every segment is percent-encoded — a raw "#" would be
 * read as a URL fragment and break the download.
 */
function rawUrlFor(path: string): string {
  return `${RAW_BASE}${path.split("/").map((segment) => encodeURIComponent(segment)).join("/")}`;
}

function usablePath(path: string): boolean {
  const clean = path.trim();
  return clean.startsWith("sounds/") && !clean.startsWith("/") && !clean.includes("..") && /\.\w{2,5}$/.test(clean);
}

function toEntry(path: string, source: string, category: string, duration: string): SfxEntry | null {
  const clean = path.trim();
  if (!usablePath(clean)) return null;
  const url = rawUrlFor(clean);
  const file = clean.split("/").pop() ?? clean;
  const title = normalize(file.replace(/\.[^.]+$/, "")) || "Sound effect";
  return {
    path: clean,
    source: source.trim() || "free-sfx-library",
    category: category.trim(),
    duration: Number(duration) > 0 ? Math.round(Number(duration) * 1000) / 1000 : 0,
    title,
    tokens: tokensOf(title),
    url,
    page: `${PAGE_BASE}${rawUrlFor(clean).slice(RAW_BASE.length)}`,
    id: `sfx:${clean}`,
  };
}

/** Map the header row to column indexes so a column order change is harmless. */
function parseCatalog(text: string): SfxEntry[] {
  const rows = parseCsv(text);
  if (rows.length < 2) return [];
  const header = rows[0].map((column) => column.trim().toLowerCase());
  const at = (name: string) => header.indexOf(name);
  const cols = {
    path: at("path"),
    source: at("source"),
    category: at("category"),
    duration: at("duration_s"),
  };
  if (cols.path < 0) return [];

  const entries: SfxEntry[] = [];
  for (let i = 1; i < rows.length && entries.length < MAX_ROWS; i += 1) {
    const row = rows[i];
    const entry = toEntry(
      row[cols.path] ?? "",
      cols.source < 0 ? "" : row[cols.source] ?? "",
      cols.category < 0 ? "" : row[cols.category] ?? "",
      cols.duration < 0 ? "" : row[cols.duration] ?? "",
    );
    if (entry) entries.push(entry);
  }
  return entries;
}

/**
 * The parsed catalog, cached in-process. `force` re-fetches for a refresh
 * request. On failure an older catalog is kept so the shelf keeps working.
 */
export async function loadSfxCatalog(force = false): Promise<Catalog> {
  const ttl = catalog?.error ? RETRY_MS : CATALOG_TTL_MS;
  if (!force && catalog && Date.now() - catalog.at < ttl) return catalog;

  const outcome = await fetchCatalogText();
  if ("error" in outcome) {
    if (catalog) return catalog;
    catalog = {
      at: Date.now(),
      entries: [],
      error: `The sound-effect library could not be reached (${outcome.error}).`,
    };
    return catalog;
  }

  const entries = parseCatalog(outcome.text);
  catalog = entries.length
    ? { at: Date.now(), entries, error: null }
    : {
        at: Date.now(),
        entries: [],
        error: catalog?.error ?? "The sound-effect library returned no usable rows.",
      };
  return catalog;
}

/* ------------------------------------------------------------------ */
/* Ranking                                                             */
/* ------------------------------------------------------------------ */

/** The words the user typed, plus the catalog spellings for them. */
function expandQuery(query: string): { words: string[]; aliases: string[] } {
  const words = normalize(query)
    .split(" ")
    .filter((word) => word.length > 1);
  const aliases: string[] = [];
  for (const word of words) {
    for (const alias of SYNONYMS[word] ?? []) {
      if (!aliases.includes(alias) && !words.includes(alias)) aliases.push(alias);
    }
  }
  return { words, aliases };
}

/** Short sounds first: a 40-minute field recording is not an effect. */
function durationScore(seconds: number): number {
  if (seconds <= 0) return 0;
  if (seconds <= 4) return 3;
  if (seconds <= 10) return 1;
  return -2;
}

/**
 * Literal query words count double: "impact" should return an impact, not
 * whatever else happens to be called a hit. Synonyms keep a search broad
 * without outranking the word the user actually typed.
 */
function matchScore(entry: SfxEntry, words: string[], aliases: string[], phrase: string): number {
  const hay = normalize(`${entry.title} ${entry.category} ${entry.source}`);
  const weight = (word: string, hit: number) => {
    if (entry.tokens.includes(word)) return hit;
    if (hay.includes(word)) return hit / 2;
    // "footsteps" vs "footstep", "powerup" vs "power-up": prefix is enough.
    if (word.length >= 4 && entry.tokens.some((token) => token.startsWith(word) || word.startsWith(token))) {
      return hit / 2;
    }
    return 0;
  };
  let score = 0;
  for (const word of words) score += weight(word, 4);
  for (const alias of aliases) score += weight(alias, 2);
  // A multi-word phrase that appears verbatim ("vinyl scratch") beats any
  // pile of single-word hits. The phrase is what the user asked for, not the
  // expanded synonym list.
  if (/\s/.test(phrase) && hay.includes(phrase)) score += 6;
  return score;
}

function rank(entries: SfxEntry[], query: string, limit: number): AssetResult[] {
  const { words, aliases } = expandQuery(query);
  if (words.length === 0) return [];
  const phrase = normalize(query);

  const scored = entries
    .map((entry) => ({ entry, score: matchScore(entry, words, aliases, phrase) }))
    .filter((hit) => hit.score > 0)
    // Keyword relevance first, short sounds next, then a stable name order.
    .sort((a, b) => b.score + durationScore(b.entry.duration) - (a.score + durationScore(a.entry.duration))
      || a.entry.duration - b.entry.duration
      || a.entry.title.localeCompare(b.entry.title));

  // The same sound is often mirrored in more than one pack; show it once.
  const seen = new Set<string>();
  const out: AssetResult[] = [];
  for (const hit of scored) {
    const key = hit.entry.title;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(toAssetResult(hit.entry));
    if (out.length >= limit) break;
  }
  return out;
}

function toAssetResult(entry: SfxEntry): AssetResult {
  return {
    id: entry.id,
    kind: "audio",
    title: entry.title,
    thumb: null,
    url: entry.url,
    mime: guessMime(entry.url, "audio"),
    width: 0,
    height: 0,
    credit: entry.source,
    license: SFX_LICENSE,
    page: entry.page,
    source: "freesfx",
    sourceLabel: SOURCE_LABEL,
    duration: entry.duration > 0 ? entry.duration : null,
  };
}

/**
 * Ranked CC0 matches for a phrase, registered for download. Returns an empty
 * list when the phrase is too short or the library is unreachable — callers
 * fall back to the Openverse audio search rather than showing nothing.
 */
export async function searchSfxLibrary(query: string, limit = 8): Promise<AssetResult[]> {
  const clean = normalize(query);
  if (clean.length < 2) return [];
  const size = Math.max(1, Math.min(24, Math.floor(limit) || 8));

  const state = await loadSfxCatalog();
  if (state.entries.length === 0) return [];

  const key = `${clean}:${size}`;
  const hit = ranked.get(key);
  if (hit && Date.now() - hit.at < QUERY_TTL_MS) return hit.data;

  const results = rank(state.entries, clean, size);
  allowAssetUrls(results.map((result) => result.url));
  if (ranked.size > MAX_CACHED_QUERIES) {
    const oldest = ranked.keys().next().value;
    if (oldest) ranked.delete(oldest);
  }
  ranked.set(key, { at: Date.now(), data: results });
  return results;
}