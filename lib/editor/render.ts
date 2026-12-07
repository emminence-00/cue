import type { TimelineItem } from "@/lib/quick";
import type { AudioLayer, EditorElement, Keyframe, Track, Transition } from "./types";
import { filterCss } from "./presets";
import { effectsFilter, evaluateKeyframes } from "./effects";
import { elementCounterText } from "./counter";
import { resolveSourceTime } from "./interactions";
import { applyCutout, isCutoutActive, normaliseCutout, type CutoutSettings } from "./cutout";
import { applyColorGrade, isGradeActive, type ColorGrade } from "./color";
import { resolveFrameFocus, type FrameFocus } from "./frameTools";
import {
  applyCanvasEffects,
  effectOffset,
  hasCanvasEffects,
  resolveEffects,
  type ResolvedEffect,
} from "./fxCanvas";

export type MediaLookup = (clipId: string) => HTMLMediaElement | HTMLImageElement | undefined;

export const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** Source time for a segment at a point on the timeline. */
export function sourceTime(item: TimelineItem, timelineTime: number): number {
  return resolveSourceTime(item, timelineTime);
}

/** Opacity ramp for clip fades, in source-independent timeline seconds. */
export function fadeEnvelope(
  local: number,
  duration: number,
  fadeIn = 0,
  fadeOut = 0,
): number {
  let a = 1;
  if (fadeIn > 0 && local < fadeIn) a = Math.min(a, clamp01(local / fadeIn));
  if (fadeOut > 0 && local > duration - fadeOut) {
    a = Math.min(a, clamp01((duration - local) / fadeOut));
  }
  return a;
}

/** Gain ramp for audio layers and clip volume. */
export function gainEnvelope(
  local: number,
  duration: number,
  volume: number,
  fadeIn = 0,
  fadeOut = 0,
): number {
  return Math.max(0, Math.min(1, volume)) * fadeEnvelope(local, duration, fadeIn, fadeOut);
}

/** Optional animation/compositing context supplied by the editor at draw time. */
export interface RenderOptions {
  keyframes?: Keyframe[];
  transitions?: Transition[];
  /** Timeline times of all segments, used to resolve incoming transitions. */
  segmentStarts?: Map<string, number>;
}

const CSS_BLEND: Record<string, GlobalCompositeOperation> = {
  multiply: "multiply",
  screen: "screen",
  overlay: "overlay",
  darken: "darken",
  lighten: "lighten",
  add: "lighter",
  difference: "difference",
};

/**
 * Opacity contributed by transitions touching a clip. A transition that leads
 * into the segment fades it in; one that leads out fades it out. Cuts and
 * dissolves that only affect the source are ignored here.
 */
export function transitionEnvelope(
  segmentId: string,
  timelineTime: number,
  start: number,
  duration: number,
  transitions: Transition[] = [],
): number {
  let alpha = 1;
  for (const transition of transitions) {
    if (transition.enabled === false || transition.type === "cut" || transition.duration <= 0) continue;
    if (transition.toId === segmentId) {
      const into = (timelineTime - start) / transition.duration;
      if (into >= 0 && into < 1) alpha = Math.min(alpha, clamp01(into));
    }
    if (transition.fromId === segmentId) {
      const out = (start + duration - timelineTime) / transition.duration;
      if (out >= 0 && out < 1) alpha = Math.min(alpha, clamp01(out));
    }
  }
  return alpha;
}

/** Draw a transition's shape over the outgoing clip (wipe / slide / blur). */
export function drawTransitionOverlay(
  ctx: CanvasRenderingContext2D,
  transition: Transition,
  progress: number,
  w: number,
  h: number,
): void {
  if (transition.type === "cut" || progress <= 0 || progress >= 1) return;
  ctx.save();
  if (transition.type === "wipe" || transition.type === "slide") {
    ctx.fillStyle = "rgba(0,0,0,0.85)";
    if (transition.type === "wipe") {
      ctx.fillRect(0, 0, w * (1 - progress), h);
    } else {
      ctx.fillRect(w * progress, 0, w * (1 - progress), h);
    }
  } else if (transition.type === "whip") {
    const band = Math.max(24, w * 0.22);
    const centre = -band + progress * (w + band * 2);
    const streak = ctx.createLinearGradient(centre - band, 0, centre + band, 0);
    streak.addColorStop(0, "rgba(255,255,255,0)");
    streak.addColorStop(0.5, "rgba(255,255,255,0.92)");
    streak.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = streak;
    ctx.fillRect(centre - band, 0, band * 2, h);
  } else if (transition.type === "lightLeak") {
    const strength = Number(transition.params.strength ?? 0.75);
    ctx.globalAlpha = Math.max(0, Math.min(1, strength)) * Math.sin(progress * Math.PI);
    ctx.globalCompositeOperation = "screen";
    const leak = ctx.createRadialGradient(w, h * 0.3, 0, w, h * 0.3, w * 0.95);
    leak.addColorStop(0, "rgba(255,236,184,0.95)");
    leak.addColorStop(0.28, "rgba(255,142,75,0.48)");
    leak.addColorStop(0.72, "rgba(206,58,86,0.16)");
    leak.addColorStop(1, "rgba(206,58,86,0)");
    ctx.fillStyle = leak;
    ctx.fillRect(0, 0, w, h);
  } else if (transition.type === "blur") {
    ctx.restore();
    return;
  }
  ctx.restore();
}

