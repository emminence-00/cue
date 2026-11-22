/**
 * Renderer-backed versions of the "named" video effects. Simple colour effects
 * stay as CSS filters; the ones that change pixels or geometry are resolved and
 * applied here so preview and export use exactly the same code.
 */

import { evaluateKeyframes, type ClipEffect, type EffectType, type Keyframe } from "./effects";

export interface ResolvedEffect {
  type: EffectType;
  intensity: number;
}

const CANVAS_EFFECTS: EffectType[] = ["glitch", "outline", "lensFlare", "motionBlur", "cameraShake"];

/** Effects that need a pixel pass (or a geometric offset) instead of a CSS filter. */
export function resolveEffects(
  effects: ClipEffect[] | undefined,
  time: number,
  keyframes: Keyframe[] = [],
  targetId?: string,
): ResolvedEffect[] {
  if (!effects?.length) return [];
  return effects
    .filter((effect) => effect.enabled && CANVAS_EFFECTS.includes(effect.type))
    .map((effect) => ({
      type: effect.type,
      intensity: Math.max(0, Math.min(1,
        evaluateKeyframes(keyframes, targetId ?? "", "effect.intensity", time, effect.intensity),
      )),
    }));
}

export function hasCanvasEffects(effects: ResolvedEffect[]): boolean {
  return effects.length > 0;
}

/** Small deterministic PRNG so glitch frames are stable when scrubbing. */
function seeded(seed: number): () => number {
  let state = (Math.floor(seed) >>> 0) || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Camera shake is a transform, applied before the source is drawn. */
export function effectOffset(
  effects: ResolvedEffect[],
  time: number,
  w: number,
  h: number,
): [number, number] {
  const shake = effects.find((effect) => effect.type === "cameraShake");
  if (!shake || shake.intensity <= 0) return [0, 0];
  const ax = shake.intensity * w * 0.016;
  const ay = shake.intensity * h * 0.013;
  return [
    Math.sin(time * 37.1) * ax + Math.sin(time * 13.7) * ax * 0.45,
    Math.cos(time * 29.3) * ay + Math.sin(time * 17.9) * ay * 0.35,
  ];
}

const scratch = new Map<string, HTMLCanvasElement>();
function canvasFor(key: string, w: number, h: number): HTMLCanvasElement {
  let canvas = scratch.get(key);
  if (!canvas) {
    canvas = document.createElement("canvas");
    scratch.set(key, canvas);
  }
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return canvas;
}

function glitch(ctx: CanvasRenderingContext2D, w: number, h: number, intensity: number, time: number): void {
  let image: ImageData;
  try {
    image = ctx.getImageData(0, 0, w, h);
  } catch {
    return;
  }
  const data = image.data;
  const random = seeded(Math.floor(time * 24) + 17);
  const bands = 2 + Math.floor(intensity * 7);
  const maxShift = Math.max(1, Math.round(intensity * w * 0.055));
  const rowBytes = w * 4;
  for (let band = 0; band < bands; band++) {
    const y0 = Math.floor(random() * h);
    const bandHeight = Math.max(2, Math.round((0.008 + random() * 0.045) * h));
    const start = Math.max(0, y0);
    const end = Math.min(h, y0 + bandHeight);
    if (end <= start) continue;
    // Copy the band first — shifting pixels in place would corrupt the source.
    const source = new Uint8ClampedArray(data.subarray(start * rowBytes, end * rowBytes));
    const shift = Math.round((random() * 2 - 1) * maxShift);
    const separation = Math.round(intensity * 7 * random());
    for (let y = start; y < end; y++) {
      const row = (y - start) * rowBytes;
      const dest = y * rowBytes;
      for (let x = 0; x < w; x++) {
        const sx = ((x - shift) % w + w) % w;
        const src = row + sx * 4;
        const out = dest + x * 4;
        data[out] = source[src];
        data[out + 1] = source[src + 1];
        data[out + 2] = source[src + 2];
        data[out + 3] = source[src + 3];
        if (separation) {
          const red = row + (((x - separation) % w + w) % w) * 4;
          const blue = row + ((x + separation) % w) * 4;
          data[out] = source[red];
          data[out + 2] = source[blue + 2];
        }
      }
    }
  }
  ctx.putImageData(image, 0, 0);
}

/** Edge-based subject outline; a local heuristic, not a trained segmentation model. */
function outline(ctx: CanvasRenderingContext2D, w: number, h: number, intensity: number): void {
  if (w < 3 || h < 3) return;
  let image: ImageData;
  try {
    image = ctx.getImageData(0, 0, w, h);
  } catch {
    return;
  }
  const data = image.data;
  const gray = new Float32Array(w * h);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    gray[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  const threshold = 26 + (1 - intensity) * 70;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx =
        -gray[i - w - 1] + gray[i - w + 1] -
        2 * gray[i - 1] + 2 * gray[i + 1] -
        gray[i + w - 1] + gray[i + w + 1];
      const gy =
        -gray[i - w - 1] - 2 * gray[i - w] - gray[i - w + 1] +
        gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1];
      const magnitude = Math.hypot(gx, gy);
      if (magnitude < threshold) continue;
      const alpha = Math.min(0.92, ((magnitude - threshold) / 180) * intensity * 1.6);
      const p = i * 4;
      data[p] = data[p] * (1 - alpha) + 216 * alpha;
      data[p + 1] = data[p + 1] * (1 - alpha) + 255 * alpha;
      data[p + 2] = data[p + 2] * (1 - alpha) + 74 * alpha;
    }
  }
  ctx.putImageData(image, 0, 0);
}

