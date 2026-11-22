/**
 * Small, pure helpers behind the editor's interaction layer: snapping, zoom,
 * ruler spacing, playhead navigation and selection. Keeping them independent
 * of React makes the same behaviour available to the mouse, keyboard and
 * assistant commands.
 */

import type { TimelineItem } from "@/lib/quick";
import type { EditorCore } from "./types";

export interface SnapSource {
  time: number;
  kind: "clip" | "playhead" | "marker" | "range" | "project";
}

export interface SnapResult {
  time: number;
  guide: number | null;
  source: SnapSource | null;
}

/** Every position a dragged edge or playhead can snap to. */
export function snapSources(core: EditorCore, items: TimelineItem[], total: number): SnapSource[] {
  const sources: SnapSource[] = [
    { time: 0, kind: "project" },
    { time: total, kind: "project" },
    { time: core.playhead, kind: "playhead" },
  ];
  for (const item of items) {
    sources.push({ time: item.start, kind: "clip" }, { time: item.end, kind: "clip" });
  }
  for (const el of core.elements) {
    sources.push({ time: el.start, kind: "clip" }, { time: el.start + el.duration, kind: "clip" });
  }
  for (const layer of core.audioLayers) {
    sources.push({ time: layer.start, kind: "clip" }, { time: layer.start + layer.duration, kind: "clip" });
  }
  for (const marker of core.markers) sources.push({ time: marker.time, kind: "marker" });
  if (core.inPoint !== null) sources.push({ time: core.inPoint, kind: "range" });
  if (core.outPoint !== null) sources.push({ time: core.outPoint, kind: "range" });
  return sources;
}

/** Snap in time, returning the guide position so the UI can draw it. */
export function snapTime(
  time: number,
  sources: SnapSource[],
  thresholdSeconds: number,
  enabled = true,
): SnapResult {
  if (!enabled) return { time: Math.max(0, time), guide: null, source: null };
  let best: SnapSource | null = null;
  let distance = thresholdSeconds;
  for (const source of sources) {
    const d = Math.abs(source.time - time);
    if (d < distance) {
      best = source;
      distance = d;
    }
  }
  if (!best) return { time: Math.max(0, time), guide: null, source: null };
  return { time: Math.max(0, best.time), guide: best.time, source: best };
}

/** Choose a human-readable ruler interval for the current zoom level. */
export function rulerStep(pxPerSecond: number, minimumPx = 70): number {
  const steps = [1 / 30, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  return steps.find((step) => step * pxPerSecond >= minimumPx) ?? 600;
}

export function clampZoom(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

/** Zoom that fits a time span into a viewport with a little breathing room. */
export function fitZoom(
  seconds: number,
  viewportPx: number,
  gutterPx: number,
  min: number,
  max: number,
): number {
  return clampZoom((Math.max(0, viewportPx - gutterPx - 40) / Math.max(1, seconds)) * 0.96, min, max);
}

/** Keep a fixed timeline position under a fixed pixel while zooming. */
export function anchoredScroll(
  scrollLeft: number,
  oldZoom: number,
  newZoom: number,
  anchorPx: number,
  padPx: number,
): number {
  const time = (scrollLeft + anchorPx - padPx) / Math.max(1, oldZoom);
  return Math.max(0, padPx + time * newZoom - anchorPx);
}

/** Sorted edit points (clip boundaries) on the main sequence. */
export function editPoints(items: TimelineItem[]): number[] {
  const points = new Set<number>([0]);
  for (const item of items) {
    points.add(item.start);
    points.add(item.end);
  }
  return [...points].sort((a, b) => a - b);
}

export type JumpKind = "clip" | "edit" | "marker" | "keyframe";

/** Next/previous navigation target for the transport and ruler controls. */
export function jumpTime(
  core: EditorCore,
  items: TimelineItem[],
  current: number,
  direction: -1 | 1,
  kind: JumpKind,
): number {
  let points: number[];
  switch (kind) {
    case "marker":
      points = core.markers.map((m) => m.time).sort((a, b) => a - b);
      break;
    case "keyframe":
      points = core.keyframes.map((k) => k.time).sort((a, b) => a - b);
      break;
    case "edit":
      points = editPoints(items);
      break;
    default:
      points = items.map((i) => i.start).sort((a, b) => a - b);
  }
  const eps = 0.02;
  if (direction > 0) {
    const next = points.find((p) => p > current + eps);
    return next ?? points[points.length - 1] ?? current;
  }
  const previous = [...points].reverse().find((p) => p < current - eps);
  return previous ?? points[0] ?? current;
}

/** Timecode with frame indicators, used by the ruler and readouts. */
export function timecode(seconds: number, fps = 30): string {
  const safe = Math.max(0, seconds);
  const frames = Math.round(safe * fps);
  const f = frames % fps;
  const totalSeconds = Math.floor(frames / fps);
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}:${String(f).padStart(2, "0")}`;
}

/** The effective playback range, honouring in/out points. */
export function playbackRange(core: EditorCore, total: number): { start: number; end: number } {
  const start = Math.max(0, Math.min(core.inPoint ?? 0, Math.max(0, total - 0.01)));
  const end = Math.max(start + 0.01, Math.min(core.outPoint ?? total, total));
  return { start, end };
}

/** Segment ids that overlap an interval, in timeline order. */
export function segmentsInRange(items: TimelineItem[], from: number, to: number): string[] {
  const a = Math.min(from, to);
  const b = Math.max(from, to);
  return items.filter((i) => i.start < b && i.end > a).map((i) => i.seg.id);
}

/** Source time for a segment, honouring reverse, loop and speed ramps. */
export function resolveSourceTime(
  item: TimelineItem,
  timelineTime: number,
): number {
  const fx = item.seg.fx ?? {};
  const speed = fx.speed ?? 1;
  const span = Math.max(0.001, item.seg.out - item.seg.in);
  let elapsed = Math.max(0, timelineTime - item.start) * speed;

  if (fx.speedRamp) {
    const p = Math.max(0, Math.min(1, (timelineTime - item.start) / Math.max(0.001, item.duration)));
    const { start: from, end: to } = fx.speedRamp;
    // Integrate the speed curve so playback has no discontinuity at the ends.
    let curved = 0.5 * p * p; // montage: linear
    if (fx.rampCurve === "hero") curved = p * p * p - 0.5 * p * p * p * p; // smoothstep
    if (fx.rampCurve === "bullet") curved = p * p - (p * p * p) / 3; // ease-out
    elapsed = item.duration * (from * p + (to - from) * curved);
  }
  if (fx.freeze) elapsed = 0;
  if (fx.loop) elapsed = elapsed % span;
  let source = fx.reverse ? item.seg.out - elapsed : item.seg.in + elapsed;
  if (fx.loop) {
    const loopStart = Math.min(item.seg.in, item.seg.out);
    source = loopStart + (((source - loopStart) % span) + span) % span;
  }
  return Math.max(0, source);
}
