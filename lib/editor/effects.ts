/**
 * Effect, transition, keyframe and compositing vocabulary shared by the reducer,
 * the renderer and the editor panels. These are plain data so every interaction
 * remains an ordinary, undoable editor action.
 */

export type BlendMode =
  | "normal"
  | "multiply"
  | "screen"
  | "overlay"
  | "darken"
  | "lighten"
  | "add"
  | "difference";

export const BLEND_MODES: { id: BlendMode; label: string }[] = [
  { id: "normal", label: "Normal" },
  { id: "multiply", label: "Multiply" },
  { id: "screen", label: "Screen" },
  { id: "overlay", label: "Overlay" },
  { id: "darken", label: "Darken" },
  { id: "lighten", label: "Lighten" },
  { id: "add", label: "Add" },
  { id: "difference", label: "Difference" },
];

export type EffectType =
  | "blur"
  | "brightness"
  | "contrast"
  | "saturation"
  | "grain"
  | "vignette"
  | "glow"
  | "sharpen"
  | "pixelate"
  | "chromatic"
  | "cameraShake"
  | "lensFlare"
  | "glitch"
  | "motionBlur"
  | "outline"
  | "custom";

export const EFFECTS: { id: EffectType; label: string; description: string }[] = [
  { id: "blur", label: "Blur", description: "Soften the image" },
  { id: "brightness", label: "Brightness", description: "Lift or dim the image" },
  { id: "contrast", label: "Contrast", description: "Deepen shadows and highlights" },
  { id: "saturation", label: "Saturation", description: "Push or pull colour" },
  { id: "grain", label: "Grain", description: "Film-like texture" },
  { id: "vignette", label: "Vignette", description: "Darken the edges" },
  { id: "glow", label: "Glow", description: "Bloom highlights" },
  { id: "sharpen", label: "Sharpen", description: "Emphasise detail" },
  { id: "pixelate", label: "Pixelate", description: "Mosaic blocks" },
  { id: "chromatic", label: "Chromatic", description: "Colour separation" },
  { id: "cameraShake", label: "Camera shake", description: "Handheld jitter, keyframeable" },
  { id: "lensFlare", label: "Lens flare", description: "Warm glow and anamorphic streak" },
  { id: "glitch", label: "Glitch", description: "Torn scanlines and RGB splits" },
  { id: "motionBlur", label: "Motion blur", description: "Directional smear" },
  { id: "outline", label: "Outline", description: "Edge-based subject outline" },
  { id: "custom", label: "Custom", description: "Save your own settings" },
];

export interface ClipEffect {
  id: string;
  type: EffectType;
  enabled: boolean;
  /** 0..1 — how much of the effect is applied. */
  intensity: number;
  params: Record<string, number | string | boolean>;
}

export type TransitionType = "cut" | "fade" | "dissolve" | "wipe" | "slide" | "zoom" | "blur" | "whip" | "lightLeak";

export const TRANSITIONS: { id: TransitionType; label: string }[] = [
  { id: "cut", label: "Cut" },
  { id: "fade", label: "Fade" },
  { id: "dissolve", label: "Dissolve" },
  { id: "wipe", label: "Wipe" },
  { id: "slide", label: "Slide" },
  { id: "zoom", label: "Zoom" },
  { id: "blur", label: "Blur" },
  { id: "whip", label: "Whip pan" },
  { id: "lightLeak", label: "Light leak" },
];

export interface Transition {
  id: string;
  /** Segment before the boundary; null means the start of the project. */
  fromId: string | null;
  /** Segment after the boundary. */
  toId: string;
  type: TransitionType;
  duration: number;
  /**
   * Decoded transitions are recorded inactive so a replay keeps the source
   * frames untouched. Missing means enabled, so hand-made transitions behave
   * exactly as before.
   */
  enabled?: boolean;
  params: Record<string, number | string | boolean>;
}

export type KeyframeProperty =
  | "x"
  | "y"
  | "scale"
  | "rotation"
  | "opacity"
  | "volume"
  | "brightness"
  | "contrast"
  | "saturation"
  | "blur"
  | "effect.intensity"
  | "counter";

export const KEYFRAME_PROPERTIES: { id: KeyframeProperty; label: string; min: number; max: number; step: number }[] = [
  { id: "x", label: "Position X", min: -1, max: 1, step: 0.01 },
  { id: "y", label: "Position Y", min: -1, max: 1, step: 0.01 },
  { id: "scale", label: "Scale", min: 0.1, max: 4, step: 0.01 },
  { id: "rotation", label: "Rotation", min: -360, max: 360, step: 1 },
  { id: "opacity", label: "Opacity", min: 0, max: 1, step: 0.01 },
  { id: "volume", label: "Volume", min: 0, max: 1, step: 0.01 },
  { id: "brightness", label: "Brightness", min: 0, max: 2, step: 0.01 },
  { id: "contrast", label: "Contrast", min: 0, max: 2, step: 0.01 },
  { id: "saturation", label: "Saturation", min: 0, max: 2, step: 0.01 },
  { id: "blur", label: "Blur", min: 0, max: 20, step: 0.1 },
  { id: "effect.intensity", label: "Effect intensity", min: 0, max: 1, step: 0.01 },
  // A counter drives the digits of a text element, so it is a number like any
  // other animated property — just formatted on screen.
  { id: "counter", label: "Counter", min: -1000000, max: 1000000, step: 1 },
];