function drawCroppedCover(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  crop = 1,
  focus?: FrameFocus | null,
): void {
  if (!sw || !sh) return;
  const base = Math.max(0.1, Math.min(1, crop));
  const zoom = Math.max(1, focus?.zoom ?? 1);
  const cw = Math.max(1, (sw * base) / zoom);
  const ch = Math.max(1, (sh * base) / zoom);
  const rawX = focus ? focus.x * sw - cw / 2 : (sw - cw) / 2;
  const rawY = focus ? focus.y * sh - ch / 2 : (sh - ch) / 2;
  const sx = Math.max(0, Math.min(sw - cw, rawX));
  const sy = Math.max(0, Math.min(sh - ch, rawY));
  const scale = Math.max(dw / cw, dh / ch);
  const w = cw * scale;
  const h = ch * scale;
  ctx.drawImage(source, sx, sy, cw, ch, dx + (dw - w) / 2, dy + (dh - h) / 2, w, h);
}

const processedCanvases = new Map<string, HTMLCanvasElement>();

function processedCanvas(key: string | undefined, w: number, h: number): HTMLCanvasElement {
  const canvas = key ? processedCanvases.get(key) ?? document.createElement("canvas") : document.createElement("canvas");
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    if (key) canvas.dataset.ready = "";
  }
  if (key) {
    processedCanvases.set(key, canvas);
    // Keep the cache small; long projects with many graded stills should not grow forever.
    if (processedCanvases.size > 24) processedCanvases.delete(processedCanvases.keys().next().value as string);
  }
  return canvas;
}

interface MediaGradeOptions {
  cutout?: CutoutSettings;
  grade?: ColorGrade;
  effects?: ResolvedEffect[];
  time?: number;
  /** Auto-reframe / stabilisation crop resolved for this frame. */
  focus?: FrameFocus | null;
  /** Static media can be processed once and reused between frames. */
  cacheKey?: string;
  maxEdge?: number;
}

/** Draw source media, running cutout and colour grade on a bounded offscreen canvas. */
function drawProcessedMedia(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  crop: number,
  options: MediaGradeOptions = {},
): void {
  const cutout = normaliseCutout(options.cutout);
  const hasCutout = isCutoutActive(cutout);
  const hasGrade = isGradeActive(options.grade);
  const effects = options.effects ?? [];
  const hasFx = hasCanvasEffects(effects);
  if (!hasCutout && !hasGrade && !hasFx) {
    drawCroppedCover(ctx, source, sw, sh, dx, dy, dw, dh, crop, options.focus);
    return;
  }
  const maxEdge = options.maxEdge ?? 1280;
  const scale = Math.min(1, maxEdge / Math.max(1, dw, dh));
  const pw = Math.max(2, Math.round(dw * scale));
  const ph = Math.max(2, Math.round(dh * scale));
  // Time-varying effects must not reuse a cached frame.
  const key = options.cacheKey && !hasFx ? `${options.cacheKey}|${pw}x${ph}` : undefined;
  const canvas = processedCanvas(key, pw, ph);
  if (!key || canvas.dataset.ready !== key) {
    const pctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!pctx) return drawCroppedCover(ctx, source, sw, sh, dx, dy, dw, dh, crop);
    pctx.setTransform(1, 0, 0, 1, 0, 0);
    pctx.clearRect(0, 0, pw, ph);
    drawCroppedCover(pctx, source, sw, sh, 0, 0, pw, ph, crop, options.focus);
    if (hasCutout) applyCutout(pctx, pw, ph, cutout);
    if (hasGrade) applyColorGrade(pctx, pw, ph, options.grade);
    if (hasFx) applyCanvasEffects(pctx, pw, ph, effects, options.time ?? 0);
    if (key) canvas.dataset.ready = key;
  }
  ctx.drawImage(canvas, dx, dy, dw, dh);
}

