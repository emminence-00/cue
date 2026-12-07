"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { canvasSize } from "@/lib/quick";
import { buildTimeline, clipMap } from "@/lib/quick";
import { elementAtPoint, elementBox, type ElementBox } from "@/lib/editor/geometry";
import type { EditorPrefs, EditorTool } from "@/lib/editor/prefs";
import type { Keyframe } from "@/lib/editor/effects";
import type { TimelineItem } from "@/lib/quick";
import { isElementHidden, isElementLocked } from "@/lib/editor/types";
import type { EditorCore, EditorElement } from "@/lib/editor/types";

type DragMode = "move" | "scale" | "rotate";

/** A direct-manipulation target: an overlay element or the selected main clip. */
type DragTarget =
  | { kind: "element"; element: EditorElement; box: ElementBox }
  | { kind: "segment"; segmentId: string; box: SegmentBox; base: SegmentTransform };

interface SegmentBox {
  cx: number;
  cy: number;
  width: number;
  height: number;
  scale: number;
  rotation: number;
}

interface SegmentTransform {
  x: number;
  y: number;
  scale: number;
  rotation: number;
}

interface DragState {
  id: string;
  mode: DragMode;
  startX: number;
  startY: number;
  target: DragTarget;
  patch: Partial<EditorElement> | Partial<SegmentTransform>;
  moved: boolean;
  startAngle: number;
  startDistance: number;
}

interface Props {
  core: EditorCore;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  onSelect: (id: string | null) => void;
  onPreview: (id: string, patch: Partial<EditorElement>) => void;
  onCancelPreview: () => void;
  onCommit: (id: string, patch: Partial<EditorElement>) => void;
  /** Live patch of the selected main clip's transform (position/scale/rotation). */
  onSegmentPreview: (id: string, patch: Partial<SegmentTransform>) => void;
  /** Commit one transform gesture on the selected main clip as one undo step. */
  onSegmentCommit: (id: string, patch: Partial<SegmentTransform>) => void;
  onPlaceText: (x: number, y: number) => void;
  onDropClip: (clipId: string, x: number, y: number) => void;
  onDropFiles: (files: File[], x: number, y: number) => void;
  onDropImageUrl: (url: string, x: number, y: number) => void;
  tool?: EditorTool;
  canvasPrefs?: EditorPrefs["canvas"];
  snapThresholdPx?: number;
  onAddKeyframe?: (id: string) => void;
  onZoom?: () => void;
  onNotice?: (message: string) => void;
}

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);
const round = (n: number, places = 4) => Number(n.toFixed(places));

/** Object centres can sit this far outside the frame, so compositions aren't
 *  locked to the safe area. Negative values place an object off the left/top. */
export const CANVAS_OVERSCROLL = 0.25;

/**
 * The canvas uses `object-contain`, so the frame is centered inside the stage
 * with possible letterboxing. Overlays and pointer coordinates must use this
 * fitted rect, not the full stage, or handles drift away from the object.
 */
function fittedFrame(width: number, height: number, frame: { w: number; h: number }) {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const scale = Math.min(safeWidth / frame.w, safeHeight / frame.h);
  const displayWidth = frame.w * scale;
  const displayHeight = frame.h * scale;
  return {
    left: (safeWidth - displayWidth) / 2,
    top: (safeHeight - displayHeight) / 2,
    width: displayWidth,
    height: displayHeight,
    scale,
  };
}

function nearest(value: number, candidates: number[], tolerance: number): number | null {
  let best: number | null = null;
  let distance = tolerance;
  for (const candidate of candidates) {
    const d = Math.abs(value - candidate);
    if (d < distance) {
      best = candidate;
      distance = d;
    }
  }
  return best;
}

/** Transform of the selected main clip, with live keyframes resolved at `time`. */
export interface ClipTransform {
  x: number;
  y: number;
  scale: number;
  rotation: number;
}

interface ClipBox {
  cx: number;
  cy: number;
  width: number;
  height: number;
  scale: number;
  rotation: number;
}

/** Keyframe value for a property at `time`, linear between neighbours. */
function keyframeValue(frames: Keyframe[], property: string, time: number, fallback: number): number {
  const track = frames.filter((k) => k.property === property).sort((a, b) => a.time - b.time);
  if (track.length === 0) return fallback;
  const before = [...track].reverse().find((k) => k.time <= time);
  const after = track.find((k) => k.time > time);
  if (!before) return after ? after.value : fallback;
  if (!after) return before.value;
  const span = Math.max(0.001, after.time - before.time);
  const t = Math.min(1, Math.max(0, (time - before.time) / span));
  return before.value + (after.value - before.value) * t;
}