/** How an animated counter number is written on screen. */
export interface CounterFormat {
  /** Digits after the decimal point, 0–3 (default 0). */
  decimals?: number;
  /** Text in front of the number, e.g. "$". */
  prefix?: string;
  /** Text after the number, e.g. "%" or "x". */
  suffix?: string;
  /** Thousands separators for large counts (default on). */
  grouping?: boolean;
}

/** Per-step flourish applied while a counter runs. */
export type CounterEffect = "none" | "pop" | "slam" | "glow";

export const COUNTER_EFFECTS: { id: CounterEffect; label: string; description: string }[] = [
  { id: "pop", label: "Pop", description: "A small scale punch on every number" },
  { id: "slam", label: "Slam", description: "Slam in and settle, big movement" },
  { id: "glow", label: "Glow", description: "Brighten with a slight lift on every number" },
  { id: "none", label: "None", description: "Just the number, no flourish" },
];

export type Interpolation = "linear" | "easeIn" | "easeOut" | "easeInOut" | "bezier" | "hold";

export const INTERPOLATIONS: { id: Interpolation; label: string }[] = [
  { id: "linear", label: "Linear" },
  { id: "easeIn", label: "Ease in" },
  { id: "easeOut", label: "Ease out" },
  { id: "easeInOut", label: "Ease in & out" },
  { id: "bezier", label: "Bezier" },
  { id: "hold", label: "Hold" },
];

export interface Keyframe {
  id: string;
  /** Segment, element or audio layer the keyframe animates. */
  targetId: string;
  property: KeyframeProperty;
  /** Absolute timeline time in seconds. */
  time: number;
  value: number;
  interpolation: Interpolation;
  /** Control points for bezier curves: [x1, y1, x2, y2]. */
  bezier?: [number, number, number, number];
}

/** Normalised progress through a keyframe segment. */
export function interpolationProgress(mode: Interpolation, t: number, bezier?: [number, number, number, number]): number {
  const p = Math.max(0, Math.min(1, t));
  switch (mode) {
    case "easeIn":
      return p * p;
    case "easeOut":
      return 1 - (1 - p) * (1 - p);
    case "easeInOut":
      return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    case "hold":
      return 0;
    case "bezier": {
      const [x1, y1, x2, y2] = bezier ?? [0.25, 0.1, 0.25, 1];
      // Solve the cubic Bezier x coordinate with a few bisection steps.
      const curve = (a: number, b: number, u: number) =>
        3 * (1 - u) * (1 - u) * u * a + 3 * (1 - u) * u * u * b + u * u * u;
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        if (curve(x1, x2, mid) < p) lo = mid;
        else hi = mid;
      }
      return curve(y1, y2, (lo + hi) / 2);
    }
    default:
      return p;
  }
}

/** Value of an animated property at a point in time, or `fallback` when unkeyed. */
export function evaluateKeyframes(
  keyframes: Keyframe[],
  targetId: string,
  property: KeyframeProperty,
  time: number,
  fallback: number,
): number {
  const frames = keyframes
    .filter((k) => k.targetId === targetId && k.property === property)
    .sort((a, b) => a.time - b.time);
  if (frames.length === 0) return fallback;
  if (time <= frames[0].time) return frames[0].value;
  if (time >= frames[frames.length - 1].time) return frames[frames.length - 1].value;
  for (let i = 0; i < frames.length - 1; i++) {
    const a = frames[i];
    const b = frames[i + 1];
    if (time >= a.time && time <= b.time) {
      const span = Math.max(0.0001, b.time - a.time);
      const eased = interpolationProgress(a.interpolation, (time - a.time) / span, a.bezier);
      return a.value + (b.value - a.value) * eased;
    }
  }
  return fallback;
}

/** CSS filter string contributed by colour effects, in stacking order. */
export function effectsFilter(effects: ClipEffect[] | undefined, time?: number, keyframes?: Keyframe[], targetId?: string): string {
  if (!effects?.length) return "";
  const parts: string[] = [];
  for (const effect of effects) {
    if (!effect.enabled) continue;
    const amount = Math.max(0, Math.min(1, effect.intensity));
    const value =
      keyframes && targetId && time !== undefined
        ? evaluateKeyframes(keyframes, targetId, "effect.intensity", time, effect.intensity)
        : effect.intensity;
    const strength = Math.max(0, Math.min(1, value));
    switch (effect.type) {
      case "blur":
        parts.push(`blur(${(strength * 12).toFixed(2)}px)`);
        break;
      case "brightness":
        parts.push(`brightness(${(1 + strength).toFixed(2)})`);
        break;
      case "contrast":
        parts.push(`contrast(${(1 + strength).toFixed(2)})`);
        break;
      case "saturation":
        parts.push(`saturate(${(1 + strength * 2).toFixed(2)})`);
        break;
      case "glow":
        parts.push(`brightness(${(1 + strength * 0.4).toFixed(2)}) blur(${(strength * 2).toFixed(2)}px)`);
        break;
      case "sharpen":
        parts.push(`contrast(${(1 + strength * 0.5).toFixed(2)})`);
        break;
      case "pixelate":
        parts.push(`blur(${(strength * 4).toFixed(2)}px)`);
        break;
      case "chromatic":
        parts.push(`saturate(${(1 + strength * 1.5).toFixed(2)})`);
        break;
      case "grain":
      case "vignette":
      case "cameraShake":
      case "lensFlare":
      case "glitch":
      case "motionBlur":
      case "outline":
      case "custom":
        break;
    }
    void amount;
  }
  return parts.join(" ");
}