/** Draw the main sequence clip with its real transform and filter settings. */
export function drawBaseClip(
  ctx: CanvasRenderingContext2D,
  item: TimelineItem,
  timelineTime: number,
  getMedia: MediaLookup,
  w: number,
  h: number,
  options: RenderOptions = {},
): boolean {
  const fx = item.seg.fx ?? {};
  const el = getMedia(item.clip.id);
  if (!el) return false;

  let sw = 0;
  let sh = 0;
  let ready = false;
  if (item.clip.kind === "video" && el instanceof HTMLVideoElement) {
    sw = el.videoWidth;
    sh = el.videoHeight;
    ready = el.readyState >= 2 && sw > 0;
  } else if (item.clip.kind === "image" && el instanceof HTMLImageElement) {
    sw = el.naturalWidth;
    sh = el.naturalHeight;
    ready = el.complete && sw > 0;
  }
  if (!ready) return false;

  const local = Math.max(0, timelineTime - item.start);
  const frames = options.keyframes ?? [];
  const id = item.seg.id;
  const value = (property: Parameters<typeof evaluateKeyframes>[2], fallback: number) =>
    evaluateKeyframes(frames, id, property, timelineTime, fallback);
  const x = value("x", fx.x ?? 0);
  const y = value("y", fx.y ?? 0);
  const scale = value("scale", fx.scale ?? 1);
  const rotation = value("rotation", fx.rotation ?? 0);
  const opacity = value("opacity", fx.opacity ?? 1);
  const brightness = value("brightness", fx.brightness ?? 1);
  const contrast = value("contrast", fx.contrast ?? 1);
  const saturation = value("saturation", fx.saturation ?? 1);
  const blur = value("blur", fx.blur ?? 0);

  ctx.save();
  const transitionAlpha = transitionEnvelope(id, timelineTime, item.start, item.duration, options.transitions);
  ctx.globalAlpha = fadeEnvelope(local, item.duration, fx.fadeIn, fx.fadeOut) * opacity * transitionAlpha;
  const blend = CSS_BLEND[fx.blend ?? "normal"];
  if (blend) ctx.globalCompositeOperation = blend;
  const filters = [
    filterCss(fx.filter),
    effectsFilter(fx.effects, timelineTime, frames, id),
    `brightness(${brightness.toFixed(3)})`,
    `contrast(${contrast.toFixed(3)})`,
    `saturate(${saturation.toFixed(3)})`,
    blur > 0 ? `blur(${blur.toFixed(2)}px)` : "",
  ]
    .filter(Boolean)
    .join(" ");
  ctx.filter = filters;
  const canvasEffects = resolveEffects(fx.effects, timelineTime, frames, id);
  const [shakeX, shakeY] = effectOffset(canvasEffects, timelineTime, w, h);
  const focus = resolveFrameFocus({
    key: `${item.clip.id}|${id}`,
    source: el as CanvasImageSource,
    sw,
    sh,
    isVideo: item.clip.kind === "video",
    time: timelineTime,
    targetRatio: w / Math.max(1, h),
    reframe: fx.reframe,
    stabilize: fx.stabilize,
  });
  ctx.translate(w / 2 + x * w + shakeX, h / 2 + y * h + shakeY);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.scale(scale, scale);
  const imageCacheKey = item.clip.kind === "image"
    ? `${item.clip.id}|${JSON.stringify(fx.cutout ?? null)}|${JSON.stringify(fx.grade ?? null)}|${JSON.stringify(focus ?? null)}`
    : undefined;
  drawProcessedMedia(ctx, el as CanvasImageSource, sw, sh, -w / 2, -h / 2, w, h, fx.crop ?? 1, {
    cutout: fx.cutout,
    grade: fx.grade,
    effects: canvasEffects,
    time: timelineTime,
    focus,
    cacheKey: imageCacheKey,
    maxEdge: item.clip.kind === "image" ? 1920 : 1280,
  });
  ctx.restore();
  return true;
}

