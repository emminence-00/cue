/**
 * Auto reframe and stabilisation.
 *
 * Both tools work on a tiny luma grid sampled from the current source frame.
 * Reframe follows the area with the most local contrast (a stand-in for the
 * subject) and crops to the project's aspect ratio. Stabilisation block-matches
 * consecutive frames and counter-shakes the crop. No model, gyro data or
 * network call is involved, so the exact same maths runs in preview and export.
 */

export interface ReframeSettings {
  enabled: boolean;
  /** Padding kept around the subject, 0..0.4. */
  margin: number;
  /** How much of the required crop to apply, 0..1. */
  strength: number;
  /** Smoothing of the tracked centre, 0..1 (higher is steadier). */
  smooth: number;
}

export interface StabilizeSettings {
  enabled: boolean;
  /** How much of the detected shake to cancel, 0..1. */
  strength: number;
  /** Extra crop used to hide the moving edge, 0..0.35. */
  zoom: number;
  /** Smoothing of the correction, 0..1 (higher is steadier). */
  smooth: number;
}

export const DEFAULT_REFRAME: ReframeSettings = {
  enabled: false,
  margin: 0.12,
  strength: 0.85,
  smooth: 0.6,
};

export const DEFAULT_STABILIZE: StabilizeSettings = {
  enabled: false,
  strength: 0.75,
  zoom: 0.12,
  smooth: 0.7,
};

export function normaliseReframe(value: ReframeSettings | undefined): ReframeSettings {
  return { ...DEFAULT_REFRAME, ...(value ?? {}) };
}

export function normaliseStabilize(value: StabilizeSettings | undefined): StabilizeSettings {
  return { ...DEFAULT_STABILIZE, ...(value ?? {}) };
}

export function isReframeActive(value: ReframeSettings | undefined): boolean {
  return Boolean(value?.enabled);
}

export function isStabilizeActive(value: StabilizeSettings | undefined): boolean {
  return Boolean(value?.enabled);
}

export const GRID_W = 48;
export const GRID_H = 27;

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const clamp01 = (n: number) => clamp(n, 0, 1);

let sampleCanvas: HTMLCanvasElement | null = null;

/** Downscale a frame to a luma grid. Shared scratch canvas keeps allocation flat. */
export function analyseFrame(source: CanvasImageSource, sw: number, sh: number): Uint8Array | null {
  if (!sw || !sh) return null;
  if (typeof document === "undefined") return null;
  if (!sampleCanvas) sampleCanvas = document.createElement("canvas");
  sampleCanvas.width = GRID_W;
  sampleCanvas.height = GRID_H;
  const ctx = sampleCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.clearRect(0, 0, GRID_W, GRID_H);
  ctx.drawImage(source, 0, 0, sw, sh, 0, 0, GRID_W, GRID_H);
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, GRID_W, GRID_H).data;
  } catch {
    return null;
  }
  const luma = new Uint8Array(GRID_W * GRID_H);
  for (let i = 0; i < luma.length; i++) {
    const p = i * 4;
    luma[i] = Math.round(data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114);
  }
  return luma;
}

/** Centre of local contrast, used as a lightweight subject estimate. */
export function subjectCenter(luma: Uint8Array): { x: number; y: number } {
  let total = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 1; y < GRID_H - 1; y++) {
    for (let x = 1; x < GRID_W - 1; x++) {
      const i = y * GRID_W + x;
      const edge =
        Math.abs(luma[i] - luma[i + 1]) +
        Math.abs(luma[i] - luma[i + GRID_W]);
      if (edge < 8) continue;
      const weight = edge * edge;
      sx += x * weight;
      sy += y * weight;
      total += weight;
    }
  }
  if (total < 1) return { x: 0.5, y: 0.5 };
  return {
    x: clamp(sx / total / (GRID_W - 1), 0.08, 0.92),
    y: clamp(sy / total / (GRID_H - 1), 0.08, 0.92),
  };
}

/** Best integer block-match shift between two luma grids, normalised to 0..1. */
export function motionShift(
  previous: Uint8Array,
  current: Uint8Array,
): { x: number; y: number } {
  const radius = 2;
  let best = Number.POSITIVE_INFINITY;
  let bestX = 0;
  let bestY = 0;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      let error = 0;
      let samples = 0;
      for (let y = 2; y < GRID_H - 2; y += 2) {
        const cy = y + dy;
        if (cy < 0 || cy >= GRID_H) continue;
        for (let x = 2; x < GRID_W - 2; x += 2) {
          const cx = x + dx;
          if (cx < 0 || cx >= GRID_W) continue;
          error += Math.abs(current[y * GRID_W + x] - previous[cy * GRID_W + cx]);
          samples++;
        }
      }
      if (!samples) continue;
      error /= samples;
      if (error < best) {
        best = error;
        bestX = dx;
        bestY = dy;
      }
    }
  }
  return { x: bestX / GRID_W, y: bestY / GRID_H };
}

