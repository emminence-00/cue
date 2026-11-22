import { drawCover, type QAspect } from "@/lib/quick";
import type { FilterPreset } from "@/lib/editor/presets";
import type { ReferenceMeta, StyleProfile, StyleShot, TransitionKind } from "./types";

const SIZE = 64;
const SHEET_COLS = 4;
const SHEET_ROWS = 3;
const MAX_SECONDS = 45;
const MAX_SAMPLES = 72;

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

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);

function waitForMetadata(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve, reject) => {
    if (video.readyState >= 1) return resolve();
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("The reference video took too long to load."));
    }, 20000);
    const done = () => {
      cleanup();
      resolve();
    };
    const fail = () => {
      cleanup();
      reject(new Error("This video could not be decoded. Upload the file directly instead."));
    };
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener("loadedmetadata", done);
      video.removeEventListener("error", fail);
    };
    video.addEventListener("loadedmetadata", done, { once: true });
    video.addEventListener("error", fail, { once: true });
  });
}

function seek(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (Math.abs(video.currentTime - time) < 0.012) return resolve();
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Seeking through the reference video timed out."));
    }, 3000);
    const done = () => {
      cleanup();
      resolve();
    };
    const fail = () => {
      cleanup();
      reject(new Error("A frame could not be decoded."));
    };
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener("seeked", done);
      video.removeEventListener("error", fail);
    };
    video.addEventListener("seeked", done, { once: true });
    video.addEventListener("error", fail, { once: true });
    try {
      video.currentTime = time;
    } catch {
      cleanup();
      reject(new Error("A frame could not be decoded."));
    }
  });
}