function lensFlare(ctx: CanvasRenderingContext2D, w: number, h: number, intensity: number, time: number): void {
  const x = w * (0.7 + Math.sin(time * 0.4) * 0.03);
  const y = h * (0.28 + Math.cos(time * 0.33) * 0.03);
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  ctx.globalAlpha = Math.min(0.85, intensity * 0.8);
  const glow = ctx.createRadialGradient(x, y, 0, x, y, Math.max(w, h) * 0.55);
  glow.addColorStop(0, "rgba(255,246,215,0.95)");
  glow.addColorStop(0.12, "rgba(255,196,112,0.42)");
  glow.addColorStop(0.42, "rgba(255,120,80,0.12)");
  glow.addColorStop(1, "rgba(255,120,80,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  const streak = ctx.createLinearGradient(x - w * 0.55, y, x + w * 0.55, y);
  streak.addColorStop(0, "rgba(255,210,150,0)");
  streak.addColorStop(0.5, `rgba(255,232,190,${(0.5 * intensity).toFixed(3)})`);
  streak.addColorStop(1, "rgba(255,210,150,0)");
  ctx.fillStyle = streak;
  ctx.fillRect(0, y - Math.max(1, h * 0.003), w, Math.max(2, h * 0.006));
  ctx.restore();
}

function motionBlur(ctx: CanvasRenderingContext2D, w: number, h: number, intensity: number): void {
  const snapshot = canvasFor("motion-blur-snapshot", w, h);
  const sctx = snapshot.getContext("2d");
  if (!sctx) return;
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.clearRect(0, 0, w, h);
  sctx.drawImage(ctx.canvas, 0, 0);
  ctx.save();
  ctx.globalAlpha = Math.min(0.45, intensity * 0.3);
  const dx = w * 0.018 * intensity;
  const dy = h * 0.006 * intensity;
  for (let i = 1; i <= 6; i++) ctx.drawImage(snapshot, -dx * i, -dy * i);
  ctx.restore();
}

/** Apply all resolved canvas effects to a canvas that already holds the image. */
export function applyCanvasEffects(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  effects: ResolvedEffect[],
  time: number,
): void {
  for (const effect of effects) {
    if (effect.intensity <= 0) continue;
    switch (effect.type) {
      case "glitch":
        glitch(ctx, w, h, effect.intensity, time);
        break;
      case "outline":
        outline(ctx, w, h, effect.intensity);
        break;
      case "lensFlare":
        lensFlare(ctx, w, h, effect.intensity, time);
        break;
      case "motionBlur":
        motionBlur(ctx, w, h, effect.intensity);
        break;
      default:
        break;
    }
  }
}