/** Crop zoom required to fill `targetRatio` from `sourceRatio`. */
export function fitZoom(sourceRatio: number, targetRatio: number): number {
  if (!Number.isFinite(sourceRatio) || !Number.isFinite(targetRatio) || sourceRatio <= 0 || targetRatio <= 0) {
    return 1;
  }
  return sourceRatio > targetRatio ? sourceRatio / targetRatio : targetRatio / sourceRatio;
}

export interface FrameFocus {
  /** Crop centre in normalised source coordinates. */
  x: number;
  /** Crop centre in normalised source coordinates. */
  y: number;
  /** Crop multiplier (1 means no extra crop). */
  zoom: number;
}

interface FocusState {
  luma?: Uint8Array;
  time?: number;
  subjectX: number;
  subjectY: number;
  shakeX: number;
  shakeY: number;
}

const focusStates = new Map<string, FocusState>();

/** Forget tracking history — used when a clip's media or edit settings are replaced. */
export function resetFrameTracking(key?: string): void {
  if (key) focusStates.delete(key);
  else focusStates.clear();
}

export interface FrameFocusInput {
  /** Stable id for this clip/segment on the timeline. */
  key: string;
  source: CanvasImageSource;
  sw: number;
  sh: number;
  isVideo: boolean;
  time: number;
  targetRatio: number;
  reframe?: ReframeSettings;
  stabilize?: StabilizeSettings;
}

/**
 * Resolve the crop centre/zoom for one frame. State is per key so a seek or a
 * second clip never inherits another clip's shake correction.
 */
export function resolveFrameFocus(input: FrameFocusInput): FrameFocus | null {
  const reframe = normaliseReframe(input.reframe);
  const stabilize = normaliseStabilize(input.stabilize);
  const useReframe = isReframeActive(reframe);
  const useStabilize = isStabilizeActive(stabilize) && input.isVideo;
  if (!useReframe && !useStabilize) {
    focusStates.delete(input.key);
    return null;
  }

  const luma = analyseFrame(input.source, input.sw, input.sh);
  if (!luma) return null;
  let state = focusStates.get(input.key);
  if (!state) {
    state = { subjectX: 0.5, subjectY: 0.5, shakeX: 0, shakeY: 0 };
    focusStates.set(input.key, state);
  }

  let desiredX = state.subjectX;
  let desiredY = state.subjectY;
  let zoom = 1;

  if (useReframe) {
    const subject = subjectCenter(luma);
    desiredX = subject.x;
    desiredY = subject.y;
    const sourceRatio = input.sw / Math.max(1, input.sh);
    const needed = fitZoom(sourceRatio, input.targetRatio);
    zoom = 1 + (needed - 1) * clamp01(reframe.strength) * (1 - clamp(reframe.margin, 0, 0.4));
  }

  const firstFrame = state.time === undefined || Math.abs(input.time - state.time) > 0.5 || !state.luma;
  if (firstFrame) {
    state.subjectX = desiredX;
    state.subjectY = desiredY;
    state.shakeX = 0;
    state.shakeY = 0;
  } else {
    const reframeAlpha = 1 - clamp01(reframe.smooth) * 0.85;
    state.subjectX += (desiredX - state.subjectX) * reframeAlpha;
    state.subjectY += (desiredY - state.subjectY) * reframeAlpha;
    if (useStabilize && state.luma) {
      const shift = motionShift(state.luma, luma);
      const strength = clamp01(stabilize.strength);
      const alpha = 1 - clamp01(stabilize.smooth) * 0.85;
      state.shakeX += (-shift.x * strength - state.shakeX) * alpha;
      state.shakeY += (-shift.y * strength - state.shakeY) * alpha;
      zoom *= 1 + clamp(stabilize.zoom, 0, 0.35) * strength;
    }
  }

  state.luma = luma;
  state.time = input.time;

  const safeZoom = Math.max(1, zoom);
  const halfW = 0.5 / safeZoom;
  const halfH = 0.5 / safeZoom;
  return {
    x: clamp(state.subjectX + state.shakeX, halfW, 1 - halfW),
    y: clamp(state.subjectY + state.shakeY, halfH, 1 - halfH),
    zoom: safeZoom,
  };
}