export function elementEnvelope(el: EditorElement, local: number): { alpha: number; dx: number; dy: number; scale: number } {
  const duration = Math.max(0.01, el.duration);
  const intro = Math.min(0.4, duration * 0.28);
  const outro = Math.min(0.4, duration * 0.28);
  const inT = intro > 0 ? clamp01(local / intro) : 1;
  const outT = outro > 0 ? clamp01((duration - local) / outro) : 1;
  const fade = el.animation === "fade" ? Math.min(inT, outT) : 1;
  const slide = el.animation === "slide" ? (1 - Math.min(inT, outT)) * -0.18 : 0;
  const zoom = el.animation === "zoom" ? 0.86 + 0.14 * Math.min(inT, outT) : 1;
  return {
    alpha: el.opacity * fade,
    dx: slide,
    dy: 0,
    scale: zoom,
  };
}

export function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width > maxWidth && line) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** The CSS font shorthand used for text elements — shared with hit testing. */
export function textFont(el: EditorElement, h: number): string {
  const family =
    el.font === "serif"
      ? 'Georgia, "Times New Roman", serif'
      : el.font === "mono"
        ? 'ui-monospace, "SFMono-Regular", monospace'
        : 'ui-sans-serif, system-ui, sans-serif';
  return `${el.bold ? 700 : 500} ${Math.round((el.fontSize ?? 0.08) * h)}px ${family}`;
}

/** Overlay media size, fitted to the frame from its real dimensions. */
export function mediaBoxSize(
  sourceWidth: number,
  sourceHeight: number,
  frameWidth: number,
  frameHeight: number,
): { width: number; height: number } {
  const maxWidth = frameWidth * 0.36;
  const maxHeight = frameHeight * 0.36;
  const aspect = sourceWidth / Math.max(1, sourceHeight);
  let width = maxWidth;
  let height = width / aspect;
  if (height > maxHeight) {
    height = maxHeight;
    width = height * aspect;
  }
  return { width, height };
}

/** Draw one overlay element at a timeline time. */
export function drawElement(
  ctx: CanvasRenderingContext2D,
  el: EditorElement,
  timelineTime: number,
  getMedia: MediaLookup,
  w: number,
  h: number,
  options: RenderOptions = {},
): void {
  if (timelineTime < el.start || timelineTime >= el.start + el.duration) return;
  const local = timelineTime - el.start;
  const env = elementEnvelope(el, local);
  if (env.alpha <= 0) return;

  const frames = options.keyframes ?? [];
  const value = (property: Parameters<typeof evaluateKeyframes>[2], fallback: number) =>
    evaluateKeyframes(frames, el.id, property, timelineTime, fallback);
  const x = value("x", el.x);
  const y = value("y", el.y);
  const scale = value("scale", el.scale);
  const rotation = value("rotation", el.rotation ?? 0);
  const opacity = value("opacity", el.opacity);
  const blur = value("blur", 0);
  const brightness = value("brightness", 1);
  const contrast = value("contrast", 1);
  const saturation = value("saturation", 1);

  ctx.save();
  ctx.globalAlpha = env.alpha * opacity;
  const blend = CSS_BLEND[el.blend ?? "normal"];
  if (blend) ctx.globalCompositeOperation = blend;
  const canvasEffects = resolveEffects(el.effects, timelineTime, frames, el.id);
  const [shakeX, shakeY] = effectOffset(canvasEffects, timelineTime, w, h);
  ctx.translate((x + env.dx) * w + shakeX, y * h + env.dy * h + shakeY);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.scale(scale * env.scale, scale * env.scale);
  ctx.filter = [
    filterCss(el.filter),
    effectsFilter(el.effects, timelineTime, frames, el.id),
    `brightness(${brightness.toFixed(3)})`,
    `contrast(${contrast.toFixed(3)})`,
    `saturate(${saturation.toFixed(3)})`,
    blur > 0 ? `blur(${blur.toFixed(2)}px)` : "",
  ]
    .filter(Boolean)
    .join(" ");

  if ((el.kind === "video" || el.kind === "image") && el.clipId) {
    const media = getMedia(el.clipId);
    let sw = 0;
    let sh = 0;
    let ready = false;
    if (media instanceof HTMLVideoElement) {
      sw = media.videoWidth;
      sh = media.videoHeight;
      ready = media.readyState >= 2 && sw > 0;
    } else if (media instanceof HTMLImageElement) {
      sw = media.naturalWidth;
      sh = media.naturalHeight;
      ready = media.complete && sw > 0;
    }
    if (ready) {
      const { width: dw, height: dh } = mediaBoxSize(sw, sh, w, h);
      const imageCacheKey = media instanceof HTMLImageElement
        ? `${el.clipId}|${JSON.stringify(el.cutout ?? null)}|${JSON.stringify(el.grade ?? null)}`
        : undefined;
      drawProcessedMedia(ctx, media as CanvasImageSource, sw, sh, -dw / 2, -dh / 2, dw, dh, 1, {
        cutout: el.cutout,
        grade: el.grade,
        effects: canvasEffects,
        time: timelineTime,
        cacheKey: imageCacheKey,
        maxEdge: 1280,
      });
    }
  } else {
    const size = Math.round((el.fontSize ?? 0.08) * h);
    ctx.font = textFont(el, h);
    ctx.fillStyle = el.color ?? "#ffffff";
    ctx.strokeStyle = "rgba(0,0,0,0.55)";
    ctx.lineWidth = Math.max(2, size * 0.045);
    ctx.lineJoin = "round";
    ctx.textAlign = el.align ?? "center";
    ctx.textBaseline = "middle";
    const maxWidth = w * 0.82;
    // A counting element draws its keyframe digits here; every other element
    // keeps its own text. Preview and export share this one path.
    const content = elementCounterText(el, timelineTime, frames);
    const lines = wrapLines(ctx, content, maxWidth);
    const lineHeight = size * 1.22;
    const blockHeight = lines.length * lineHeight;
    const startY = -blockHeight / 2 + lineHeight / 2;
    const x = el.align === "left" ? -maxWidth / 2 : el.align === "right" ? maxWidth / 2 : 0;

    if (el.background) {
      let widest = 0;
      for (const line of lines) widest = Math.max(widest, ctx.measureText(line).width);
      const padX = size * 0.36;
      const padY = size * 0.24;
      const left = el.align === "left" ? x - padX : el.align === "right" ? x - widest - padX : -widest / 2 - padX;
      ctx.fillStyle = "rgba(0,0,0,0.62)";
      ctx.fillRect(left, -blockHeight / 2 - padY, widest + padX * 2, blockHeight + padY * 2);
      ctx.fillStyle = el.color ?? "#ffffff";
    }

    lines.forEach((line, i) => {
      const y = startY + i * lineHeight;
      ctx.strokeText(line, x, y);
      ctx.fillText(line, x, y);
    });
  }
  ctx.restore();
}