/**
 * The selected main clip's box on the preview. Main clips are full-frame by
 * default, but clip FX and keyframes can move, scale and rotate them, so the
 * selection frame follows the same rules as overlay elements.
 */
function clipBox(
  core: EditorCore,
  time: number,
  w: number,
  h: number,
  items: TimelineItem[],
): ClipBox | null {
  if (!core.selectedId) return null;
  const item = items.find((i) => i.seg.id === core.selectedId);
  if (!item || time < item.start || time >= item.start + item.duration) return null;
  const fx = item.seg.fx ?? {};
  const frames = core.keyframes.filter((k) => k.targetId === core.selectedId);
  const scale = Math.max(0.05, keyframeValue(frames, "scale", time, fx.scale ?? 1));
  const rotation = keyframeValue(frames, "rotation", time, fx.rotation ?? 0);
  return {
    cx: w / 2 + keyframeValue(frames, "x", time, fx.x ?? 0) * w,
    cy: h / 2 + keyframeValue(frames, "y", time, fx.y ?? 0) * h,
    width: w * scale,
    height: h * scale,
    scale,
    rotation,
  };
}

/** Whether a frame-space point falls inside a rotated, scaled box. */
function insideBox(box: { cx: number; cy: number; width: number; height: number; scale: number; rotation: number }, x: number, y: number, pad: number): boolean {
  const dx = x - box.cx;
  const dy = y - box.cy;
  const rad = (box.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const lx = (dx * cos + dy * sin) / box.scale;
  const ly = (-dx * sin + dy * cos) / box.scale;
  return Math.abs(lx) <= box.width / 2 + pad && Math.abs(ly) <= box.height / 2 + pad;
}

/** Corner/rotate handle positions in frame space for a clip box. */
function handlePoints(box: ClipBox): { x: number; y: number; kind: DragMode }[] {
  const hw = box.width / 2;
  const hh = box.height / 2;
  const rotate = (lx: number, ly: number) => {
    const rad = (box.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return { x: box.cx + lx * cos - ly * sin, y: box.cy + lx * sin + ly * cos };
  };
  return [
    { ...rotate(-hw, -hh), kind: "scale" },
    { ...rotate(hw, -hh), kind: "scale" },
    { ...rotate(hw, hh), kind: "scale" },
    { ...rotate(-hw, hh), kind: "scale" },
    { ...rotate(0, -hh - 28 / Math.max(0.001, box.scale)), kind: "rotate" },
  ];
}

/** Extract an image URL dragged from a web page (images, links or raw URLs). */
function imageUrlFromTransfer(dt: DataTransfer): string | null {
  const uriList = dt.getData("text/uri-list");
  const firstUri = uriList.split(/[\r\n]+/).find((line) => line.trim() && !line.startsWith("#"));
  if (firstUri) return firstUri.trim();

  const html = dt.getData("text/html");
  if (html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const src = doc.querySelector("img[src]")?.getAttribute("src");
    if (src) {
      try {
        return new URL(src, window.location.href).href;
      } catch {
        return src;
      }
    }
  }

  const text = dt.getData("text/plain").trim();
  return /^(https?:\/\/|data:image\/)/i.test(text) ? text : null;
}

/**
 * Interaction layer over the preview canvas. All drags are painted live through
 * `onPreview` and committed as one undoable editor action on pointer-up.
 */
export default function CanvasStage({
  core,
  canvasRef,
  onSelect,
  onPreview,
  onCancelPreview,
  onCommit,
  onPlaceText,
  onDropClip,
  onDropFiles,
  onDropImageUrl,
  onSegmentPreview,
  onSegmentCommit,
  tool = "select",
  canvasPrefs,
  snapThresholdPx = 8,
  onAddKeyframe,
  onZoom,
  onNotice,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [draft, setDraft] = useState<{ id: string; patch: Partial<EditorElement> } | null>(null);
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const [dropActive, setDropActive] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [mounted, setMounted] = useState(false);
  const [stageSize, setStageSize] = useState({ w: 1, h: 1 });

  // The canvas ref is assigned during commit, so re-render once after mount to
  // pick up its 2D context for hit testing and text measurement.
  useEffect(() => setMounted(true), []);

  // Handle positions are computed in display pixels, so keep them in sync with
  // panel/timeline layout changes as well as window resizes.
  useEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    const measure = () => {
      const rect = node.getBoundingClientRect();
      setStageSize({ w: Math.max(1, rect.width), h: Math.max(1, rect.height) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const frame = useMemo(
    () => canvasSize(core.aspect, core.customWidth, core.customHeight),
    [core.aspect, core.customWidth, core.customHeight],
  );
  const fit = useMemo(() => fittedFrame(stageSize.w, stageSize.h, frame), [stageSize, frame]);
  const frameStyle = {
    left: fit.left,
    top: fit.top,
    width: fit.width,
    height: fit.height,
  };
  const clipsById = useMemo(
    () => new Map(core.clips.map((clip) => [clip.id, { width: clip.width, height: clip.height }])),
    [core.clips],
  );
  // Timeline layout, needed to know whether the selected main clip is on
    // screen at the playhead (and where it starts) for canvas transforms.
    const clipItems = useMemo(
    () => buildTimeline(core.segments, clipMap(core.clips)),
    [core.segments, core.clips],
  );
  const overlay = canvasPrefs ?? {
    grid: false,
    gridSize: 0.05,
    snapToGrid: false,
    rulers: false,
    safeAreas: false,
    alignmentGuides: true,
    snapping: true,
  };
  const ctx = mounted ? canvasRef.current?.getContext("2d") ?? null : null;
  const selected = core.elements.find((e) => e.id === core.selectedElementId) ?? null;
  const shown = draft && selected && draft.id === selected.id ? { ...selected, ...draft.patch } : selected;
  // Hidden lanes are invisible to the pointer as well as to the canvas.
  const visibleElements = useMemo(
    () => core.elements.filter((el) => !isElementHidden(el, core.tracks)),
    [core.elements, core.tracks],
  );
  const box = useMemo(
    () =>
      ctx && shown
        ? elementBox(ctx, shown, core.playhead, frame.w, frame.h, shown.clipId ? clipsById.get(shown.clipId) : undefined)
        : null,
    [ctx, shown, core.playhead, frame.w, frame.h, clipsById],
  );
  const lockedSelection = shown ? isElementLocked(shown, core.tracks) : false;
  const hiddenSelection = shown ? isElementHidden(shown, core.tracks) : false;

  const pointOf = (e: { clientX: number; clientY: number }) => {
    const rect = rootRef.current!.getBoundingClientRect();
    const mapped = fittedFrame(rect.width, rect.height, frame);
    return {
      x: (e.clientX - rect.left - mapped.left) / mapped.scale,
      y: (e.clientY - rect.top - mapped.top) / mapped.scale,
      rect,
    };
  };

  /** Pick the rendered pixel under the pointer as #rrggbb. */
  const sampleColor = useCallback(
    (x: number, y: number): string | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      try {
        const data = canvas
          .getContext("2d")
          ?.getImageData(
            clamp(Math.floor((x / frame.w) * canvas.width), 0, Math.max(0, canvas.width - 1)),
            clamp(Math.floor((y / frame.h) * canvas.height), 0, Math.max(0, canvas.height - 1)),
            1,
            1,
          ).data;
        if (!data) return null;
        return `#${[data[0], data[1], data[2]]
          .map((value) => value.toString(16).padStart(2, "0"))
          .join("")}`;
      } catch {
        return null;
      }
    },
    [canvasRef, frame.w, frame.h],
  );

  const beginDrag = (
    e: ReactPointerEvent,
    element: EditorElement,
    elementBoxValue: ElementBox,
    mode: DragMode,
  ) => {
    if (e.button !== 0) return;
    // A locked element, or an element on a locked lane, cannot be moved.
    if (isElementLocked(element, core.tracks)) {
      onNotice?.("That layer is locked. Unlock it before editing.");
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const p = pointOf(e);
    const dx = p.x - elementBoxValue.cx;
    const dy = p.y - elementBoxValue.cy;
    dragRef.current = {
      id: element.id,
      mode,
      startX: p.x,
      startY: p.y,
      target: { kind: "element", element, box: elementBoxValue },
      patch: {},
      moved: false,
      startAngle: (Math.atan2(dy, dx) * 180) / Math.PI,
      startDistance: Math.max(1, Math.hypot(dx, dy)),
    };
    rootRef.current?.setPointerCapture(e.pointerId);
  };

  /** Start a direct transform on the selected main clip (position/scale/rotate). */
  const beginClipDrag = (
    e: ReactPointerEvent,
    segmentId: string,
    box: ClipBox,
    base: ClipTransform,
    mode: DragMode,
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const p = pointOf(e);
    const dx = p.x - box.cx;
    const dy = p.y - box.cy;
    dragRef.current = {
      id: segmentId,
      mode,
      startX: p.x,
      startY: p.y,
      target: { kind: "segment", segmentId, box, base },
      patch: {},
      moved: false,
      startAngle: (Math.atan2(dy, dx) * 180) / Math.PI,
      startDistance: Math.max(1, Math.hypot(dx, dy)),
    };
    rootRef.current?.setPointerCapture(e.pointerId);
  };

  const onRootPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !ctx) return;
    const p = pointOf(e);

    if (tool === "text") {
      onPlaceText(p.x / frame.w, p.y / frame.h);
      return;
    }
    if (tool === "zoom") {
      onZoom?.();
      return;
    }
    if (tool === "hand") return;

    const hit = elementAtPoint(ctx, visibleElements, core.playhead, frame.w, frame.h, p.x, p.y, clipsById);
    if (tool === "picker") {
      onSelect(hit?.id ?? null);
      if (hit) {
        const color = sampleColor(p.x, p.y);
        if (color) onCommit(hit.id, { color });
      }
      return;
    }
    if (tool === "keyframe") {
      if (hit) {
        onSelect(hit.id);
        onAddKeyframe?.(hit.id);
      }
      return;
    }
    if (tool === "crop" || tool === "mask") {
      onSelect(hit?.id ?? null);
      return;
    }

    if (!hit) {
      // No overlay here: the selected main clip is the transform target, the
      // same way a program monitor works in a regular editor. Drag its body to
      // move, its corner handles to scale, the top handle to rotate.
      const box = clipBox(core, core.playhead, frame.w, frame.h, clipItems);
      if (box) {
        const handle = handlePoints(box).find((point) => Math.hypot(p.x - point.x, p.y - p.y) < 12);
        if (handle) {
          beginClipDrag(
            e,
            core.selectedId as string,
            box,
            {
              x: (box.cx - frame.w / 2) / frame.w,
              y: (box.cy - frame.h / 2) / frame.h,
              scale: box.scale,
              rotation: box.rotation,
            },
            handle.kind,
          );
          return;
        }
        if (insideBox(box, p.x, p.y, 6)) {
          beginClipDrag(
            e,
            core.selectedId as string,
            box,
            {
              x: (box.cx - frame.w / 2) / frame.w,
              y: (box.cy - frame.h / 2) / frame.h,
              scale: box.scale,
              rotation: box.rotation,
            },
            "move",
          );
          return;
        }
      }
      onSelect(null);
      return;
    }
    const hitBox = elementBox(ctx, hit, core.playhead, frame.w, frame.h, hit.clipId ? clipsById.get(hit.clipId) : undefined);
    if (hitBox) beginDrag(e, hit, hitBox, "move");
    onSelect(hit.id);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const p = pointOf(e);
    let patch: Partial<EditorElement> | Partial<ClipTransform> = {};

    if (drag.target.kind === "segment") {
      const { box, base } = drag.target;
      if (drag.mode === "move") {
        patch = {
          x: round(clamp(base.x + (p.x - drag.startX) / frame.w, -0.5, 0.5)),
          y: round(clamp(base.y + (p.y - drag.startY) / frame.h, -0.5, 0.5)),
        };
      } else if (drag.mode === "scale") {
        const distance = Math.hypot(p.x - box.cx, p.y - box.cy);
        let scale = base.scale * (distance / drag.startDistance);
        scale = clamp(scale, 0.2, 8);
        if (Math.abs(scale - 1) < 0.03) scale = 1;
        patch = { scale: round(scale) };
      } else {
        const angle = (Math.atan2(p.y - box.cy, p.x - box.cx) * 180) / Math.PI;
        let rotation = base.rotation + angle - drag.startAngle;
        if (e.shiftKey) rotation = Math.round(rotation / 15) * 15;
        else if (Math.abs(rotation) < 2) rotation = 0;
        else if (Math.abs(Math.abs(rotation) - 90) < 2) rotation = Math.sign(rotation) * 90;
        rotation = ((((rotation + 180) % 360) + 360) % 360) - 180;
        patch = { rotation: Math.round(rotation) };
      }
      drag.patch = { ...drag.patch, ...patch };
      drag.moved = true;
      onSegmentPreview(drag.id, drag.patch as Partial<ClipTransform>);
      return;
    }

    if (drag.mode === "move") {
      const min = -CANVAS_OVERSCROLL;
      const max = 1 + CANVAS_OVERSCROLL;
      let x = round(clamp(drag.target.element.x + (p.x - drag.startX) / frame.w, min, max));
      let y = round(clamp(drag.target.element.y + (p.y - drag.startY) / frame.h, min, max));
      // Alt always gives un-snapped movement, even when a snap mode is on.
      const bypass = e.altKey;
      if (overlay.snapToGrid && !bypass) {
        const step = clamp(overlay.gridSize ?? 0.05, 0.01, 0.5);
        x = round(clamp(Math.round(x / step) * step, min, max));
        y = round(clamp(Math.round(y / step) * step, min, max));
        setGuides({});
      } else {
        const others = core.elements.filter((el) => el.id !== drag.id);
        const xTargets = [0.5, 1 / 3, 2 / 3, 0.1, 0.9, ...others.map((el) => el.x)];
        const yTargets = [0.5, 1 / 3, 2 / 3, 0.1, 0.9, ...others.map((el) => el.y)];
        const tolerance =
          overlay.snapping && overlay.alignmentGuides && !bypass
            ? snapThresholdPx / Math.max(0.001, fit.scale)
            : 0;
        const snappedX = nearest(x, xTargets, tolerance);
        const snappedY = nearest(y, yTargets, tolerance);
        if (snappedX !== null) x = snappedX;
        if (snappedY !== null) y = snappedY;
        setGuides({
          x: snappedX !== null && overlay.alignmentGuides ? snappedX : undefined,
          y: snappedY !== null && overlay.alignmentGuides ? snappedY : undefined,
        });
      }
      patch = { x, y };
    } else if (drag.mode === "scale") {
      const distance = Math.hypot(p.x - drag.target.box.cx, p.y - drag.target.box.cy);
      let scale = drag.target.element.scale * (distance / drag.startDistance);
      scale = clamp(scale, 0.2, 8);
      if (Math.abs(scale - 1) < 0.03) scale = 1;
      patch = { scale: round(scale) };
    } else {
      const angle = (Math.atan2(p.y - drag.target.box.cy, p.x - drag.target.box.cx) * 180) / Math.PI;
      let rotation = drag.target.element.rotation + angle - drag.startAngle;
      if (e.shiftKey) rotation = Math.round(rotation / 15) * 15;
      else if (Math.abs(rotation) < 2) rotation = 0;
      else if (Math.abs(Math.abs(rotation) - 90) < 2) rotation = Math.sign(rotation) * 90;
      else if (Math.abs(Math.abs(rotation) - 180) < 2) rotation = 180;
      rotation = ((((rotation + 180) % 360) + 360) % 360) - 180;
      patch = { rotation: Math.round(rotation) };
    }

    drag.patch = { ...drag.patch, ...patch };
    drag.moved = true;
    setDraft({ id: drag.id, patch: drag.patch as Partial<EditorElement> });
    onPreview(drag.id, drag.patch as Partial<EditorElement>);
  };

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.moved) {
      if (drag.target.kind === "segment") {
        onSegmentCommit(drag.id, drag.patch as Partial<ClipTransform>);
      } else {
        onCommit(drag.id, drag.patch as Partial<EditorElement>);
      }
    }
    dragRef.current = null;
    setDraft(null);
    setGuides({});
    if (rootRef.current?.hasPointerCapture(e.pointerId)) {
      rootRef.current.releasePointerCapture(e.pointerId);
    }
  };

  const onDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!ctx || tool === "text" || tool === "zoom" || tool === "picker" || tool === "keyframe" || tool === "hand") return;
    const p = pointOf(e);
    const hit = elementAtPoint(ctx, visibleElements, core.playhead, frame.w, frame.h, p.x, p.y, clipsById);
    if (hit && (hit.kind === "text" || hit.kind === "caption" || hit.kind === "sticker")) {
      onSelect(hit.id);
      setEditing({ id: hit.id, text: hit.text ?? hit.label });
    } else if (!hit) {
      onPlaceText(p.x / frame.w, p.y / frame.h);
    }
  };

  const corners = useMemo(() => {
    if (!box) return [];
    const rad = (box.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const hw = (box.width / 2) * box.scale * fit.scale;
    const hh = (box.height / 2) * box.scale * fit.scale;
    const cx = fit.left + box.cx * fit.scale;
    const cy = fit.top + box.cy * fit.scale;
    return ([
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ] as const).map(([x, y]) => ({
      x: cx + x * cos - y * sin,
      y: cy + x * sin + y * cos,
    }));
  }, [box, fit]);

  const topEdge = corners.length ? { x: (corners[0].x + corners[1].x) / 2, y: (corners[0].y + corners[1].y) / 2 } : null;
  // Selection frame for the main clip: the program-monitor transform target.
  const clipSelection = useMemo(
    () => (!box && core.selectedId ? clipBox(core, core.playhead, frame.w, frame.h, clipItems) : null),
    [box, core, core.playhead, frame.w, frame.h, clipItems],
  );
  const clipCorners = useMemo(() => {
    if (!clipSelection) return [];
    const rad = (clipSelection.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const hw = (clipSelection.width / 2) * fit.scale;
    const hh = (clipSelection.height / 2) * fit.scale;
    const cx = fit.left + clipSelection.cx * fit.scale;
    const cy = fit.top + clipSelection.cy * fit.scale;
    return ([[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]] as const).map(([x, y]) => ({
      x: cx + x * cos - y * sin,
      y: cy + x * sin + y * cos,
    }));
  }, [clipSelection, fit]);
  const clipTopEdge = clipCorners.length
    ? { x: (clipCorners[0].x + clipCorners[1].x) / 2, y: (clipCorners[0].y + clipCorners[1].y) / 2 }
    : null;
  const clipRotateHandle = clipTopEdge && clipSelection
    ? {
        x: clipTopEdge.x + Math.sin((clipSelection.rotation * Math.PI) / 180) * 24,
        y: clipTopEdge.y - Math.cos((clipSelection.rotation * Math.PI) / 180) * 24,
      }
    : null;
  const clipBase = (boxValue: ClipBox): ClipTransform => ({
    x: (boxValue.cx - frame.w / 2) / frame.w,
    y: (boxValue.cy - frame.h / 2) / frame.h,
    scale: boxValue.scale,
    rotation: boxValue.rotation,
  });
  const rotateHandle = topEdge && box
    ? {
        x: topEdge.x + Math.sin((box.rotation * Math.PI) / 180) * 24,
        y: topEdge.y - Math.cos((box.rotation * Math.PI) / 180) * 24,
      }
    : null;
  const editingElement = editing ? core.elements.find((e) => e.id === editing.id) ?? null : null;
  const editingShown = editingElement
    ? { ...editingElement, ...(draft?.id === editingElement.id ? draft.patch : {}) }
    : null;
  const editingBox = editingShown && ctx
    ? elementBox(ctx, editingShown, core.playhead, frame.w, frame.h, editingShown.clipId ? clipsById.get(editingShown.clipId) : undefined)
    : null;

  const cursor =
    tool === "hand"
      ? "grab"
      : tool === "zoom"
        ? "zoom-in"
        : tool === "text"
          ? "text"
          : tool === "picker" || tool === "crop" || tool === "mask"
            ? "crosshair"
            : tool === "keyframe"
              ? "cell"
              : selected
                ? "default"
                : "crosshair";
  const rulerTicks = Array.from({ length: 11 }, (_, i) => i * 10);

  return (
    <div
      ref={rootRef}
      className={`absolute inset-0 ${dropActive ? "bg-white/10" : ""}`}
      style={{ touchAction: "none", cursor }}
      data-testid="canvas-stage"
      data-tool={tool}
      onPointerDown={onRootPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      onDoubleClick={onDoubleClick}
      onDragOver={(e) => {
        const types = Array.from(e.dataTransfer.types);
        const hasUrl = types.some((type) => ["text/uri-list", "text/html", "text/plain"].includes(type));
        if (!types.includes("Files") && !types.includes("application/x-cue-clip") && !hasUrl) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setDropActive(true);
      }}
      onDragLeave={() => setDropActive(false)}
      onDragEnd={() => setDropActive(false)}
      onDrop={(e) => {
        setDropActive(false);
        const files = Array.from(e.dataTransfer.files ?? []);
        const clipId = e.dataTransfer.getData("application/x-cue-clip");
        const url = files.length || clipId ? null : imageUrlFromTransfer(e.dataTransfer);
        if (!files.length && !clipId && !url) return;
        e.preventDefault();
        // Keep the window-level "add to timeline" handler from also firing.
        e.stopPropagation();
        const p = pointOf(e);
        const x = p.x / frame.w;
        const y = p.y / frame.h;
        if (files.length) onDropFiles(files, x, y);
        else if (clipId) onDropClip(clipId, x, y);
        else if (url) onDropImageUrl(url, x, y);
      }}
    >
      <div className="pointer-events-none absolute" style={frameStyle} aria-hidden>
        {(overlay.grid || overlay.snapToGrid) && (
          <div
            className={`absolute inset-0 ${overlay.grid ? "opacity-30" : "opacity-15"}`}
            style={{
              backgroundImage:
                "linear-gradient(to right, rgba(255,255,255,0.45) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.45) 1px, transparent 1px)",
              backgroundSize: `${(overlay.gridSize ?? 0.05) * 100}% ${(overlay.gridSize ?? 0.05) * 100}%`,
            }}
          />
        )}
        {overlay.safeAreas && (
          <>
            <div className="absolute inset-[5%] border border-dashed border-amber-200/55" />
            <div className="absolute inset-[10%] border border-dashed border-sky-200/55" />
            <span className="absolute left-[11%] top-[10.5%] font-mono text-[8px] text-sky-200/80">title safe</span>
          </>
        )}
        {overlay.rulers && (
          <>
            <div className="absolute inset-x-0 top-0 h-4 border-b border-white/20 bg-black/35">
              {rulerTicks.map((tick) => (
                <span
                  key={`x-${tick}`}
                  className="absolute top-0.5 -translate-x-1/2 font-mono text-[8px] text-white/65"
                  style={{ left: `${tick}%` }}
                >
                  {Math.round((frame.w * tick) / 100)}
                </span>
              ))}
            </div>
            <div className="absolute inset-y-0 left-0 w-7 border-r border-white/20 bg-black/35">
              {rulerTicks.map((tick) => (
                <span
                  key={`y-${tick}`}
                  className="absolute left-0.5 -translate-y-1/2 font-mono text-[8px] text-white/65"
                  style={{ top: `${tick}%` }}
                >
                  {Math.round((frame.h * tick) / 100)}
                </span>
              ))}
            </div>
          </>
        )}
      </div>
      {tool !== "select" && (
        <span className="pointer-events-none absolute left-2 top-2 z-10 rounded bg-black/60 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wide text-white/80" aria-hidden>
          {tool} tool
        </span>
      )}
      {guides.x !== undefined && (
        <span
          className="absolute border-l border-dashed border-sky-300/90"
          style={{
            left: fit.left + guides.x * fit.width,
            top: fit.top,
            height: fit.height,
          }}
        />
      )}
      {guides.y !== undefined && (
        <span
          className="absolute border-t border-dashed border-sky-300/90"
          style={{
            top: fit.top + guides.y * fit.height,
            left: fit.left,
            width: fit.width,
          }}
        />
      )}

      {box && corners.length === 4 && !editing && !hiddenSelection && (
        <>
          <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden>
            <polygon
              points={corners.map((c) => `${c.x},${c.y}`).join(" ")}
              fill="none"
              stroke="rgba(255,255,255,0.95)"
              strokeWidth={1}
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
            {rotateHandle && topEdge && (
              <line
                x1={topEdge.x}
                y1={topEdge.y}
                x2={rotateHandle.x}
                y2={rotateHandle.y}
                stroke="rgba(255,255,255,0.8)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
          <span
            className="pointer-events-none absolute max-w-[160px] truncate bg-white px-1.5 py-0.5 font-mono text-[9px] text-black"
            style={{ left: corners[0].x, top: corners[0].y - 18 }}
          >
            {shown?.label || "Element"}
          </span>
          {!lockedSelection &&
            corners.map((c, i) => (
              <button
                key={i}
                type="button"
                aria-label={`Resize ${shown?.label ?? "element"}`}
                title="Drag to resize"
                className="absolute h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 border border-black bg-white shadow-sm"
                style={{ left: c.x, top: c.y, cursor: i % 2 === 0 ? "nwse-resize" : "nesw-resize" }}
                onPointerDown={(e) => beginDrag(e, shown!, box, "scale")}
              />
            ))}
          {rotateHandle && !lockedSelection && (
            <button
              type="button"
              aria-label={`Rotate ${shown?.label ?? "element"}`}
              title="Drag to rotate · hold Shift for 15° steps"
              className="absolute flex h-[15px] w-[15px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-black bg-white text-[9px] leading-none shadow-sm"
              style={{ left: rotateHandle.x, top: rotateHandle.y, cursor: "grab" }}
              onPointerDown={(e) => beginDrag(e, shown!, box, "rotate")}
            >
              ↻
            </button>
          )}
        </>
      )}

      {clipSelection && clipCorners.length === 4 && !editing && (
        <>
          <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden>
            <polygon
              points={clipCorners.map((c) => `${c.x},${c.y}`).join(" ")}
              fill="none"
              stroke="rgba(125,211,252,0.95)"
              strokeWidth={1}
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
            {clipRotateHandle && clipTopEdge && (
              <line
                x1={clipTopEdge.x}
                y1={clipTopEdge.y}
                x2={clipRotateHandle.x}
                y2={clipRotateHandle.y}
                stroke="rgba(125,211,252,0.8)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
          <span
            className="pointer-events-none absolute max-w-[160px] truncate bg-sky-200 px-1.5 py-0.5 font-mono text-[9px] text-black"
            style={{ left: clipCorners[0].x, top: clipCorners[0].y - 18 }}
          >
            {core.clips.find((c) => c.id === core.segments.find((s) => s.id === core.selectedId)?.clipId)?.name ?? "Clip"}
          </span>
          {clipCorners.map((c, i) => (
            <button
              key={`clip-corner-${i}`}
              type="button"
              aria-label="Resize clip"
              title="Drag to resize the main clip"
              className="absolute h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 border border-black bg-sky-200 shadow-sm"
              style={{ left: c.x, top: c.y, cursor: i % 2 === 0 ? "nwse-resize" : "nesw-resize" }}
              onPointerDown={(e) => beginClipDrag(e, core.selectedId as string, clipSelection, clipBase(clipSelection), "scale")}
            />
          ))}
          {clipRotateHandle && (
            <button
              type="button"
              aria-label="Rotate clip"
              title="Drag to rotate the main clip · hold Shift for 15° steps"
              className="absolute flex h-[15px] w-[15px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-black bg-sky-200 text-[9px] leading-none shadow-sm"
              style={{ left: clipRotateHandle.x, top: clipRotateHandle.y, cursor: "grab" }}
              onPointerDown={(e) => beginClipDrag(e, core.selectedId as string, clipSelection, clipBase(clipSelection), "rotate")}
            >
              ↻
            </button>
          )}
        </>
      )}

      {editing && editingElement && editingBox && (
        <textarea
          autoFocus
          value={editing.text}
          rows={1}
          aria-label="Edit text on canvas"
          className="absolute z-10 resize-none border border-white bg-black/60 p-0 text-center text-white outline-none"
          style={{
            left: fit.left + editingBox.cx * fit.scale,
            top: fit.top + editingBox.cy * fit.scale,
            width: Math.max(80, editingBox.width * editingBox.scale * fit.scale),
            height: Math.max(28, editingBox.height * editingBox.scale * fit.scale),
            transform: `translate(-50%, -50%) rotate(${editingElement.rotation}deg)`,
            fontSize: Math.max(11, (editingElement.fontSize ?? 0.08) * frame.h * fit.scale * editingBox.scale),
            fontFamily:
              editingElement.font === "serif"
                ? 'Georgia, "Times New Roman", serif'
                : editingElement.font === "mono"
                  ? "ui-monospace, monospace"
                  : "ui-sans-serif, system-ui, sans-serif",
            fontWeight: editingElement.bold ? 700 : 500,
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onChange={(e) => {
            const text = e.target.value;
            setEditing({ ...editing, text });
            setDraft({ id: editing.id, patch: { text } });
            onPreview(editing.id, { text });
          }}
          onBlur={() => {
            const original = editingElement?.text ?? editingElement?.label ?? "";
            if (editing.text !== original) onCommit(editing.id, { text: editing.text });
            setDraft(null);
            setEditing(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              onCancelPreview();
              setDraft(null);
              setEditing(null);
            } else if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.blur();
            }
            e.stopPropagation();
          }}
        />
      )}

      {!selected && !dropActive && (
        <span className="pointer-events-none absolute bottom-2 right-3 hidden font-mono text-[9px] text-white/50 sm:inline">
          Double-click to add text · drop files, media or web images here to place
        </span>
      )}
      {dropActive && (
        <span className="pointer-events-none absolute inset-3 flex items-center justify-center border-2 border-dashed border-white/80 font-mono text-[11px] text-white">
          Drop to place here on the frame
        </span>
      )}
    </div>
  );
}
