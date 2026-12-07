/**
 * Keyframe-driven counters: a text element whose digits animate like any other
 * property. The number lives in ordinary keyframes (property "counter"), so it
 * is undoable, editable in the timeline and shared by preview and export — the
 * same one-reducer rule as every other feature.
 */

import { uid } from "@/lib/quick";
import type { Keyframe } from "./effects";
import { evaluateKeyframes, type CounterEffect, type CounterFormat, type Interpolation } from "./effects";
import type { EditorElement } from "./types";

/** Most counter frames one element may carry, so a huge count cannot flood the timeline. */
const MAX_STEPS = 40;
/** Pulses cost three frames each, so a long count stops punching and just ticks. */
const MAX_PULSE_STEPS = 24;

export interface CounterSpec {
  targetId: string;
  from: number;
  to: number;
  /** Timeline window the count runs across, in seconds. */
  start: number;
  end: number;
  effect?: CounterEffect;
  interpolation?: Interpolation;
}

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);

/** How many keyframes a count from `from` to `to` needs — one per visible step. */
export function counterSteps(from: number, to: number): number {
  const magnitude = Math.abs(to - from);
  if (!Number.isFinite(magnitude) || magnitude <= MAX_STEPS) {
    return Math.max(1, Math.round(Number.isFinite(magnitude) ? magnitude : 1));
  }
  // Large counts use round increments (1 → 2 → 5 → 10 …) so the digits land on
  // readable numbers instead of fractions, the way an odometer does.
  const raw = magnitude / MAX_STEPS;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const nice = [1, 2, 5, 10].map((m) => m * pow).find((m) => m >= raw) ?? 10 * pow;
  return clamp(Math.round(magnitude / nice), 1, MAX_STEPS);
}

/** Value step between two keyframes of the same count. */
export function counterIncrement(from: number, to: number): number {
  return (to - from) / counterSteps(from, to);
}

/**
 * Frames that animate `targetId` from `from` to `to` across the window, plus
 * the optional per-step effect. All frames share one property namespace, so
 * re-running the build replaces the old count cleanly.
 */
export function buildCounterKeyframes(spec: CounterSpec): Keyframe[] {
  const steps = counterSteps(spec.from, spec.to);
  const span = Math.max(0.1, spec.end - spec.start);
  const frames: Keyframe[] = [];
  const add = (property: Keyframe["property"], time: number, value: number, interpolation: Interpolation) => {
    frames.push({
      id: uid("kf"),
      targetId: spec.targetId,
      property,
      time: Math.max(0, time),
      value,
      interpolation,
    });
  };

  // The count itself: one frame per step, decelerating by default so the
  // digits slow down into the final number instead of stopping dead.
  const countEase: Interpolation = spec.interpolation ?? "easeOut";
  const increment = (spec.to - spec.from) / steps;
  for (let i = 0; i <= steps; i++) {
    add("counter", spec.start + (span * i) / steps, spec.from + increment * i, countEase);
  }

  const effect: CounterEffect = spec.effect ?? "pop";
  if (effect === "none" || steps > MAX_PULSE_STEPS) return frames;

  const pulse = (time: number) => {
    if (effect === "pop") {
      add("scale", time, 1.14, "easeOut");
      add("scale", time + 0.09, 1, "linear");
      return;
    }
    if (effect === "slam") {
      add("scale", time, 0.62, "easeOut");
      add("scale", time + 0.06, 1.2, "easeOut");
      add("scale", time + 0.18, 1, "linear");
      return;
    }
    // glow
    add("brightness", time, 1.5, "easeOut");
    add("brightness", time + 0.14, 1, "linear");
    add("scale", time, 1.07, "easeOut");
    add("scale", time + 0.14, 1, "linear");
  };
  // The first number arrives with the entrance; pulse every step after it.
  for (let i = 1; i <= steps; i++) pulse(spec.start + (span * i) / steps);
  return frames.sort((a, b) => a.time - b.time);
}

/** Format a counter value the way the element's settings describe. */
export function formatCounter(value: number, format?: CounterFormat): string {
  if (!Number.isFinite(value)) return "0";
  const decimals = clamp(Math.round(format?.decimals ?? 0), 0, 3);
  const fixed = Math.abs(value).toFixed(decimals);
  // Grouping only applies left of the decimal point.
  const parts = fixed.split(".");
  const grouped = format?.grouping === false
    ? parts[0]
    : parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const sign = value < 0 ? "-" : "";
  return `${sign}${format?.prefix ?? ""}${grouped}${parts.length > 1 ? `.${parts.slice(1).join(".")}` : ""}${format?.suffix ?? ""}`;
}

/**
 * The counter value at `time`, or null when this target carries no counter
 * frames — callers fall back to the element's own text in that case.
 */
export function counterValueAt(keyframes: Keyframe[], targetId: string, time: number): number | null {
  let found = false;
  let fallback = 0;
  for (const frame of keyframes) {
    if (frame.targetId !== targetId || frame.property !== "counter") continue;
    found = true;
    if (time >= frame.time) fallback = frame.value;
  }
  if (!found) return null;
  return evaluateKeyframes(keyframes, targetId, "counter", time, fallback);
}

/** Text a text element shows at `time` — its counter digits when it is counting. */
export function elementCounterText(
  element: EditorElement,
  time: number,
  keyframes: Keyframe[],
): string {
  const value = counterValueAt(keyframes, element.id, time);
  if (value === null) return element.text ?? element.label;
  return formatCounter(value, element.counter);
}