/** Peak positions and real decoded amplitude for an audio waveform. */
export function waveformPeaks(peaks: number[] | undefined, duration: number, bars: number): number[] {
  if (!peaks?.length) {
    // Deterministic, quiet fallback shape when a file could not be decoded.
    return Array.from({ length: bars }, (_, i) => 0.14 + 0.1 * Math.abs(Math.sin(i * 0.7 + duration)));
  }
  const out: number[] = [];
  for (let i = 0; i < bars; i++) {
    const from = Math.floor((i / bars) * peaks.length);
    const to = Math.max(from + 1, Math.floor(((i + 1) / bars) * peaks.length));
    let max = 0;
    for (let j = from; j < to && j < peaks.length; j++) max = Math.max(max, peaks[j]);
    out.push(max);
  }
  return out;
}

export function audioLayerGain(
  layer: AudioLayer,
  timelineTime: number,
  keyframes: Keyframe[] = [],
): number {
  const local = timelineTime - layer.start;
  const volume = evaluateKeyframes(keyframes, layer.id, "volume", timelineTime, layer.volume);
  if (layer.muted) return 0;
  let gain = gainEnvelope(local, layer.duration, volume, layer.fadeIn, layer.fadeOut);
  if (layer.ducking && layer.ducking > 0) gain *= 1 - Math.min(0.95, layer.ducking);
  return gain;
}

/**
 * Mute/solo on the audio track headers (A1, A2, …) affects both preview and
 * export. Hidden lanes are removed before this runs, so they are already
 * silent. Older layers without a trackId fall back to their lane label.
 */
export function audioTrackGain(layer: AudioLayer, tracks: Track[] = []): number {
  const track =
    tracks.find((t) => t.id === layer.trackId) ??
    tracks.find((t) => t.kind === "audio" && t.label === `A${layer.lane}`) ??
    tracks.find((t) => t.kind === "audio");
  if (!track) return 1;
  if (track.muted) return 0;
  const anySolo = tracks.some((t) => t.kind === "audio" && t.solo);
  return !anySolo || track.solo ? 1 : 0;
}