function frameStat(data: Uint8ClampedArray, previous: Uint8ClampedArray | null, time: number): FrameStat {
  const pixels = SIZE * SIZE;
  let sumL = 0;
  let sumL2 = 0;
  let sumS = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let edge = 0;
  let bottomEdge = 0;
  let diff = 0;
  let diffCount = 0;

  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const i = (y * SIZE + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
      sumL += lum;
      sumL2 += lum * lum;
      sumS += sat;
      sumR += r;
      sumG += g;
      sumB += b;

      if (x < SIZE - 1) {
        const j = i + 4;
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

function paletteOf(buckets: Map<number, { count: number; r: number; g: number; b: number }>): string[] {
  return [...buckets.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 4)
    .map(([, value]) => {
      const hex = (channel: number) =>
        Math.round(clamp(channel / value.count, 0, 255)).toString(16).padStart(2, "0");
      return `#${hex(value.r)}${hex(value.g)}${hex(value.b)}`;
    });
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

function aspectOf(width: number, height: number): QAspect {
  if (!width || !height) return "9:16";
  const ratio = width / height;
  if (ratio > 1.2) return "16:9";
  if (ratio < 0.85) return "9:16";
  return "1:1";
}

function shotsOf(stats: FrameStat[], duration: number): { shots: StyleShot[]; cutCount: number; threshold: number } {
  const diffs = stats.slice(1).map((s) => s.diff);
  const sorted = [...diffs].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0.1;
  const threshold = Math.max(0.16, median * 2.3);

  const marks: { start: number; transition: TransitionKind }[] = [{ start: 0, transition: "cut" }];

  for (let i = 1; i < stats.length; i += 1) {
    const prev = stats[i - 1];
    const current = stats[i];
    const gap = current.time - prev.time;
    if (current.diff <= threshold || current.time - marks[marks.length - 1].start < 0.3 || gap <= 0) continue;

    const low = Math.min(prev.lum, current.lum);
    const high = Math.max(prev.lum, current.lum);
    let transition: TransitionKind = "cut";
    if (low < high * 0.45) transition = "fade";
    else if ((stats[i - 1]?.diff ?? 0) > threshold * 0.55 || (stats[i + 1]?.diff ?? 0) > threshold * 0.55) {
      transition = "dissolve";
    }

    marks.push({ start: current.time, transition });
  }

  const shots: StyleShot[] = marks.map((mark, index) => {
    const end = index + 1 < marks.length ? marks[index + 1].start : duration;
    const within = stats.filter((s) => s.time >= mark.start && s.time < end);
    const motion = within.length
      ? within.reduce((sum, s) => sum + s.diff, 0) / within.length
      : 0;
    return {
      start: mark.start,
      end: Math.max(mark.start + 0.1, end),
      transition: mark.transition,
      motion: clamp(motion * 4, 0, 1),
    };
  });

  return { shots, cutCount: Math.max(0, marks.length - 1), threshold };
}

/** Decode pacing, transitions, grade and caption habits by sampling the reference locally. */
export async function analyzeReferenceVideo(input: {
  src: string;
  meta?: Partial<ReferenceMeta>;
  onProgress?: (percent: number, label: string) => void;
}): Promise<StyleProfile> {
  const { src, meta, onProgress } = input;

  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.crossOrigin = "anonymous";
  video.src = src;

  try {
    onProgress?.(4, "Loading reference video");
    await waitForMetadata(video);

    const duration = Number.isFinite(video.duration) ? clamp(video.duration, 0.2, MAX_SECONDS) : 0;
    if (duration <= 0) throw new Error("This video has no readable duration.");

    const sampleCount = clamp(Math.round(duration * 4), 20, MAX_SAMPLES);
    const step = duration / sampleCount;
    const canvas = document.createElement("canvas");
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas is unavailable in this browser.");

    const sheet = document.createElement("canvas");
    sheet.width = SHEET_COLS * 192;
    sheet.height = SHEET_ROWS * 108;
    const sheetCtx = sheet.getContext("2d");
    const tile = document.createElement("canvas");
    tile.width = 192;
    tile.height = 108;
    const tileCtx = tile.getContext("2d");

    const stats: FrameStat[] = [];
    const snapshots: { time: number; image: HTMLCanvasElement }[] = [];
    const buckets = new Map<number, { count: number; r: number; g: number; b: number }>();
    let previous: Uint8ClampedArray | null = null;

    for (let i = 0; i < sampleCount; i += 1) {
      const time = Math.min(duration - 0.02, step * (i + 0.5));
      await seek(video, time);
      ctx.clearRect(0, 0, SIZE, SIZE);
      drawCover(ctx, video, video.videoWidth, video.videoHeight, SIZE, SIZE);
      const pixels = ctx.getImageData(0, 0, SIZE, SIZE).data;
      stats.push(frameStat(pixels, previous, time));
      previous = new Uint8ClampedArray(pixels);

      for (let p = 0; p < pixels.length; p += 4 * 37) {
        const key = (pixels[p] >> 5) * 64 + (pixels[p + 1] >> 5) * 8 + (pixels[p + 2] >> 5);
        const bucket = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
        bucket.count += 1;
        bucket.r += pixels[p];
        bucket.g += pixels[p + 1];
        bucket.b += pixels[p + 2];
        buckets.set(key, bucket);
      }

      if (tileCtx && snapshots.length < SHEET_COLS * SHEET_ROWS) {
        tileCtx.clearRect(0, 0, 192, 108);
        drawCover(tileCtx, video, video.videoWidth, video.videoHeight, 192, 108);
        const copy = document.createElement("canvas");
        copy.width = 192;
        copy.height = 108;
        copy.getContext("2d")?.drawImage(tile, 0, 0);
        snapshots.push({ time, image: copy });
      }
      onProgress?.(6 + Math.round(((i + 1) / sampleCount) * 80), `Sampling frame ${i + 1}/${sampleCount}`);
    }

    let contactSheet = "";
    if (sheetCtx) {
      sheetCtx.fillStyle = "#0d0f11";
      sheetCtx.fillRect(0, 0, sheet.width, sheet.height);
      snapshots.forEach((snapshot, index) => {
        const x = (index % SHEET_COLS) * 192;
        const y = Math.floor(index / SHEET_COLS) * 108;
        sheetCtx.drawImage(snapshot.image, x, y, 192, 108);
        sheetCtx.fillStyle = "rgba(0,0,0,0.65)";
        sheetCtx.fillRect(x, y + 92, 40, 16);
        sheetCtx.fillStyle = "#ffffff";
        sheetCtx.font = "10px monospace";
        sheetCtx.fillText(`${snapshot.time.toFixed(1)}s`, x + 4, y + 104);
      });
      contactSheet = sheet.toDataURL("image/jpeg", 0.7);
    }

    onProgress?.(90, "Reading cut rhythm");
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

    const avgShot = duration / Math.max(1, shots.length);
    const pace: StyleProfile["pace"] = avgShot < 0.9 ? "fast" : avgShot < 2 ? "medium" : "slow";
    const captionRatio =
      stats.filter((s) => s.bottomEdge > s.edge * 1.15 && s.bottomEdge > 0.035).length /
      Math.max(1, stats.length);
    const calmDiffs = stats.slice(1).filter((s, index) => s.diff < 0.16 * 2.3 && index > 0);
    const motion = calmDiffs.length
      ? calmDiffs.reduce((sum, s) => sum + s.diff, 0) / calmDiffs.length
      : 0;

    const profile: StyleProfile = {
      label: meta?.title?.slice(0, 80) || "Reference video",
      source: "local-analysis",
      title: meta?.title || "Reference video",
      author: meta?.author || "",
      duration,
      width: video.videoWidth,
      height: video.videoHeight,
      aspect: aspectOf(video.videoWidth, video.videoHeight),
      shots,
      avgShot,
      pace,
      filter: guessFilter(avg),
      captions: captionRatio > 0.5,
      captionPosition: "lower",
      zoomPulse: motion > 0.11,
      palette: paletteOf(buckets),
      contactSheet,
      metrics: {
        saturation: Number(avg.sat.toFixed(3)),
        contrast: Number(avg.contrast.toFixed(3)),
        brightness: Number(avg.lum.toFixed(3)),
        motion: Number(motion.toFixed(3)),
        cutCount,
        samples: sampleCount,
      },
    };

    onProgress?.(100, "Style decoded");
    return profile;
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
  }
}
