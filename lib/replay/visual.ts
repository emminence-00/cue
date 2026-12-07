/**
 * Turns the local frame signals into a serialisable replay recipe. Every
 * decision is a deterministic heuristic with a confidence score; nothing here
 * is a trained model and nothing is sent off-device.
 */

import type { StyleProfile, VisualSignals } from "@/lib/reference/types";
import type {
  BeatMap,
  EffectSignature,
  GradeSignature,
  OverlaySignature,
  ReplayRecipe,
  ReplayShot,
} from "./types";
import { clamp } from "./types";

const mean = (values: number[]): number =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

const valuesInRange = (signals: VisualSignals, key: keyof VisualSignals, start: number, end: number): number[] => {
  const source = signals[key];
  if (!Array.isArray(source)) return [];
  return signals.times.flatMap((time, index) => {
    if (time < start || time >= end) return [];
    const value = source[index];
    return typeof value === "number" ? [value] : [];
  });
};

function temperatureOf(palette: string[]): number {
  if (!palette.length) return 0;
  let warmth = 0;
  for (const hex of palette) {
    const r = parseInt(hex.slice(1, 3), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    if (Number.isFinite(r) && Number.isFinite(b)) warmth += (r - b) / 255;
  }
  return clamp(warmth / palette.length, -1, 1);
}

export function gradeFromProfile(profile: StyleProfile, signals?: VisualSignals): GradeSignature {
  return {
    preset: profile.filter,
    saturation: clamp(profile.metrics.saturation / 0.5, 0, 1),
    contrast: clamp(profile.metrics.contrast / 0.35, 0, 1),
    brightness: clamp(signals ? mean(signals.lum) : profile.metrics.brightness, 0, 1),
    temperature: temperatureOf(profile.palette),
    palette: [...profile.palette],
  };
}

/** Detect baked-in looks from the frame signals. */
export function effectsFromSignals(signals?: VisualSignals): EffectSignature[] {
  if (!signals) return [];
  const out: EffectSignature[] = [];
  const grain = mean(signals.grain);
  const vignette = mean(signals.vignette);
  const chroma = mean(signals.chroma);
  const scanline = mean(signals.scanline);
  const edges = mean(signals.edgeGrid.flat());

  if (grain > 0.07) {
    out.push({
      type: "grain",
      intensity: Number(clamp((grain - 0.04) * 3.2, 0.1, 0.9).toFixed(3)),
      confidence: Number(clamp(grain * 5, 0.25, 0.9).toFixed(3)),
      note: "Fine high-frequency texture across the frame",
    });
  }
  if (vignette > 0.16) {
    out.push({
      type: "vignette",
      intensity: Number(clamp(vignette * 2.4, 0.1, 0.9).toFixed(3)),
      confidence: Number(clamp(vignette * 3, 0.25, 0.9).toFixed(3)),
      note: "Corners darker than the centre",
    });
  }
  if (chroma > 0.05) {
    out.push({
      type: "chromatic",
      intensity: Number(clamp(chroma * 6, 0.1, 0.8).toFixed(3)),
      confidence: Number(clamp(chroma * 7, 0.2, 0.8).toFixed(3)),
      note: "Colour separation on high-contrast edges",
    });
  }
  if (scanline > 0.06) {
    out.push({
      type: "glitch",
      intensity: Number(clamp(scanline * 5, 0.1, 0.8).toFixed(3)),
      confidence: Number(clamp(scanline * 5, 0.2, 0.75).toFixed(3)),
      note: "Row-to-row discontinuities suggest scanlines or tearing",
    });
  }
  if (edges < 0.022 && grain < 0.12) {
    out.push({
      type: "blur",
      intensity: Number(clamp((0.03 - edges) * 20, 0.1, 0.6).toFixed(3)),
      confidence: 0.3,
      note: "Low edge energy — could be soft focus or an intentionally soft source",
    });
  }
  return out;
}

/**
 * Locate persistent high-contrast regions in the coarse edge grid. These are
 * overlay *slots*: the original pixels are baked into the replay source, so the
 * recipe records where a caption or sticker lives and lets the user replace it.
 */
export function overlaysFromSignals(signals: VisualSignals | undefined, profile: StyleProfile): OverlaySignature[] {
  if (!signals?.edgeGrid.length) return [];
  const cells = signals.edgeGrid[0]?.length ?? 0;
  if (cells !== 40) return [];

  const coverage = new Float32Array(cells);
  let firstSeen = new Float32Array(cells).fill(-1);
  for (let sample = 0; sample < signals.edgeGrid.length; sample += 1) {
    const grid = signals.edgeGrid[sample];
    if (!grid || grid.length !== cells) continue;
    const sorted = [...grid].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    for (let cell = 0; cell < cells; cell += 1) {
      if (grid[cell] > median * 1.6 + 0.008) {
        coverage[cell] += 1;
        if (firstSeen[cell] < 0) firstSeen[cell] = signals.times[sample] ?? 0;
      }
    }
  }
  const samples = Math.max(1, signals.edgeGrid.length);
  for (let cell = 0; cell < cells; cell += 1) coverage[cell] /= samples;

  const words = profile.title
    .split(/\s+/)
    .map((word) => word.replace(/[^a-zA-Z0-9'’!?.,-]/g, ""))
    .filter((word) => word.length > 1);

  const boxes: OverlaySignature[] = [];
  for (const caption of [true, false]) {
    const mask = Array.from(coverage, (value, cell) => {
      const row = Math.floor(cell / 8);
      const threshold = caption ? 0.35 : 0.55;
      return value >= threshold && (caption ? row >= 3 : row < 3);
    });
    const visited = new Set<number>();
    for (let cell = 0; cell < cells; cell += 1) {
      if (!mask[cell] || visited.has(cell)) continue;
      const queue = [cell];
      visited.add(cell);
      const cluster: number[] = [];
      while (queue.length) {
        const current = queue.pop() as number;
        cluster.push(current);
        const col = current % 8;
        const row = Math.floor(current / 8);
        const neighbours = [
          col > 0 ? current - 1 : -1,
          col < 7 ? current + 1 : -1,
          row > 0 ? current - 8 : -1,
          row < 4 ? current + 8 : -1,
        ];
        for (const neighbour of neighbours) {
          if (neighbour >= 0 && mask[neighbour] && !visited.has(neighbour)) {
            visited.add(neighbour);
            queue.push(neighbour);
          }
        }
      }
      const cols = cluster.map((index) => index % 8);
      const rows = cluster.map((index) => Math.floor(index / 8));
      const minCol = Math.min(...cols);
      const minRow = Math.min(...rows);
      const width = Math.max(...cols) - minCol + 1;
      const height = Math.max(...rows) - minRow + 1;
      const strength = mean(cluster.map((index) => coverage[index]));
      const index = boxes.length;
      boxes.push({
        kind: caption ? "caption" : width <= 2 && height <= 2 ? "sticker" : "watermark",
        x: Number((minCol / 8).toFixed(3)),
        y: Number((minRow / 5).toFixed(3)),
        width: Number((width / 8).toFixed(3)),
        height: Number((height / 5).toFixed(3)),
        firstSeen: Number(Math.max(0, Math.min(...cluster.map((index) => firstSeen[index]))).toFixed(3)),
        coverage: Number(strength.toFixed(3)),
        confidence: Number(clamp(strength * 0.8 + 0.1, 0, 0.85).toFixed(3)),
        suggestion: caption
          ? words[index % Math.max(1, words.length)] ?? "Your caption"
          : width <= 2 && height <= 2
            ? "Sticker"
            : "Logo",
      });
    }
  }

  return boxes
    .sort((a, b) => b.coverage - a.coverage)
    .slice(0, 3)
    .sort((a, b) => a.firstSeen - b.firstSeen);
}

function shotsFromProfile(
  profile: StyleProfile,
  signals: VisualSignals | undefined,
  beats: BeatMap,
  grade: GradeSignature,
  effects: EffectSignature[],
): ReplayShot[] {
  return profile.shots.map((shot, index) => {
    const localLum = signals ? valuesInRange(signals, "lum", shot.start, shot.end) : [];
    const localGrain = signals ? valuesInRange(signals, "grain", shot.start, shot.end) : [];
    const nearest = beats.times.reduce<{ index: number; distance: number } | null>((best, time, beatIndex) => {
      const distance = Math.abs(time - shot.start);
      return !best || distance < best.distance ? { index: beatIndex, distance } : best;
    }, null);
    return {
      start: Number(shot.start.toFixed(3)),
      end: Number(shot.end.toFixed(3)),
      transition: shot.transition,
      transitionDuration: shot.transition === "fade" ? 0.3 : shot.transition === "dissolve" ? 0.18 : 0,
      motion: shot.motion,
      zoomPulse: profile.zoomPulse && shot.motion > 0.45,
      grade: { ...grade, brightness: Number(clamp(localLum.length ? mean(localLum) : grade.brightness, 0, 1).toFixed(3)) },
      effects: effects.map((effect) => ({
        ...effect,
        intensity: Number(
          clamp(effect.type === "grain" && localGrain.length ? mean(localGrain) * 3.2 : effect.intensity, 0, 1).toFixed(3),
        ),
      })),
      anchoredBeat: nearest && nearest.distance <= 0.35 ? nearest.index : null,
    };
  });
}

/** Assemble the final recipe from a decoded profile and its beat grid. */
export function recipeFromProfile(
  profile: StyleProfile,
  beats: BeatMap,
  sourceName: string,
): ReplayRecipe {
  const signals = profile.visualSignals;
  const grade = gradeFromProfile(profile, signals);
  const effects = effectsFromSignals(signals);
  const overlays = overlaysFromSignals(signals, profile);
  const shots = shotsFromProfile(profile, signals, beats, grade, effects);
  const letterbox = signals ? mean(signals.letterbox) : 0;

  const confidenceParts = [beats.source === "none" ? 0.35 : beats.confidence];
  if (shots.length > 1) confidenceParts.push(0.8);
  if (effects.length) confidenceParts.push(mean(effects.map((effect) => effect.confidence)));
  if (overlays.length) confidenceParts.push(mean(overlays.map((overlay) => overlay.confidence)));

  return {
    version: 1,
    label: profile.title || sourceName || "Reference video",
    source: {
      name: sourceName || profile.title,
      duration: Number(profile.duration.toFixed(3)),
      width: profile.width,
      height: profile.height,
      aspect: profile.aspect,
    },
    shots,
    beats,
    overlays,
    global: {
      grade,
      effects,
      letterbox: Number(letterbox.toFixed(3)),
    },
    confidence: Number(clamp(mean(confidenceParts), 0.1, 0.95).toFixed(3)),
    notes: [
      "Replay uses the reference file itself, so its baked-in grade and effects stay pixel-identical and are not applied twice.",
      "Every decoded transition and effect is recorded as an editable object, inactive until you enable it in Properties.",
      "Effect strengths are estimates from rendered pixels, not the original authoring values; each is marked with a confidence score.",
      overlays.length
        ? `${overlays.length} persistent overlay region${overlays.length === 1 ? "" : "s"} detected. Original text/art is baked in; slots are editable placeholders.`
        : "No persistent overlay region was confidently detected.",
      beats.source === "audio"
        ? `Beat grid read from the reference audio (${beats.bpm} BPM).`
        : beats.source === "visual"
          ? "Audio could not be decoded; beat grid inferred from cut timing only."
          : "No usable beat grid found; visual rhythm is still available as shot boundaries.",
    ],
  };
}
