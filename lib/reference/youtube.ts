/**
 * Server-side YouTube storyboard decoding.
 *
 * YouTube generates a public sprite sheet of evenly spaced frames for every
 * video. We can read those frames without downloading the video or using an
 * API key, which gives us a real look at a short's cuts, pace, palette and
 * grade — not a guess from its title. The output is the same StyleProfile the
 * local video analyzer produces, so the rebuild path is unchanged.
 */
import sharp from "sharp";
import type { FilterPreset } from "@/lib/editor/presets";
import type { QAspect } from "@/lib/quick";
import type { StyleProfile, StyleShot, TransitionKind } from "./types";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAX_SECONDS = 45;
const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);

/** Accept every common YouTube URL shape and return the 11-char video id. */
export function youtubeId(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    const host = url.hostname.toLowerCase().replace(/^www\.|^m\.|^music\./, "");
    if (host === "youtu.be") {
      const id = url.pathname.slice(1).split("/")[0];
      return /^[a-z0-9_-]{11}$/i.test(id) ? id : null;
    }
    if (host === "youtube.com" || host === "youtube-nocookie.com") {
      const id = url.searchParams.get("v") || url.pathname.match(/^\/(?:shorts|embed|live)\/([a-z0-9_-]{11})/i)?.[1];
      return id && /^[a-z0-9_-]{11}$/i.test(id) ? id : null;
    }
  } catch {
    /* not a URL */
  }
  return null;
}

interface StoryboardLevel {
  level: number;
  width: number;
  height: number;
  cols: number;
  rows: number;
  interval: number; // seconds between frames
  sigh: string;
  base: string;
}

function unescapeJson(value: string): string {
  return value
    .replace(/\\u0026/gi, "&")
    .replace(/\\\//g, "/")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}

async function fetchText(url: string, ms = 9000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      cache: "no-store",
      headers: { "user-agent": UA, "accept-language": "en-US,en;q=0.9" },
    });
    if (!res.ok) throw new Error(`YouTube returned ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/** Pull the storyboard spec out of the watch page. */
async function storyboardSpec(id: string): Promise<StoryboardLevel[]> {
  const html = await fetchText(`https://www.youtube.com/watch?v=${id}&hl=en`);
  const match = html.match(/"playerStoryboardSpecRenderer"\s*:\s*\{\s*"spec"\s*:\s*"([^"]+)"/);
  if (!match) throw new Error("This video has no public storyboard. Try a different short or upload the file instead.");

  const spec = unescapeJson(match[1]);
  const [base, ...levels] = spec.split("|");
  const parsed: StoryboardLevel[] = [];

  levels.forEach((entry, index) => {
    const parts = entry.split("#");
    if (parts.length < 8) return;
    const [width, height, , cols, rows, intervalMs, , sigh] = parts;
    const interval = Number(intervalMs) / 1000;
    if (!Number(width) || !Number(height) || !Number(cols) || !Number(rows) || !Number.isFinite(interval)) return;
    parsed.push({
      level: index,
      width: Number(width),
      height: Number(height),
      cols: Number(cols),
      rows: Number(rows),
      interval: interval > 0 ? interval : 1,
      sigh,
      base,
    });
  });

  if (!parsed.length) throw new Error("The storyboard could not be parsed.");
  // Prefer the largest frames for better cut detection (level 3 = 320x180).
  return parsed.sort((a, b) => b.width - a.width);
}

interface FrameStat {
  time: number;
  lum: number;
  sat: number;
  contrast: number;
  edge: number;
  bottomEdge: number;
  diff: number;
  rgb: [number, number, number];
}

const SIZE = 48;

async function fetchBinary(url: string, ms = 9000): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { "user-agent": UA } });
    if (!res.ok) throw new Error(`Storyboard tile returned ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

async function frameStats(spec: StoryboardLevel, sheets: number, duration: number): Promise<FrameStat[]> {
  const stats: FrameStat[] = [];
  const perSheet = spec.cols * spec.rows;
  let previous: Uint8Array | null = null;

  for (let sheet = 0; sheet < sheets; sheet += 1) {
    const url = `${spec.base.replace("$L", String(spec.level)).replace("$N", `M${sheet}`)}&sigh=${encodeURIComponent(spec.sigh)}`;
    let raw: Buffer;
    try {
      raw = await fetchBinary(url);
    } catch {
      break; // no more sheets available
    }

    // Resize the whole sprite to SIZEpx tiles so each frame is exactly SIZE x SIZE.
    const { data, info } = await sharp(raw)
      .resize(SIZE * spec.cols, SIZE * spec.rows, { fit: "fill" })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const channels = info.channels;
    const rowBytes = SIZE * spec.cols * channels;

    for (let tile = 0; tile < perSheet; tile += 1) {
      const time = (sheet * perSheet + tile) * spec.interval;
      if (time >= duration) break;
      const col = tile % spec.cols;
      const row = Math.floor(tile / spec.cols);
      const pixels = new Uint8Array(SIZE * SIZE * 3);
      for (let y = 0; y < SIZE; y += 1) {
        const src = (row * SIZE + y) * rowBytes + col * SIZE * channels;
        for (let x = 0; x < SIZE; x += 1) {
          const s = src + x * channels;
          const d = (y * SIZE + x) * 3;
          pixels[d] = data[s];
          pixels[d + 1] = data[s + 1];
          pixels[d + 2] = data[s + 2];
        }
      }
      stats.push(statOf(pixels, previous, time));
      previous = pixels;
    }
  }
  return stats;
}

function statOf(data: Uint8Array, previous: Uint8Array | null, time: number): FrameStat {
  const pixels = SIZE * SIZE;
  const channels = 3;
  let sumL = 0, sumL2 = 0, sumS = 0, sumR = 0, sumG = 0, sumB = 0;
  let edge = 0, bottomEdge = 0, diff = 0, diffCount = 0;

  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const i = (y * SIZE + x) * channels;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
      sumL += lum; sumL2 += lum * lum; sumS += sat;
      sumR += r; sumG += g; sumB += b;
      if (x < SIZE - 1) {
        const j = i + channels;
        const nextLum = (0.2126 * data[j] + 0.7152 * data[j + 1] + 0.0722 * data[j + 2]) / 255;
        const gradient = Math.abs(lum - nextLum);
        edge += gradient;
        if (y >= Math.floor(SIZE * 0.62)) bottomEdge += gradient;
      }
      if (previous && (x + y) % 4 === 0) {
        diff += (Math.abs(r - previous[i]) + Math.abs(g - previous[i + 1]) + Math.abs(b - previous[i + 2])) / (3 * 255);
        diffCount += 1;
      }
    }
  }
  const mean = sumL / pixels;
  return {
    time,
    lum: mean,
    sat: sumS / pixels,
    contrast: Math.sqrt(Math.max(0, sumL2 / pixels - mean * mean)),
    edge: edge / (pixels - SIZE),
    bottomEdge: bottomEdge / (Math.floor(SIZE * 0.38) * (SIZE - 1)),
    diff: diffCount ? diff / diffCount : 0,
    rgb: [sumR / pixels, sumG / pixels, sumB / pixels],
  };
}

function shotsOf(stats: FrameStat[], duration: number): { shots: StyleShot[]; cutCount: number } {
  const diffs = stats.slice(1).map((s) => s.diff);
  const sorted = [...diffs].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0.1;
  const threshold = Math.max(0.14, median * 1.9);

  const marks: { start: number; transition: TransitionKind }[] = [{ start: 0, transition: "cut" }];
  for (let i = 1; i < stats.length; i += 1) {
    const current = stats[i];
    if (current.diff <= threshold || current.time - marks[marks.length - 1].start < 0.4) continue;
    const low = Math.min(stats[i - 1].lum, current.lum);
    const high = Math.max(stats[i - 1].lum, current.lum);
    let transition: TransitionKind = "cut";
    if (low < high * 0.45) transition = "fade";
    else if ((stats[i - 1]?.diff ?? 0) > threshold * 0.5 || (stats[i + 1]?.diff ?? 0) > threshold * 0.5) {
      transition = "dissolve";
    }
    marks.push({ start: current.time, transition });
  }

  const shots: StyleShot[] = marks.map((mark, index) => {
    const end = index + 1 < marks.length ? marks[index + 1].start : duration;
    const within = stats.filter((s) => s.time >= mark.start && s.time < end);
    const motion = within.length ? within.reduce((sum, s) => sum + s.diff, 0) / within.length : 0;
    return { start: mark.start, end: Math.max(mark.start + 0.1, end), transition: mark.transition, motion: clamp(motion * 4, 0, 1) };
  });
  return { shots, cutCount: Math.max(0, marks.length - 1) };
}

function guessFilter(avg: { sat: number; contrast: number; lum: number; r: number; g: number; b: number }): FilterPreset {
  if (avg.sat < 0.13) return "mono";
  if (avg.contrast < 0.14 && avg.lum > 0.6) return "fade";
  if (avg.contrast < 0.17) return "soft";
  if (avg.sat > 0.44 && avg.contrast > 0.23) return "punch";
  if (avg.b > avg.r * 1.08) return "cool";
  if (avg.r > avg.b * 1.1) return "warm";
  return "film";
}

/**
 * Decode a YouTube video's editing grammar from its public storyboard frames.
 * Returns the same StyleProfile the local analyzer emits.
 */
export async function analyzeYouTube(id: string, meta: { title?: string; author?: string } = {}): Promise<StyleProfile> {
  const levels = await storyboardSpec(id);
  const spec = levels[0];
  const duration = MAX_SECONDS; // storyboard interval is fixed; short clips fill only part of it
  const sheets = Math.ceil(duration / (spec.interval * spec.cols * spec.rows));

  const stats = await frameStats(spec, sheets, duration);
  if (stats.length < 4) throw new Error("Not enough storyboard frames to decode this video.");

  const { shots, cutCount } = shotsOf(stats, duration);
  const avg = stats.reduce(
    (acc, s) => ({
      sat: acc.sat + s.sat / stats.length,
      contrast: acc.contrast + s.contrast / stats.length,
      lum: acc.lum + s.lum / stats.length,
      r: acc.r + s.rgb[0] / stats.length,
      g: acc.g + s.rgb[1] / stats.length,
      b: acc.b + s.rgb[2] / stats.length,
    }),
    { sat: 0, contrast: 0, lum: 0, r: 0, g: 0, b: 0 },
  );

  // A short usually fills only the first 30s; trim shot ends to the last sampled frame.
  const last = stats[stats.length - 1].time;
  const trimmed = shots.map((shot, i) => ({
    ...shot,
    end: i === shots.length - 1 ? last : shot.end,
  }));
  const avgShot = last / Math.max(1, trimmed.length);
  const pace: StyleProfile["pace"] = avgShot < 0.9 ? "fast" : avgShot < 2 ? "medium" : "slow";
  const captionRatio =
    stats.filter((s) => s.bottomEdge > s.edge * 1.15 && s.bottomEdge > 0.035).length / stats.length;
  const motion = stats.slice(1).reduce((sum, s) => sum + s.diff, 0) / Math.max(1, stats.length - 1);

  const palette: string[] = [];
  const hex = (n: number) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, "0");
  palette.push(`#${hex(avg.r)}${hex(avg.g)}${hex(avg.b)}`);
  if (avg.b > avg.r) palette.push("#1c2530");
  else palette.push("#e8e0d2");

  return {
    label: meta.title?.slice(0, 80) || "YouTube short",
    source: "youtube-storyboard",
    title: meta.title || "YouTube short",
    author: meta.author || "",
    duration: last,
    width: spec.width * spec.cols,
    height: spec.height * spec.rows,
    aspect: (spec.width * spec.cols) / (spec.height * spec.rows) > 1.2 ? "16:9" : "9:16",
    shots: trimmed,
    avgShot,
    pace,
    filter: guessFilter(avg),
    captions: captionRatio > 0.5,
    captionPosition: "lower",
    zoomPulse: motion > 0.11,
    palette,
    contactSheet: "",
    metrics: {
      saturation: Number(avg.sat.toFixed(3)),
      contrast: Number(avg.contrast.toFixed(3)),
      brightness: Number(avg.lum.toFixed(3)),
      motion: Number(motion.toFixed(3)),
      cutCount,
      samples: stats.length,
    },
  };
}
