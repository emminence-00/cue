"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  forwardRef,
  useImperativeHandle,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import {
  ChevronDown,
  Copy,
  Diamond,
  Eye,
  EyeOff,
  Film,
  Hand,
  Headphones,
  Layers,
  Lock,
  Magnet,
  MapPin,
  Minus,
  MousePointer2,
  Music2,
  Plus,
  Scissors,
  ZoomIn,
  Trash2,
  Type,
  Unlock,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { fmtTime, uid, type TimelineItem, type QClip } from "@/lib/quick";
import { MIN_CLIP, MIN_ELEMENT } from "@/lib/editor/constants";
import { waveformPeaks } from "@/lib/editor/render";
import { makeAudioLayer, makeTextElement } from "@/lib/editor/factories";
import { trackKindForElement } from "@/lib/editor/types";
import type { EditorTool } from "@/lib/editor/prefs";
import type { AudioLayer, EditorAction, EditorCore, EditorElement, Keyframe, Track } from "@/lib/editor/types";

type Target =
  | { kind: "segment"; id: string }
  | { kind: "element"; id: string }
  | { kind: "audio"; id: string };

type Lane = {
  id: string;
  label: string;
  kind: Track["kind"];
  height: number;
  builtIn?: boolean;
  hidden?: boolean;
};

type DragState = {
  target: Target;
  mode: "move" | "trim-in" | "trim-out";
  startX: number;
  start: number;
  duration: number;
  sourceIn: number;
  sourceOut: number;
  moved: boolean;
  delta?: number;
};

export interface TimelineHandle {
  /** Move the visible playhead without a React re-render (used during playback). */
  setPlayhead: (time: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomFit: () => void;
}

interface TimelineProps {
  core: EditorCore;
  items: TimelineItem[];
  total: number;
  onAction: (action: EditorAction) => void;
  onSeek: (time: number) => void;
  onSelectElement: (id: string | null) => void;
  onAddElement: (element: EditorElement) => void;
  onAddAudio: (layer: AudioLayer) => void;
  onAddOverlay: (clipId: string, start: number, trackId?: string) => void;
  onInsertSegment: (clipId: string, beforeId: string | null) => void;
  onNotice: (message: string) => void;
  /** Active editing tool — blade and marker modes change ruler/clip interactions. */
  tool?: EditorTool;
  /** Called by the visible tool switcher so keyboard and pointer tools stay in sync. */
  onToolChange?: (tool: EditorTool) => void;
  /** Master snapping switch from editor preferences. */
  snapping?: boolean;
  /** Snapping tolerance in screen pixels. */
  snapThreshold?: number;
  showSnapGuides?: boolean;
  minZoom?: number;
  maxZoom?: number;
  autoScroll?: boolean;
  /** Optional shared playhead clock; the imperative handle remains the paint path. */
  playheadRef?: RefObject<number>;
}

// Keep the five built-in tracks (V2, V1, T1, A1, A2) visible without
// vertical scrolling at the default timeline panel height.
const LANE_HEIGHT = 40;
const TEXT_LANE_HEIGHT = 38;
const RULER_HEIGHT = 30;
// Audio lanes need room for hide/lock/mute/solo plus the track label. The
// 28px controls make the audio header wider than the other track headers.
const LEFT_GUTTER = 180;
const PAD = 16;
const MIN_ZOOM = 12;
const MAX_ZOOM = 320;

function timeTicks(pxPerSec: number, width: number): { t: number; major: boolean }[] {
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120];
  const step = steps.find((s) => s * pxPerSec >= 64) ?? 120;
  const out: { t: number; major: boolean }[] = [];
  const count = Math.ceil(width / pxPerSec / step) + 1;
  for (let i = 0; i <= count; i++) {
    out.push({ t: i * step, major: true });
    if (step >= 2) out.push({ t: i * step + step / 2, major: false });
  }
  return out.filter((tick) => tick.t * pxPerSec <= width + 10);
}

const TOOL_SWITCH: { id: EditorTool; label: string; icon: typeof MousePointer2; hint: string }[] = [
  { id: "select", label: "Select tool", icon: MousePointer2, hint: "V · select and move clips" },
  { id: "blade", label: "Blade tool", icon: Scissors, hint: "B · click a clip to split it" },
  { id: "hand", label: "Hand tool", icon: Hand, hint: "H · drag to pan the timeline" },
  { id: "zoom", label: "Zoom tool", icon: ZoomIn, hint: "Z · click the ruler to zoom in" },
  { id: "marker", label: "Marker tool", icon: MapPin, hint: "M · click the ruler to add a marker" },
];

const EditorTimeline = forwardRef<TimelineHandle, TimelineProps>(function EditorTimeline({
  core,
  items,
  total,
  onAction,
  onSeek,
  onSelectElement,
  onAddElement,
  onAddAudio,
  onAddOverlay,
  onInsertSegment,
  onNotice,
  tool = "select",
  onToolChange,
  snapping = true,
  snapThreshold = 8,
  showSnapGuides = true,
  minZoom = MIN_ZOOM,
  maxZoom = MAX_ZOOM,
  autoScroll = true,
  playheadRef: clockRef,
}, ref) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const playheadElRef = useRef<HTMLDivElement>(null);
  const playheadHeadRef = useRef<HTMLSpanElement>(null);
  const rulerElRef = useRef<HTMLDivElement>(null);
  const footerTimeRef = useRef<HTMLSpanElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const panRef = useRef<{ x: number; left: number } | null>(null);
  const scrubRef = useRef(false);
  const layersRef = useRef<HTMLDivElement>(null);
  const layersTriggerRef = useRef<HTMLButtonElement>(null);
  const zoomRef = useRef(52);
  const zoomAnchorRef = useRef<{ time: number; clientX: number } | null>(null);
  const zoomAnnounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [zoom, setZoom] = useState(52);
  const [snap, setSnap] = useState(true);
  const [viewport, setViewport] = useState(900);
  const [dragDelta, setDragDelta] = useState(0);
  const [dragId, setDragId] = useState<string | null>(null);
  const [context, setContext] = useState<{ x: number; y: number; target: Target } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const [layersOpen, setLayersOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addMenuPos, setAddMenuPos] = useState<{ top: number; right: number }>({ top: 0, right: 0 });
  const addTriggerRef = useRef<HTMLButtonElement>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const [announcement, setAnnouncement] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const renameDoneRef = useRef<string | null>(null);
  const [editingMarker, setEditingMarker] = useState<{ id: string; label: string } | null>(null);
  const [snapGuide, setSnapGuide] = useState<number | null>(null);
  const rangeDragRef = useRef<"in" | "out" | null>(null);
  const [rangeHover, setRangeHover] = useState<"in" | "out" | null>(null);
  const tracksAreaRef = useRef<HTMLDivElement>(null);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const marqueeRef = useRef<{ x1: number; y1: number; y2: number; additive: boolean } | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => setSnap(snapping), [snapping]);

  const clips = useMemo(() => new Map(core.clips.map((c) => [c.id, c])), [core.clips]);
  const contentWidth = Math.max(viewport - LEFT_GUTTER, total * zoom + PAD * 2 + 40);
  const xFor = useCallback((t: number) => PAD + t * zoom, [zoom]);
  const tFor = useCallback(
    (x: number) => Math.max(0, (x - PAD) / zoom),
    [zoom],
  );
  const currentTime = useCallback(
    () => clockRef?.current ?? core.playhead,
    [clockRef, core.playhead],
  );

  const elementTrackId = useCallback(
    (el: EditorElement) => {
      if (el.trackId && core.tracks.some((t) => t.id === el.trackId)) return el.trackId;
      return core.tracks.find((t) => t.kind === trackKindForElement(el.kind))?.id ?? "";
    },
    [core.tracks],
  );

  const audioTrackId = useCallback(
    (a: AudioLayer) => {
      if (a.trackId && core.tracks.some((t) => t.id === a.trackId)) return a.trackId;
      return (
        core.tracks.find((t) => t.kind === "audio" && t.label === `A${a.lane}`)?.id ??
        core.tracks.find((t) => t.kind === "audio")?.id ??
        ""
      );
    },
    [core.tracks],
  );

  // Older saved edits can reference lanes that are no longer in the track list.
  const tracks = useMemo(() => {
    const list: Track[] = [...core.tracks];
    const ids = new Set(list.map((t) => t.id));
    const addMissing = (id: string, kind: Track["kind"], prefix: string) => {
      if (!id || ids.has(id)) return;
      ids.add(id);
      const number = list.filter((t) => t.kind === kind).length + 1;
      list.push({ id, kind, label: `${prefix}${number}` });
    };
    for (const el of core.elements) {
      if (el.trackId) {
        const kind = trackKindForElement(el.kind);
        addMissing(el.trackId, kind, kind === "text" ? "T" : "V");
      }
    }
    for (const a of core.audioLayers) addMissing(a.trackId ?? "", "audio", "A");
    return list;
  }, [core.tracks, core.elements, core.audioLayers]);

  const announce = useCallback((message: string) => setAnnouncement(message), []);

  // Debounce zoom announcements so a wheel gesture does not flood a screen reader.
  const announceZoom = useCallback(
    (value: number) => {
      if (zoomAnnounceRef.current) clearTimeout(zoomAnnounceRef.current);
      zoomAnnounceRef.current = setTimeout(
        () => announce(`Timeline zoom ${value} pixels per second`),
        200,
      );
    },
    [announce],
  );
  useEffect(
    () => () => {
      if (zoomAnnounceRef.current) clearTimeout(zoomAnnounceRef.current);
    },
    [],
  );

  /** Zoom around a viewport X position (or the viewport centre when omitted). */
  const applyZoom = useCallback(
    (next: number, clientX?: number) => {
      const clamped = Math.max(minZoom, Math.min(maxZoom, Math.round(next)));
      const node = scrollRef.current;
      const previous = zoomRef.current;
      if (node && clamped !== previous) {
        const rect = node.getBoundingClientRect();
        const x =
          clientX == null
            ? node.clientWidth / 2
            : Math.max(0, Math.min(node.clientWidth, clientX - rect.left));
        zoomAnchorRef.current = {
          time: (node.scrollLeft + x - PAD) / previous,
          clientX: x,
        };
      }
      zoomRef.current = clamped;
      setZoom(clamped);
      if (clamped !== previous) announceZoom(clamped);
    },
    [announceZoom, minZoom, maxZoom],
  );
  const zoomIn = useCallback(() => applyZoom(zoomRef.current * 1.3), [applyZoom]);
  const zoomOut = useCallback(() => applyZoom(zoomRef.current / 1.3), [applyZoom]);
  const zoomFit = useCallback(
    () => applyZoom((viewport - LEFT_GUTTER - 40) / Math.max(total, 4)),
    [applyZoom, viewport, total],
  );

  // Keep the time under the zoom anchor (pointer or viewport centre) fixed.
  useLayoutEffect(() => {
    const node = scrollRef.current;
    const anchor = zoomAnchorRef.current;
    if (!node || !anchor) return;
    node.scrollLeft = Math.max(0, PAD + anchor.time * zoom - anchor.clientX);
    zoomAnchorRef.current = null;
  }, [zoom]);

  /**
   * Wheel over the timeline zooms around the pointer — the gesture editors expect.
   * Shift+wheel pans horizontally, Alt+wheel scrolls through tracks, and
   * Ctrl/⌘+wheel (trackpad pinch) zooms with a slightly stronger response.
   */
  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const onWheel = (e: WheelEvent) => {
      const pinch = e.ctrlKey || e.metaKey;
      if (e.shiftKey && !pinch && !e.altKey) {
        e.preventDefault();
        node.scrollLeft += e.deltaY;
        return;
      }
      if (e.altKey && !pinch) {
        const scroller = node.parentElement;
        if (scroller) {
          e.preventDefault();
          scroller.scrollTop += e.deltaY;
        }
        return;
      }
      if (!pinch && e.deltaX && !e.deltaY) return; // native horizontal trackpad pan
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? node.clientHeight : 1;
      const factor = Math.exp(-e.deltaY * unit * (pinch ? 0.0025 : 0.0018));
      applyZoom(zoomRef.current * factor, e.clientX);
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [applyZoom]);

  const closeLayers = useCallback(() => {
    setLayersOpen(false);
    setRenamingId(null);
    layersTriggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (layersOpen) layersRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [layersOpen]);

  // A context menu is a focusable widget: move focus into it as soon as it opens.
  useEffect(() => {
    if (!context) return;
    const frame = requestAnimationFrame(() => {
      contextMenuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [context]);

  // Move focus into the add-layer menu so it can be used entirely by keyboard.
  useEffect(() => {
    if (!addOpen) return;
    const frame = requestAnimationFrame(() => {
      addMenuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [addOpen]);

  const addTrack = (kind: Exclude<Track["kind"], "main">) => {
    onAction({ type: "addTrack", kind });
    const name = kind === "video" ? "Video overlay" : kind === "text" ? "Text" : "Audio";
    announce(`${name} track added`);
    onNotice(`${name} track added — drop media onto it.`);
  };

  const toggleAdd = () => {
    if (addOpen) {
      setAddOpen(false);
      return;
    }
    const rect = addTriggerRef.current?.getBoundingClientRect();
    if (rect) setAddMenuPos({ top: rect.bottom + 4, right: window.innerWidth - rect.right });
    setAddOpen(true);
  };

  const removeTrack = (track: Track) => {
    onAction({ type: "removeTrack", id: track.id });
    announce(`${track.label} track removed`);
    onNotice(`${track.label} removed — its content moved to the default lane.`);
  };

  const startRename = (track: Track) => {
    renameDoneRef.current = null;
    setRenamingId(track.id);
    setRenameValue(track.label);
  };

  const cancelRename = () => {
    renameDoneRef.current = renamingId;
    setRenamingId(null);
  };

  const commitRename = (track: Track) => {
    if (renameDoneRef.current === track.id) return;
    renameDoneRef.current = track.id;
    setRenamingId(null);
    const label = renameValue.trim().slice(0, 6).toUpperCase();
    if (label && label !== track.label) {
      onAction({ type: "renameTrack", id: track.id, label });
      announce(`Track renamed ${label}`);
    }
  };

  useImperativeHandle(
    ref,
    () => ({
      setPlayhead(time) {
        const x = xFor(time);
        if (playheadElRef.current) playheadElRef.current.style.left = `${x}px`;
        if (playheadHeadRef.current) playheadHeadRef.current.style.left = `${x}px`;
        if (footerTimeRef.current) {
          footerTimeRef.current.textContent = `${fmtTime(time)} / ${fmtTime(total)}`;
        }
        const node = scrollRef.current;
        if (autoScroll && node) {
          const left = node.scrollLeft;
          const right = left + node.clientWidth;
          if (x < left + 48 || x > right - 80) {
            node.scrollLeft = Math.max(0, x - node.clientWidth * 0.25);
          }
        }
      },
      zoomIn,
      zoomOut,
      zoomFit,
    }),
    [xFor, total, autoScroll, zoomIn, zoomOut, zoomFit],
  );

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const update = () => setViewport(node.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const close = (e: Event) => {
      setContext(null);
      const target = e.target as Node;
      const inLayers = layersRef.current?.contains(target);
      const inAdd = addMenuRef.current?.contains(target);
      if (e instanceof KeyboardEvent) {
        if (e.key === "Escape") {
          if (addOpen) {
            setAddOpen(false);
            addTriggerRef.current?.focus();
          }
          if (inLayers) {
            setLayersOpen(false);
            setRenamingId(null);
            layersTriggerRef.current?.focus();
          }
        }
        return;
      }
      if (e instanceof PointerEvent) {
        if (!inLayers && !layersTriggerRef.current?.contains(target)) {
          setLayersOpen(false);
          setRenamingId(null);
        }
        if (!inAdd && !addTriggerRef.current?.contains(target)) setAddOpen(false);
      }
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", close);
    };
  }, [addOpen]);

  const boundaries = useMemo(() => {
    const times: number[] = [currentTime(), 0, total];
    for (const i of items) {
      times.push(i.start, i.end);
    }
    for (const e of core.elements) {
      times.push(e.start, e.start + e.duration);
    }
    for (const a of core.audioLayers) {
      times.push(a.start, a.start + a.duration);
    }
    for (const marker of core.markers) times.push(marker.time);
    for (const keyframe of core.keyframes) times.push(keyframe.time);
    if (core.inPoint !== null) times.push(core.inPoint);
    if (core.outPoint !== null) times.push(core.outPoint);
    return times;
  }, [items, core.elements, core.audioLayers, core.keyframes, core.markers, core.inPoint, core.outPoint, total, currentTime]);

  const snapTime = useCallback(
    (time: number) => {
      if (!snap) return time;
      const tolerance = snapThreshold / zoom;
      let best = time;
      let guide: number | null = null;
      let distance = tolerance;
      for (const boundary of boundaries) {
        const d = Math.abs(boundary - time);
        if (d < distance) {
          best = boundary;
          guide = boundary;
          distance = d;
        }
      }
      setSnapGuide(showSnapGuides ? guide : null);
      return Math.max(0, best);
    },
    [snap, zoom, boundaries, showSnapGuides],
  );

  const isSelected = (target: Target) => {
    if (target.kind === "segment") {
      return core.selectedId === target.id || core.multiSelectedIds.includes(target.id);
    }
    if (target.kind === "element") return core.selectedElementId === target.id;
    return core.selectedAudioId === target.id;
  };

  const selectTarget = (target: Target, additive: boolean) => {
    if (additive && target.kind === "segment") {
      const current = core.multiSelectedIds.length
        ? core.multiSelectedIds
        : core.selectedId
          ? [core.selectedId]
          : [];
      const ids = current.includes(target.id)
        ? current.filter((id) => id !== target.id)
        : [...current, target.id];
      onAction({ type: "selectMany", ids });
      return;
    }
    if (target.kind === "segment") onAction({ type: "select", id: target.id });
    else if (target.kind === "element") onSelectElement(target.id);
    else onAction({ type: "selectAudio", id: target.id });
  };

  const beginDrag = (
    e: ReactPointerEvent,
    target: Target,
    mode: DragState["mode"],
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setContext(null);
    if (tool === "blade") {
      if (target.kind === "segment") {
        const rect = scrollRef.current?.getBoundingClientRect();
        if (rect) {
          const scrolled = scrollRef.current?.scrollLeft ?? 0;
          const time = Math.max(0, snapTime(tFor(e.clientX - rect.left + scrolled - PAD)));
          onAction({ type: "split", at: time });
          announce(`Split at ${fmtTime(time)}`);
          onNotice(`Split at ${fmtTime(time)}`);
        }
      } else {
        onNotice("The blade tool only cuts clips on the main timeline.");
      }
      return;
    }
    if (isLocked(target)) {
      onNotice("That track is locked. Unlock it before editing.");
      return;
    }
    if (tool === "split" && target.kind === "segment") {
      onAction({ type: "split", at: Math.max(0, currentTime()) });
      announce("Split at playhead");
      return;
    }
    if (tool === "ripple" && target.kind === "segment") {
      onAction({ type: "rippleDelete", id: target.id });
      announce("Ripple deleted clip");
      onNotice("Clip removed and the timeline closed the gap");
      return;
    }
    if (tool === "slide" && target.kind === "segment") {
      onAction({ type: "slideEdit", id: target.id, delta: e.shiftKey ? -1 : 1 });
      announce("Clip slid one position");
      return;
    }
    selectTarget(target, e.shiftKey || e.metaKey || e.ctrlKey);

    let start = 0;
    let duration = 0;
    let sourceIn = 0;
    let sourceOut = 0;
    if (target.kind === "segment") {
      const item = items.find((i) => i.seg.id === target.id);
      if (!item) return;
      start = item.start;
      duration = item.duration;
      sourceIn = item.seg.in;
      sourceOut = item.seg.out;
    } else if (target.kind === "element") {
      const el = core.elements.find((x) => x.id === target.id);
      if (!el) return;
      start = el.start;
      duration = el.duration;
    } else {
      const layer = core.audioLayers.find((x) => x.id === target.id);
      if (!layer) return;
      start = layer.start;
      duration = layer.duration;
      sourceIn = layer.sourceIn;
    }
    dragRef.current = {
      target,
      mode,
      startX: e.clientX,
      start,
      duration,
      sourceIn,
      sourceOut,
      moved: false,
      delta: 0,
    };
    setDragDelta(0);
    setDragId(target.id);
  };

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const delta = (e.clientX - drag.startX) / zoom;
      if (Math.abs(e.clientX - drag.startX) > 2) drag.moved = true;
      drag.delta = delta;
      setDragDelta(delta);
    };
    const end = () => {
      const drag = dragRef.current;
      dragRef.current = null;
      setDragDelta(0);
      setDragId(null);
      if (!drag || !drag.moved) return;
      const delta = drag.delta ?? 0;
      const { target, mode } = drag;
      if (target.kind === "segment" && tool === "roll") {
        onAction({ type: "rollEdit", id: target.id, delta });
        announce(`Roll edit ${delta >= 0 ? "+" : ""}${delta.toFixed(2)}s`);
        return;
      }
      if (target.kind === "segment" && tool === "slip") {
        onAction({ type: "slipEdit", id: target.id, delta });
        announce(`Slip edit ${delta >= 0 ? "+" : ""}${delta.toFixed(2)}s`);
        return;
      }
      if (mode === "move") {
        if (target.kind === "element") {
          onAction({ type: "moveElement", id: target.id, start: snapTime(drag.start + delta) });
        } else if (target.kind === "audio") {
          onAction({ type: "moveAudioLayer", id: target.id, start: snapTime(drag.start + delta) });
        } else {
          const targetTime = snapTime(drag.start + delta);
          const destination = [...items]
            .sort((a, b) => a.start - b.start)
            .find((i) => i.seg.id !== target.id && targetTime < i.start + i.duration / 2);
          if (destination) onAction({ type: "reorder", fromId: target.id, toId: destination.seg.id });
          else onAction({ type: "reorder", fromId: target.id, toId: items[items.length - 1]?.seg.id ?? target.id });
        }
      } else if (mode === "trim-in") {
        if (target.kind === "segment") {
          const speed = core.segments.find((s) => s.id === target.id)?.fx?.speed ?? 1;
          onAction({
            type: "trim",
            id: target.id,
            in: Math.max(0, Math.min(drag.sourceOut - MIN_CLIP, drag.sourceIn + delta * speed)),
          });
        } else if (target.kind === "element") {
          const newStart = snapTime(drag.start + delta);
          onAction({
            type: "trimElement",
            id: target.id,
            start: Math.min(newStart, drag.start + drag.duration - MIN_ELEMENT),
            duration: drag.duration - (Math.min(newStart, drag.start + drag.duration - MIN_ELEMENT) - drag.start),
          });
        } else {
          const newStart = snapTime(drag.start + delta);
          onAction({
            type: "trimAudioLayer",
            id: target.id,
            start: Math.min(newStart, drag.start + drag.duration - MIN_ELEMENT),
            duration: drag.duration - (Math.min(newStart, drag.start + drag.duration - MIN_ELEMENT) - drag.start),
          });
        }
      } else if (mode === "trim-out") {
        if (target.kind === "segment") {
          const speed = core.segments.find((s) => s.id === target.id)?.fx?.speed ?? 1;
          onAction({
            type: "trim",
            id: target.id,
            out: Math.min(drag.sourceOut + delta * speed, drag.sourceIn + (drag.duration + 30) * speed),
          });
        } else if (target.kind === "element") {
          const end = snapTime(drag.start + drag.duration + delta);
          onAction({ type: "trimElement", id: target.id, start: drag.start, duration: Math.max(MIN_ELEMENT, end - drag.start) });
        } else {
          const end = snapTime(drag.start + drag.duration + delta);
          onAction({ type: "trimAudioLayer", id: target.id, start: drag.start, duration: Math.max(MIN_ELEMENT, end - drag.start) });
        }
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
    };
  }, [zoom, snapTime, items, core.segments, onAction, tool, announce, onNotice]);

  // Rubber-band selection across the track lanes. Clicking and dragging on an
  // empty part of a lane selects everything the rectangle touches; holding
  // Shift adds to the current selection instead of replacing it.
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const active = marqueeRef.current;
      if (!active) return;
      active.y2 = e.clientY;
      setMarquee({ x1: active.x1, y1: active.y1, x2: e.clientX, y2: e.clientY });
    };
    const end = (e: PointerEvent) => {
      const active = marqueeRef.current;
      if (!active) return;
      marqueeRef.current = null;
      setMarquee(null);
      if (Math.abs(e.clientX - active.x1) < 4 && Math.abs(e.clientY - active.y1) < 4) return;
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);

      const area = tracksAreaRef.current;
      if (!area) return;
      const rect = area.getBoundingClientRect();
      const from = tFor(Math.min(active.x1, e.clientX) - rect.left);
      const to = tFor(Math.max(active.x1, e.clientX) - rect.left);
      const top = Math.min(active.y1, e.clientY);
      const bottom = Math.max(active.y1, active.y2, e.clientY);
      const touched = lanes.filter((lane) => {
        if (lane.hidden) return false;
        const node = area.querySelector(`[data-lane-id="${lane.id}"]`);
        const laneRect = node?.getBoundingClientRect();
        return Boolean(laneRect && laneRect.bottom >= top && laneRect.top <= bottom);
      });
      const overlaps = (start: number, duration: number) => start < to && start + duration > from;
      const ids: string[] = [];
      for (const lane of touched) {
        if (lane.kind === "main") {
          for (const item of items) if (overlaps(item.start, item.duration)) ids.push(item.seg.id);
        } else if (lane.kind === "audio") {
          for (const layer of audioOn(lane)) if (overlaps(layer.start, layer.duration)) ids.push(layer.id);
        } else {
          for (const el of elementsOn(lane)) if (overlaps(el.start, el.duration)) ids.push(el.id);
        }
      }
      const next = active.additive ? [...new Set([...core.multiSelectedIds, ...ids])] : ids;
      onAction({ type: "selectMany", ids: next });
      announce(next.length ? `${next.length} timeline items selected` : "Nothing selected in that area");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
    };
  }, [tFor, core.tracks, items, core.elements, core.audioLayers, core.multiSelectedIds, onAction, announce]);

  const onScrub = (e: ReactPointerEvent) => {
    const rect = scrollRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = e.clientX - rect.left + (scrollRef.current?.scrollLeft ?? 0) - PAD;
    onSeek(snapTime(tFor(x)));
  };

  const handleLaneDrop = (e: React.DragEvent, lane: Lane) => {
    e.preventDefault();
    const clipId = e.dataTransfer.getData("application/x-cue-clip");
    const group = e.dataTransfer.getData("application/x-cue-clips");
    let groupedIds: string[] = [];
    if (group) {
      try {
        const parsed: unknown = JSON.parse(group);
        if (Array.isArray(parsed)) groupedIds = parsed.filter((id): id is string => typeof id === "string");
      } catch {
        groupedIds = [];
      }
    }
    const clipIds = groupedIds.length ? groupedIds : clipId ? [clipId] : [];
    const clip = clips.get(clipIds[0] ?? "");
    if (!clip) return;
    const rect = e.currentTarget.getBoundingClientRect();
    // The lane rectangle already starts at the content origin; PAD is part of
    // that content. Subtracting it again used to drop clips about 16px early.
    const at = snapTime(tFor(e.clientX - rect.left));
    const laneNumber = Number(lane.label.slice(1)) || 1;
    if (groupedIds.length > 1 && lane.kind === "main") {
      const before = items.find((i) => at < i.start + i.duration / 2)?.seg.id ?? null;
      onAction({ type: "insertSegments", clipIds: groupedIds, beforeId: before });
      announce(`${groupedIds.length} clips added to ${lane.label}`);
      return;
    }
    if (groupedIds.length > 1 && lane.kind === "audio") {
      const actions: EditorAction[] = groupedIds
        .filter((id) => clips.get(id)?.kind === "audio")
        .map((id) => ({
          type: "addAudioLayer" as const,
          layer: { ...makeAudioLayer(id, at, Math.min(clips.get(id)?.duration ?? 5, 30), laneNumber), trackId: lane.id },
        }));
      if (actions.length) onAction({ type: "batch", actions });
      announce(`${actions.length} audio clips added to ${lane.label}`);
      return;
    }
    if (lane.kind === "audio") {
      if (clip.kind !== "audio") {
        onNotice("Only audio files can be dropped on an audio lane.");
        return;
      }
      onAddAudio({
        ...makeAudioLayer(clipId, at, Math.min(clip.duration, 30), laneNumber),
        trackId: lane.id,
      });
    } else if (lane.kind === "text") {
      if (clip.kind === "image") {
        onAddOverlay(clipId, at, lane.id);
      } else {
        onAddElement({ ...makeTextElement(clip.name, at), trackId: lane.id });
      }
    } else if (lane.kind === "video") {
      if (clip.kind === "audio") {
        onNotice("Audio cannot be placed on a video lane.");
        return;
      }
      onAddOverlay(clipId, at, lane.id);
    } else {
      if (clip.kind === "audio") {
        onAddAudio(makeAudioLayer(clipId, at, Math.min(clip.duration, 30), 1));
      } else {
        const before = items.find((i) => at < i.start + i.duration / 2)?.seg.id ?? null;
        onInsertSegment(clipId, before);
      }
    }
    announce(`${clip.name} added to ${lane.label}`);
  };

  const contextItem = context
    ? context.target.kind === "segment"
      ? items.find((i) => i.seg.id === context.target.id)
      : null
    : null;
  const contextTargetValid = context
    ? context.target.kind === "element"
      ? core.elements.some((e) => e.id === context.target.id)
      : context.target.kind === "audio"
        ? core.audioLayers.some((a) => a.id === context.target.id)
        : Boolean(contextItem)
    : false;

  const offsetFor = (id: string) => (dragId === id ? dragDelta * zoom : 0);

  const splitAtPlayhead = () => onAction({ type: "split", at: currentTime() });

  /** Alt + arrow moves a focused clip one step earlier/later without a mouse. */
  const nudgeTarget = (target: Target, dir: -1 | 1, label: string) => {
    if (target.kind === "element") {
      const el = core.elements.find((x) => x.id === target.id);
      if (el) {
        // Keyboard nudges are deliberately unsnapped so a small step is always visible.
        onAction({ type: "moveElement", id: el.id, start: Math.max(0, Math.round((el.start + dir * 0.1) * 100) / 100) });
      }
    } else if (target.kind === "audio") {
      const layer = core.audioLayers.find((x) => x.id === target.id);
      if (layer) {
        onAction({ type: "moveAudioLayer", id: layer.id, start: Math.max(0, Math.round((layer.start + dir * 0.1) * 100) / 100) });
      }
    } else {
      const ordered = [...items].sort((a, b) => a.start - b.start);
      const index = ordered.findIndex((i) => i.seg.id === target.id);
      const neighbour = ordered[index + dir];
      if (neighbour) onAction({ type: "reorder", fromId: target.id, toId: neighbour.seg.id });
    }
    announce(`${label} moved ${dir < 0 ? "earlier" : "later"}`);
  };

  const removeTarget = (target: Target) => {
    if (target.kind === "segment") onAction({ type: "remove", id: target.id });
    else if (target.kind === "element") onAction({ type: "removeElement", id: target.id });
    else onAction({ type: "removeAudioLayer", id: target.id });
  };
  const duplicateTarget = (target: Target) => {
    if (target.kind === "segment") onAction({ type: "duplicate", id: target.id });
    else if (target.kind === "element") {
      const el = core.elements.find((x) => x.id === target.id);
      if (el) onAddElement({ ...el, id: `el_${Date.now().toString(36)}`, start: el.start + el.duration });
    } else {
      const layer = core.audioLayers.find((x) => x.id === target.id);
      if (layer) onAddAudio({ ...layer, id: `audio_${Date.now().toString(36)}`, start: layer.start + layer.duration });
    }
  };

  const addMarkerAtPlayhead = () => {
    const time = Math.max(0, currentTime());
    onAction({
      type: "addMarker",
      marker: { id: uid("mk"), time, label: `Marker ${core.markers.length + 1}` },
    });
    announce(`Marker added at ${fmtTime(time)}`);
  };

  const setRangePoint = (which: "in" | "out") => {
    const time = Math.max(0, currentTime());
    onAction({ type: "setRange", [which]: time });
    announce(`${which === "in" ? "Play-in" : "Play-out"} set at ${fmtTime(time)}`);
  };

  const toggleTrackProp = (track: Track, key: "hidden" | "locked" | "muted" | "solo") => {
    onAction({ type: "setTrackProps", id: track.id, patch: { [key]: !track[key] } });
    announce(`${track.label} ${key} ${track[key] ? "off" : "on"}`);
  };

  const isLocked = (target: Target) => {
    if (target.kind === "segment") return core.tracks.find((t) => t.kind === "main")?.locked ?? false;
    if (target.kind === "element") {
      const el = core.elements.find((x) => x.id === target.id);
      return Boolean(el?.locked || core.tracks.find((t) => t.id === elementTrackId(el ?? ({} as EditorElement)))?.locked);
    }
    const layer = core.audioLayers.find((x) => x.id === target.id);
    return Boolean(layer?.locked || core.tracks.find((t) => t.id === audioTrackId(layer ?? ({} as AudioLayer)))?.locked);
  };

  const addKeyframeForSelection = () => {
    const time = Math.max(0, currentTime());
    if (core.selectedId) {
      const segment = core.segments.find((s) => s.id === core.selectedId);
      if (!segment) return;
      onAction({
        type: "addKeyframe",
        keyframe: {
          id: uid("kf"),
          targetId: segment.id,
          property: "opacity",
          time,
          value: segment.fx?.opacity ?? 1,
          interpolation: "linear",
        },
      });
    } else if (core.selectedElementId) {
      const element = core.elements.find((e) => e.id === core.selectedElementId);
      if (!element) return;
      onAction({
        type: "addKeyframe",
        keyframe: {
          id: uid("kf"),
          targetId: element.id,
          property: "opacity",
          time,
          value: element.opacity,
          interpolation: "linear",
        },
      });
    } else if (core.selectedAudioId) {
      const layer = core.audioLayers.find((a) => a.id === core.selectedAudioId);
      if (!layer) return;
      onAction({
        type: "addKeyframe",
        keyframe: {
          id: uid("kf"),
          targetId: layer.id,
          property: "volume",
          time,
          value: layer.volume,
          interpolation: "linear",
        },
      });
    } else {
      onNotice("Select a clip, element or audio layer to add a keyframe.");
      return;
    }
    announce(`Keyframe added at ${fmtTime(time)}`);
  };

  const commitMarkerLabel = () => {
    if (!editingMarker) return;
    const label = editingMarker.label.trim() || "Marker";
    onAction({ type: "updateMarker", id: editingMarker.id, patch: { label } });
    announce(`Marker renamed ${label}`);
    setEditingMarker(null);
  };

  const keyframesFor = (id: string) => core.keyframes.filter((k) => k.targetId === id);

  const lanes: Lane[] = tracks.map((track) => ({
    id: track.id,
    label: track.label,
    kind: track.kind,
    builtIn: track.builtIn,
    hidden: track.hidden,
    height: track.height ?? (track.kind === "text" ? TEXT_LANE_HEIGHT : LANE_HEIGHT),
  }));
  const elementsOn = (lane: Lane) =>
    core.elements.filter(
      (el) =>
        elementTrackId(el) === lane.id &&
        (lane.kind === "text"
          ? el.kind === "text" || el.kind === "caption" || el.kind === "sticker"
          : el.kind === "video" || el.kind === "image"),
    );
  const audioOn = (lane: Lane) =>
    core.audioLayers.filter((a) => audioTrackId(a) === lane.id);
  const mainItems = items.filter((i) => i.clip.kind !== "audio");
  const mainAudioItems = items.filter((i) => i.clip.kind === "audio");

  return (
    <section
      id="timeline-panel"
      className="relative flex h-full min-h-0 flex-col border-t border-line bg-surface"
      aria-label="Timeline"
      aria-describedby="timeline-help"
      data-tool={tool}
      data-snapping={snap}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "+" || e.key === "=") {
          e.preventDefault();
          zoomIn();
        } else if (e.key === "-" || e.key === "_") {
          e.preventDefault();
          zoomOut();
        } else if (e.key === "0") {
          e.preventDefault();
          zoomFit();
        } else if (e.key.toLowerCase() === "l") {
          e.preventDefault();
          setLayersOpen(true);
          layersRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
        }
      }}
    >
      <span id="timeline-help" className="sr-only">
        Timeline shortcuts: scroll up or down to zoom around the pointer, Shift+scroll to pan,
        Alt+scroll to move between tracks, plus or minus to zoom, zero to fit, L to open layers.
        Arrow keys on the ruler move the playhead. Press question mark for the full shortcut list.
      </span>
      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>
      {/* toolbar */}
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-1.5 gap-y-1 border-b border-line bg-panel px-3 py-1.5">
        <span className="mr-1 font-mono text-[11px] font-semibold uppercase tracking-wide text-secondary">Timeline</span>
        <div className="flex items-center gap-0.5 rounded-md border border-line bg-surface p-0.5" role="group" aria-label="Timeline tools">
          {TOOL_SWITCH.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                title={item.hint}
                aria-label={item.label}
                aria-pressed={tool === item.id}
                className="icon-btn !h-7 !w-7"
                data-active={tool === item.id}
                onClick={() => onToolChange?.(item.id)}
              >
                <Icon size={14} />
              </button>
            );
          })}
        </div>
        <span className="mx-0.5 h-4 w-px bg-line" />
        <button type="button" title="Split at playhead (S)" aria-label="Split at playhead" className="icon-btn !h-8 !w-8" onClick={splitAtPlayhead} disabled={items.length === 0}>
          <Scissors size={13} />
        </button>
        <button
          type="button"
          title="Duplicate selected"
          aria-label="Duplicate selected"
          className="icon-btn !h-8 !w-8"
          onClick={() => {
            const target = core.selectedId
              ? { kind: "segment" as const, id: core.selectedId }
              : core.selectedElementId
                ? { kind: "element" as const, id: core.selectedElementId }
                : core.selectedAudioId
                  ? { kind: "audio" as const, id: core.selectedAudioId }
                  : null;
            if (target) duplicateTarget(target);
          }}
          disabled={!core.selectedId && !core.selectedElementId && !core.selectedAudioId}
        >
          <Copy size={13} />
        </button>
        <button
          type="button"
          title="Delete selected (Delete)"
          aria-label="Delete selected"
          className="icon-btn !h-8 !w-8 hover:!text-danger"
          onClick={() => {
            if (core.multiSelectedIds.length > 1) onAction({ type: "removeMany", ids: core.multiSelectedIds });
            else if (core.selectedId) onAction({ type: "remove", id: core.selectedId });
            else if (core.selectedElementId) onAction({ type: "removeElement", id: core.selectedElementId });
            else if (core.selectedAudioId) onAction({ type: "removeAudioLayer", id: core.selectedAudioId });
          }}
          disabled={!core.selectedId && !core.selectedElementId && !core.selectedAudioId}
        >
          <Trash2 size={13} />
        </button>
        <span className="mx-1 h-4 w-px bg-line" />
        <button
          type="button"
          title="Snapping"
          aria-label="Toggle snapping"
          className="icon-btn !h-8 !w-8"
          data-active={snap}
          aria-pressed={snap}
          onClick={() => setSnap((v) => !v)}
        >
          <Magnet size={13} />
        </button>
        <button
          type="button"
          title="Add keyframe to selection"
          aria-label="Add keyframe to selection"
          className="icon-btn !h-8 !w-8"
          onClick={addKeyframeForSelection}
        >
          <Diamond size={13} />
        </button>
        <button
          type="button"
          title="Add marker at playhead"
          aria-label="Add marker at playhead"
          className="icon-btn !h-8 !w-8"
          onClick={addMarkerAtPlayhead}
        >
          <MapPin size={13} />
        </button>
        <button
          type="button"
          title="Set play-in at playhead (I)"
          aria-label="Set play-in at playhead"
          className="icon-btn !h-8 !w-8 font-mono !text-[10px]"
          onClick={() => setRangePoint("in")}
        >
          [
        </button>
        <button
          type="button"
          title="Set play-out at playhead (O)"
          aria-label="Set play-out at playhead"
          className="icon-btn !h-8 !w-8 font-mono !text-[10px]"
          onClick={() => setRangePoint("out")}
        >
          ]
        </button>
        <button
          type="button"
          title="Clear play-in/out"
          aria-label="Clear play-in/out"
          className="icon-btn !h-8 !w-8"
          disabled={core.inPoint === null && core.outPoint === null}
          onClick={() => onAction({ type: "setRange", in: null, out: null })}
        >
          <X size={13} />
        </button>
        <div className="mx-1 h-4 w-px bg-line" />
        <button type="button" title="Zoom out (−)" aria-label="Zoom out" aria-keyshortcuts="-" className="icon-btn !h-8 !w-8" onClick={zoomOut}>
          <Minus size={13} />
        </button>
        <input
          type="range"
          min={minZoom}
          max={maxZoom}
          step={2}
          value={zoom}
          onChange={(e) => applyZoom(Number(e.target.value))}
          className="!w-[80px]"
          aria-label="Timeline zoom"
          aria-valuetext={`${zoom} pixels per second`}
          aria-keyshortcuts="+ -"
        />
        <span className="w-[62px] shrink-0 font-mono text-[10px] tabular-nums text-secondary" aria-hidden>
          {zoom} px/s
        </span>
        <button type="button" title="Zoom in (+)" aria-label="Zoom in" aria-keyshortcuts="+" className="icon-btn !h-8 !w-8" onClick={zoomIn}>
          <Plus size={13} />
        </button>
        <button
          type="button"
          title="Zoom to fit (0)"
          aria-label="Zoom to fit"
          aria-keyshortcuts="0"
          className="btn btn-quiet btn-xs hidden! sm:inline-flex!"
          onClick={zoomFit}
        >
          Fit
        </button>
        <div className="flex-1" />
        <span className="font-mono text-[9px] text-secondary" aria-hidden>
          {zoom}px/s
        </span>
        <button
          ref={addTriggerRef}
          type="button"
          title="Add a layer (track)"
          aria-label="Add layer"
          aria-haspopup="menu"
          aria-expanded={addOpen}
          className="btn btn-outline btn-xs ml-auto"
          onClick={toggleAdd}
        >
          <Plus size={12} /> Add layer
        </button>
        <button
          ref={layersTriggerRef}
          type="button"
          title="Timeline layers (L)"
          aria-label="Timeline layers"
          aria-expanded={layersOpen}
          aria-controls="timeline-layers"
          aria-keyshortcuts="L"
          className="btn btn-outline btn-xs"
          onClick={() => setLayersOpen((v) => !v)}
        >
          <Layers size={12} /> Layers
        </button>
      </div>

      {/* ruler + lanes */}
      <div
        className="editor-scroll flex min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => {
          // The horizontal scroll pane is its own scroll container, so the
          // ruler's sticky offset has to follow the outer vertical scroll.
          const y = e.currentTarget.scrollTop;
          if (rulerElRef.current) rulerElRef.current.style.top = `${y}px`;
        }}
      >
        <div className="shrink-0 border-r border-line bg-panel" style={{ width: LEFT_GUTTER }}>
          <div className="sticky top-0 z-20 border-b border-line bg-panel" style={{ height: RULER_HEIGHT }} />
          {lanes.map((lane) => (
            <div
              key={lane.id}
              className={`flex items-center justify-between gap-1 border-b border-line px-2 font-mono text-[11px] font-semibold text-secondary ${lane.kind === "audio" ? "audio-lane-head" : ""}`}
              style={{ height: lane.height }}
            >
              {renamingId === lane.id ? (
                <input
                  autoFocus
                  className="field !h-7 !min-h-7 !w-[42px] !px-1 !text-[10px]"
                  value={renameValue}
                  aria-label={`Rename ${lane.label} track`}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onBlur={() => commitRename(lane)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitRename(lane);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      cancelRename();
                    }
                  }}
                />
              ) : (
                <button
                  type="button"
                  title="Double-click or press Enter to rename"
                  aria-label={`${lane.label} ${lane.kind} lane. Press Enter to rename.`}
                  className="min-w-[34px] text-left"
                  onDoubleClick={() => startRename(lane)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      startRename(lane);
                    }
                  }}
                >
                  {lane.label}
                </button>
              )}
              {(() => {
                const track = tracks.find((t) => t.id === lane.id) ?? (lane as Track);
                return (
                  <span className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      title={track.hidden ? "Show track" : "Hide track"}
                      aria-label={`${track.hidden ? "Show" : "Hide"} ${lane.label} track`}
                      aria-pressed={Boolean(track.hidden)}
                      className="icon-btn !h-7 !w-7 !p-0"
                      onClick={() => toggleTrackProp(track, "hidden")}
                    >
                      {track.hidden ? <EyeOff size={10} /> : <Eye size={10} />}
                    </button>
                    <button
                      type="button"
                      title={track.locked ? "Unlock track" : "Lock track"}
                      aria-label={`${track.locked ? "Unlock" : "Lock"} ${lane.label} track`}
                      aria-pressed={Boolean(track.locked)}
                      className="icon-btn !h-7 !w-7 !p-0"
                      onClick={() => toggleTrackProp(track, "locked")}
                    >
                      {track.locked ? <Lock size={10} /> : <Unlock size={10} />}
                    </button>
                    {lane.kind === "audio" && (
                      <button
                        type="button"
                        title={track.muted ? "Unmute track" : "Mute track"}
                        aria-label={`${track.muted ? "Unmute" : "Mute"} ${lane.label} track`}
                        aria-pressed={Boolean(track.muted)}
                        data-active={Boolean(track.muted)}
                        className={`icon-btn !h-7 !w-7 !p-0 ${track.muted ? "!text-danger" : ""}`}
                        onClick={() => toggleTrackProp(track, "muted")}
                      >
                        {track.muted ? <VolumeX size={10} /> : <Volume2 size={10} />}
                      </button>
                    )}
                    {lane.kind === "audio" && (
                      <button
                        type="button"
                        title="Solo track"
                        aria-label={`Solo ${lane.label} track`}
                        aria-pressed={Boolean(track.solo)}
                        data-active={Boolean(track.solo)}
                        className="icon-btn !h-7 !w-7 !p-0"
                        onClick={() => toggleTrackProp(track, "solo")}
                      >
                        <Headphones size={10} />
                      </button>
                    )}
                    {!lane.builtIn && (
                      <button
                        type="button"
                        title={`Remove ${lane.label}`}
                        aria-label={`Remove ${lane.label} track`}
                        className="icon-btn !h-7 !w-7 !p-0 hover:!text-danger"
                        onClick={() => removeTrack(lane)}
                      >
                        <X size={10} />
                      </button>
                    )}
                  </span>
                );
              })()}
            </div>
          ))}
        </div>

        <div ref={scrollRef} className="relative min-w-0 flex-1 overflow-x-auto overflow-y-hidden">
          <div ref={tracksAreaRef} className="relative" style={{ width: contentWidth }}>
            {/* ruler */}
            <div
              ref={rulerElRef}
              className="sticky top-0 z-30 border-b border-line bg-panel"
              style={{
                top: 0,
                height: RULER_HEIGHT,
                cursor: tool === "hand" ? "grab" : tool === "zoom" ? "zoom-in" : "crosshair",
              }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const time = Math.max(0, tFor(e.clientX - rect.left + (scrollRef.current?.scrollLeft ?? 0) - PAD));
                if (tool === "marker") {
                  onAction({
                    type: "addMarker",
                    marker: { id: uid("mk"), time, label: `Marker ${core.markers.length + 1}` },
                  });
                  announce(`Marker added at ${fmtTime(time)}`);
                  return;
                }
                if (tool === "zoom") {
                  // Zoom into the exact point that was clicked.
                  applyZoom(zoomRef.current * 1.4, e.clientX);
                  return;
                }
                if (tool === "hand") {
                  panRef.current = { x: e.clientX, left: scrollRef.current?.scrollLeft ?? 0 };
                  e.currentTarget.setPointerCapture(e.pointerId);
                  return;
                }
                scrubRef.current = true;
                onScrub(e);
              }}
              onPointerMove={(e) => {
                if (panRef.current && scrollRef.current) {
                  scrollRef.current.scrollLeft = Math.max(0, panRef.current.left - (e.clientX - panRef.current.x));
                  return;
                }
                const which = rangeDragRef.current;
                if (which) {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const time = Math.max(0, tFor(e.clientX - rect.left + (scrollRef.current?.scrollLeft ?? 0) - PAD));
                  onAction({ type: "setRange", [which]: time });
                  return;
                }
                if (scrubRef.current) onScrub(e);
              }}
              onPointerUp={(e) => {
                if (panRef.current && e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
                panRef.current = null;
                scrubRef.current = false;
                rangeDragRef.current = null;
              }}
              onPointerLeave={() => {
                panRef.current = null;
                scrubRef.current = false;
                rangeDragRef.current = null;
              }}
              role="slider"
              aria-label="Playhead"
              aria-valuemin={0}
              aria-valuemax={Math.max(total, 0.1)}
              aria-valuenow={currentTime()}
              aria-valuetext={`${fmtTime(currentTime())} of ${fmtTime(total)}`}
              aria-keyshortcuts="ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") {
                  e.preventDefault();
                  e.stopPropagation();
                  onSeek(Math.max(0, currentTime() - (e.shiftKey ? 0.1 : 1)));
                } else if (e.key === "ArrowRight") {
                  e.preventDefault();
                  e.stopPropagation();
                  onSeek(Math.min(total, currentTime() + (e.shiftKey ? 0.1 : 1)));
                }
              }}
            >
              {timeTicks(zoom, contentWidth).map((tick) => (
                <span key={`${tick.t}-${tick.major}`} className="ruler-tick" style={{ left: xFor(tick.t) }}>
                  {tick.major && (
                    <span className="absolute left-1.5 top-[6px] whitespace-nowrap font-mono text-[10px] leading-none text-secondary">
                      {fmtTime(tick.t)}
                    </span>
                  )}
                </span>
              ))}

              {(core.inPoint !== null || core.outPoint !== null) && (
                <>
                  {core.inPoint !== null && (
                    <span
                      className="pointer-events-none absolute inset-y-0 left-0 bg-ink/[0.05]"
                      style={{ width: Math.max(0, xFor(core.inPoint)) }}
                      aria-hidden
                    />
                  )}
                  {core.outPoint !== null && (
                    <span
                      className="pointer-events-none absolute inset-y-0 right-0 bg-ink/[0.05]"
                      style={{ width: Math.max(0, contentWidth - xFor(core.outPoint)) }}
                      aria-hidden
                    />
                  )}
                  {(["in", "out"] as const).map((which) => {
                    const time = which === "in" ? core.inPoint : core.outPoint;
                    if (time === null) return null;
                    return (
                      <span
                        key={which}
                        className="timeline-range-handle absolute inset-y-0 z-10 flex w-3 -translate-x-1/2 cursor-ew-resize items-start justify-center"
                        style={{ left: xFor(time) }}
                        title={`Play-${which}: ${fmtTime(time)} — drag to adjust`}
                        aria-label={`Play-${which} handle`}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          rangeDragRef.current = which;
                          scrubRef.current = false;
                        }}
                      >
                        <span className="mt-0.5 h-2 w-[3px] bg-ink" />
                        <span className="absolute top-2.5 whitespace-nowrap font-mono text-[8px] font-semibold uppercase text-ink">
                          {which}
                        </span>
                      </span>
                    );
                  })}
                </>
              )}

              {core.markers.map((marker) => (
                <span
                  key={marker.id}
                  className="timeline-marker absolute inset-y-0 z-10 flex -translate-x-1/2 flex-col items-center"
                  style={{ left: xFor(marker.time) }}
                >
                  {editingMarker?.id === marker.id ? (
                    <input
                      autoFocus
                      className="field !h-4 !min-h-4 !w-[68px] !px-0.5 !text-[8px]"
                      value={editingMarker.label}
                      aria-label="Marker label"
                      onPointerDown={(e) => e.stopPropagation()}
                      onChange={(e) => setEditingMarker({ id: marker.id, label: e.target.value })}
                      onBlur={commitMarkerLabel}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          commitMarkerLabel();
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          setEditingMarker(null);
                        }
                        e.stopPropagation();
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="absolute top-[3px] flex flex-col items-center"
                      title={`${marker.label} · ${fmtTime(marker.time)} — click to seek, double-click to rename, Alt-click to delete`}
                      aria-label={`Marker ${marker.label} at ${fmtTime(marker.time)}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (e.altKey) {
                          onAction({ type: "removeMarker", id: marker.id });
                          announce(`Marker ${marker.label} removed`);
                        } else {
                          onSeek(marker.time);
                        }
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setEditingMarker({ id: marker.id, label: marker.label });
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onAction({ type: "removeMarker", id: marker.id });
                        announce(`Marker ${marker.label} removed`);
                      }}
                    >
                      <MapPin size={10} className="fill-ink text-ink" />
                      <span className="whitespace-nowrap font-mono text-[8px] leading-none text-ink">{marker.label}</span>
                    </button>
                  )}
                </span>
              ))}

              {/* Stays pinned to the ruler when scrolling down to the audio lanes. */}
              <span
                ref={playheadHeadRef}
                className="pointer-events-none absolute top-0 z-30"
                style={{ left: xFor(currentTime()) }}
                aria-hidden
              >
                <span className="absolute -left-[5px] top-0 h-0 w-0 border-l-[5px] border-r-[5px] border-t-[8px] border-l-transparent border-r-transparent border-t-ink" />
              </span>
            </div>

            {/* lanes */}
            {lanes.map((lane) => (
              <div
                key={lane.id}
                className={`relative border-b border-line ${lane.kind === "audio" ? "audio-lane-body" : "bg-surface"} ${lane.hidden ? "opacity-40" : ""}`}
                style={{ height: lane.height }}
                data-lane-id={lane.id}
                data-muted={lane.kind === "audio" ? Boolean(tracks.find((t) => t.id === lane.id)?.muted) : undefined}
                data-solo={lane.kind === "audio" ? Boolean(tracks.find((t) => t.id === lane.id)?.solo) : undefined}
                onDragOver={(e) => {
                  const types = e.dataTransfer.types;
                  if (
                    (types.includes("application/x-cue-clip") || types.includes("application/x-cue-clips")) &&
                    !lane.hidden
                  ) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "copy";
                  }
                }}
                onDrop={(e) => handleLaneDrop(e, lane)}
                onPointerDown={(e) => {
                  if (e.button !== 0 || tool !== "select" || e.target !== e.currentTarget || lane.hidden) return;
                  e.preventDefault();
                  marqueeRef.current = {
                    x1: e.clientX,
                    y1: e.clientY,
                    y2: e.clientY,
                    additive: e.shiftKey || e.metaKey || e.ctrlKey,
                  };
                  setMarquee({ x1: e.clientX, y1: e.clientY, x2: e.clientX, y2: e.clientY });
                }}
                onClick={(e) => {
                  if (e.target !== e.currentTarget || suppressClickRef.current) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  onSeek(snapTime(tFor(e.clientX - rect.left)));
                }}
              >
                {lane.kind === "main" &&
                  mainItems.map((item) => (
                    <Clip
                      key={item.seg.id}
                      target={{ kind: "segment", id: item.seg.id }}
                      clip={item.clip}
                      left={xFor(item.start) + offsetFor(item.seg.id)}
                      width={Math.max(22, item.duration * zoom)}
                      label={item.clip.name}
                      duration={item.duration}
                      start={item.start}
                      selected={isSelected({ kind: "segment", id: item.seg.id })}
                      fade={item.seg.fx?.filter}
                      keyframes={keyframesFor(item.seg.id)}
                      onKeyframe={(k) => {
                        onAction({ type: "select", id: item.seg.id });
                        onSeek(k.time);
                      }}
                      onSelect={() => selectTarget({ kind: "segment", id: item.seg.id }, false)}
                      onNudge={(dir) => nudgeTarget({ kind: "segment", id: item.seg.id }, dir, item.clip.name)}
                      onPointerDown={(e, mode) => beginDrag(e, { kind: "segment", id: item.seg.id }, mode)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onAction({ type: "select", id: item.seg.id });
                        setContext({ x: e.clientX, y: e.clientY, target: { kind: "segment", id: item.seg.id } });
                      }}
                    />
                  ))}

                {lane.kind === "main" &&
                  mainAudioItems.map((item) => (
                    <Clip
                      key={item.seg.id}
                      target={{ kind: "segment", id: item.seg.id }}
                      clip={item.clip}
                      left={xFor(item.start) + offsetFor(item.seg.id)}
                      width={Math.max(22, item.duration * zoom)}
                      label={item.clip.name}
                      duration={item.duration}
                      start={item.start}
                      selected={isSelected({ kind: "segment", id: item.seg.id })}
                      dragging={dragId === item.seg.id}
                      keyframes={keyframesFor(item.seg.id)}
                      onKeyframe={(k) => {
                        onAction({ type: "select", id: item.seg.id });
                        onSeek(k.time);
                      }}
                      onSelect={() => selectTarget({ kind: "segment", id: item.seg.id }, false)}
                      onNudge={(dir) => nudgeTarget({ kind: "segment", id: item.seg.id }, dir, item.clip.name)}
                      onPointerDown={(e, mode) => beginDrag(e, { kind: "segment", id: item.seg.id }, mode)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onAction({ type: "select", id: item.seg.id });
                        setContext({ x: e.clientX, y: e.clientY, target: { kind: "segment", id: item.seg.id } });
                      }}
                    />
                  ))}

                {lane.kind === "video" &&
                  elementsOn(lane).map((el) => (
                    <Clip
                      key={el.id}
                      target={{ kind: "element", id: el.id }}
                      clip={clips.get(el.clipId ?? "")}
                      left={xFor(el.start) + offsetFor(el.id)}
                      width={Math.max(24, el.duration * zoom)}
                      label={el.label}
                      duration={el.duration}
                      start={el.start}
                      selected={isSelected({ kind: "element", id: el.id })}
                      dragging={dragId === el.id}
                      keyframes={keyframesFor(el.id)}
                      onKeyframe={(k) => {
                        onSelectElement(el.id);
                        onSeek(k.time);
                      }}
                      onSelect={() => selectTarget({ kind: "element", id: el.id }, false)}
                      onNudge={(dir) => nudgeTarget({ kind: "element", id: el.id }, dir, el.label)}
                      onPointerDown={(e, mode) => beginDrag(e, { kind: "element", id: el.id }, mode)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onAction({ type: "selectElement", id: el.id });
                        setContext({ x: e.clientX, y: e.clientY, target: { kind: "element", id: el.id } });
                      }}
                    />
                  ))}

                {lane.kind === "text" &&
                  elementsOn(lane).map((el) => (
                    <Clip
                      key={el.id}
                      target={{ kind: "element", id: el.id }}
                      left={xFor(el.start) + offsetFor(el.id)}
                      width={Math.max(24, el.duration * zoom)}
                      label={el.text || el.label}
                      duration={el.duration}
                      start={el.start}
                      selected={isSelected({ kind: "element", id: el.id })}
                      variant="text"
                      keyframes={keyframesFor(el.id)}
                      onKeyframe={(k) => {
                        onSelectElement(el.id);
                        onSeek(k.time);
                      }}
                      onSelect={() => selectTarget({ kind: "element", id: el.id }, false)}
                      onNudge={(dir) => nudgeTarget({ kind: "element", id: el.id }, dir, el.text || el.label)}
                      onPointerDown={(e, mode) => beginDrag(e, { kind: "element", id: el.id }, mode)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onAction({ type: "selectElement", id: el.id });
                        setContext({ x: e.clientX, y: e.clientY, target: { kind: "element", id: el.id } });
                      }}
                    />
                  ))}

                {lane.kind === "audio" &&
                  audioOn(lane).map((layer) => (
                    <Clip
                      key={layer.id}
                      target={{ kind: "audio", id: layer.id }}
                      clip={clips.get(layer.clipId)}
                      left={xFor(layer.start) + offsetFor(layer.id)}
                      width={Math.max(24, layer.duration * zoom)}
                      label={clips.get(layer.clipId)?.name ?? "Audio"}
                      duration={layer.duration}
                      start={layer.start}
                      selected={isSelected({ kind: "audio", id: layer.id })}
                      dragging={dragId === layer.id}
                      keyframes={keyframesFor(layer.id)}
                      onKeyframe={(k) => {
                        onAction({ type: "selectAudio", id: layer.id });
                        onSeek(k.time);
                      }}
                      onSelect={() => selectTarget({ kind: "audio", id: layer.id }, false)}
                      onNudge={(dir) => nudgeTarget({ kind: "audio", id: layer.id }, dir, clips.get(layer.clipId)?.name ?? "Audio")}
                      onPointerDown={(e, mode) => beginDrag(e, { kind: "audio", id: layer.id }, mode)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          onAction({ type: "selectAudio", id: layer.id });
                          setContext({ x: e.clientX, y: e.clientY, target: { kind: "audio", id: layer.id } });
                        }}
                      />
                    ))}
              </div>
            ))}

            {snap && snapGuide !== null && (
              <span
                className="timeline-snap-guide pointer-events-none absolute inset-y-0 z-20 border-l border-dashed border-sky-400"
                style={{ left: xFor(snapGuide) }}
                aria-hidden
              />
            )}

            {/* playhead */}
            <div
              ref={playheadElRef}
              className="pointer-events-none absolute z-20"
              style={{ left: xFor(currentTime()), top: 0, bottom: 0 }}
            >
              <span className="absolute inset-y-0 left-[-1px] w-[2px] bg-ink" />
            </div>
          </div>
        </div>
      </div>

      <div className="flex h-7 shrink-0 items-center justify-between border-t border-line bg-panel px-3 font-mono text-[10px] text-secondary">
        <span>{items.length} clips · {core.elements.length} elements · {core.audioLayers.length} audio layers · {lanes.length} tracks</span>
        <span ref={footerTimeRef}>{fmtTime(currentTime())} / {fmtTime(total)}</span>
      </div>

      {addOpen && (
        <div
          ref={addMenuRef}
          role="menu"
          aria-label="Add layer"
          className="fade-in fixed z-[80] w-[190px] border border-line bg-surface py-1 shadow-lg"
          style={{ top: addMenuPos.top, right: addMenuPos.right }}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setAddOpen(false);
              addTriggerRef.current?.focus();
            }
          }}
        >
          <MenuItem label="Video overlay track" onClick={() => { addTrack("video"); setAddOpen(false); }} />
          <MenuItem label="Text track" onClick={() => { addTrack("text"); setAddOpen(false); }} />
          <MenuItem label="Audio track" onClick={() => { addTrack("audio"); setAddOpen(false); }} />
        </div>
      )}

      {layersOpen && (
        <div
          id="timeline-layers"
          ref={layersRef}
          role="dialog"
          aria-label="Timeline layers"
          className="fade-in absolute bottom-11 left-2 z-[70] w-[272px] border border-line bg-surface p-2 shadow-xl"
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              closeLayers();
            }
          }}
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wide text-secondary">Layers</span>
            <button type="button" className="icon-btn !h-7 !w-7" aria-label="Close layers" onClick={closeLayers}>
              <X size={12} />
            </button>
          </div>
          <ul className="editor-scroll mb-2 max-h-[184px] overflow-y-auto border border-line" aria-label="Timeline tracks">
            {lanes.map((lane) => {
              const count =
                lane.kind === "main"
                  ? mainItems.length + mainAudioItems.length
                  : elementsOn(lane).length + audioOn(lane).length;
              const kindLabel =
                lane.kind === "main"
                  ? "main video"
                  : lane.kind === "video"
                    ? "video overlay"
                    : lane.kind === "text"
                      ? "text"
                      : "audio";
              return (
                <li key={lane.id} className="flex items-center gap-2 border-b border-line px-2 py-1 last:border-b-0">
                  {renamingId === lane.id ? (
                    <input
                      autoFocus
                      className="field !h-7 !min-h-7 !w-[46px] !px-1 !text-[10px]"
                      value={renameValue}
                      aria-label={`Rename ${lane.label} track`}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={() => commitRename(lane)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          commitRename(lane);
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          cancelRename();
                        }
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="min-w-[42px] text-left font-mono text-[10px] font-semibold"
                      title="Double-click or press Enter to rename"
                      aria-label={`${lane.label}, ${kindLabel}, ${count} items. Press Enter to rename.`}
                      onDoubleClick={() => startRename(lane)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          startRename(lane);
                        }
                      }}
                    >
                      {lane.label}
                    </button>
                  )}
                  <span className="flex-1 truncate text-[10px] text-secondary">{kindLabel} · {count}</span>
                  {(() => {
                    const track = tracks.find((t) => t.id === lane.id) ?? (lane as Track);
                    return (
                      <span className="flex items-center gap-0.5">
                        <button
                          type="button"
                          className="icon-btn !h-7 !w-7 !p-0"
                          title={track.hidden ? "Show track" : "Hide track"}
                          aria-label={`${track.hidden ? "Show" : "Hide"} ${lane.label}`}
                          aria-pressed={Boolean(track.hidden)}
                          onClick={() => toggleTrackProp(track, "hidden")}
                        >
                          {track.hidden ? <EyeOff size={10} /> : <Eye size={10} />}
                        </button>
                        <button
                          type="button"
                          className="icon-btn !h-7 !w-7 !p-0"
                          title={track.locked ? "Unlock track" : "Lock track"}
                          aria-label={`${track.locked ? "Unlock" : "Lock"} ${lane.label}`}
                          aria-pressed={Boolean(track.locked)}
                          onClick={() => toggleTrackProp(track, "locked")}
                        >
                          {track.locked ? <Lock size={10} /> : <Unlock size={10} />}
                        </button>
                        <input
                          type="range"
                          min={30}
                          max={120}
                          step={2}
                          value={lane.height}
                          aria-label={`${lane.label} track height`}
                          title="Track height"
                          className="!h-4 !w-12"
                          onChange={(e) => onAction({ type: "setTrackProps", id: track.id, patch: { height: Number(e.target.value) } })}
                        />
                      </span>
                    );
                  })()}
                  {!lane.builtIn && (
                    <button
                      type="button"
                      className="icon-btn !h-7 !w-7 hover:!text-danger"
                      title={`Remove ${lane.label}`}
                      aria-label={`Remove ${lane.label} track`}
                      onClick={() => removeTrack(lane)}
                    >
                      <X size={10} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="grid grid-cols-3 gap-1">
            <button type="button" className="btn btn-outline btn-xs !px-1" onClick={() => addTrack("video")} aria-label="Add video overlay track">
              <Film size={11} /> Video
            </button>
            <button type="button" className="btn btn-outline btn-xs !px-1" onClick={() => addTrack("text")} aria-label="Add text track">
              <Type size={11} /> Text
            </button>
            <button type="button" className="btn btn-outline btn-xs !px-1" onClick={() => addTrack("audio")} aria-label="Add audio track">
              <Music2 size={11} /> Audio
            </button>
          </div>
          <p className="mt-2 text-[9px] leading-snug text-secondary">
            Drop media onto a lane. Press + / − to zoom, 0 to fit, L to open or close this panel.
          </p>
        </div>
      )}

      {context && contextTargetValid && (
        <div
          ref={contextMenuRef}
          role="menu"
          aria-label="Clip actions"
          className="fade-in fixed z-[80] w-[218px] border border-line bg-surface py-1 shadow-lg"
          style={{
            left: typeof window === "undefined" ? context.x : Math.min(context.x, window.innerWidth - 200),
            top: typeof window === "undefined" ? context.y : Math.min(context.y, window.innerHeight - 220),
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <MenuItem
            label="Split at playhead"
            disabled={context.target.kind !== "segment"}
            onClick={() => {
              splitAtPlayhead();
              setContext(null);
            }}
          />
          <MenuItem label="Duplicate" onClick={() => { duplicateTarget(context.target); setContext(null); }} />
          <MenuItem
            label={context.target.kind === "segment" ? "Move to overlay lane" : "Move to main timeline"}
            disabled={context.target.kind === "audio"}
            onClick={() => {
              if (context.target.kind === "segment") onAction({ type: "segmentToElement", id: context.target.id });
              else if (context.target.kind === "element") onAction({ type: "elementToSegment", id: context.target.id });
              setContext(null);
            }}
          />
          <div className="my-1 h-px bg-line" />
          <MenuItem
            label="Set in at playhead"
            disabled={context.target.kind !== "segment"}
            onClick={() => {
              if (context.target.kind === "segment") onAction({ type: "setEdge", id: context.target.id, edge: "in", time: currentTime() });
              setContext(null);
            }}
          />
          <MenuItem
            label="Set out at playhead"
            disabled={context.target.kind !== "segment"}
            onClick={() => {
              if (context.target.kind === "segment") onAction({ type: "setEdge", id: context.target.id, edge: "out", time: currentTime() });
              setContext(null);
            }}
          />
          <div className="my-1 h-px bg-line" />
          <MenuItem
            label="Ripple delete"
            disabled={context.target.kind !== "segment"}
            onClick={() => {
              if (context.target.kind === "segment") onAction({ type: "rippleDelete", id: context.target.id });
              setContext(null);
            }}
          />
          <MenuItem
            label="Roll edit +0.1s"
            disabled={context.target.kind !== "segment"}
            onClick={() => {
              if (context.target.kind === "segment") onAction({ type: "rollEdit", id: context.target.id, delta: 0.1 });
              setContext(null);
            }}
          />
          <MenuItem
            label="Slip edit +0.1s"
            disabled={context.target.kind !== "segment"}
            onClick={() => {
              if (context.target.kind === "segment") onAction({ type: "slipEdit", id: context.target.id, delta: 0.1 });
              setContext(null);
            }}
          />
          <MenuItem
            label="Reverse playback"
            disabled={context.target.kind !== "segment"}
            onClick={() => {
              if (context.target.kind === "segment") {
                const segment = core.segments.find((s) => s.id === context.target.id);
                if (segment) onAction({ type: "setSegmentFlags", id: segment.id, patch: { reverse: !segment.fx?.reverse } });
              }
              setContext(null);
            }}
          />
          <div className="my-1 h-px bg-line" />
          <MenuItem
            label="Add keyframe here"
            disabled={!contextTargetValid}
            onClick={() => {
              addKeyframeForSelection();
              setContext(null);
            }}
          />
          <MenuItem
            label="Add marker here"
            onClick={() => {
              addMarkerAtPlayhead();
              setContext(null);
            }}
          />
          <MenuItem
            label="Set play-in here"
            onClick={() => {
              setRangePoint("in");
              setContext(null);
            }}
          />
          <MenuItem
            label="Set play-out here"
            onClick={() => {
              setRangePoint("out");
              setContext(null);
            }}
          />
          <MenuItem
            label="Clear play-in/out"
            disabled={core.inPoint === null && core.outPoint === null}
            onClick={() => {
              onAction({ type: "setRange", in: null, out: null });
              setContext(null);
            }}
          />
          <div className="my-1 h-px bg-line" />
          <MenuItem
            label="Delete"
            danger
            onClick={() => { removeTarget(context.target); setContext(null); }}
          />
        </div>
      )}

      {marquee && (
        <div
          className="pointer-events-none fixed z-[90] border border-ink bg-ink/10"
          style={{
            left: Math.min(marquee.x1, marquee.x2),
            top: Math.min(marquee.y1, marquee.y2),
            width: Math.abs(marquee.x2 - marquee.x1),
            height: Math.abs(marquee.y2 - marquee.y1),
          }}
          aria-hidden
        />
      )}
    </section>
  );
});

export default EditorTimeline;

function MenuItem({ label, onClick, disabled, danger }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const items = Array.from(
          e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [],
        );
        const index = items.indexOf(e.currentTarget);
        const next = e.key === "ArrowDown" ? index + 1 : index - 1;
        items[(next + items.length) % items.length]?.focus();
      }}
      className={`block w-full px-3 py-2 text-left text-[12px] hover:bg-subtle focus-visible:bg-subtle disabled:opacity-35 ${danger ? "!text-danger" : ""}`}
    >
      {label}
    </button>
  );
}

function Clip({
  target: _target,
  clip,
  left,
  width,
  label,
  duration,
  start,
  selected,
  dragging = false,
  variant = "media",
  fade,
  keyframes = [],
  onKeyframe,
  onSelect,
  onNudge,
  onPointerDown,
  onContextMenu,
}: {
  target: Target;
  clip?: QClip;
  left: number;
  width: number;
  label: string;
  duration: number;
  start: number;
  selected: boolean;
  dragging?: boolean;
  variant?: "media" | "text";
  fade?: string;
  keyframes?: Keyframe[];
  onKeyframe?: (keyframe: Keyframe) => void;
  onSelect: () => void;
  onNudge: (dir: -1 | 1) => void;
  onPointerDown: (e: ReactPointerEvent, mode: DragState["mode"]) => void;
  onContextMenu: (e: React.MouseEvent) => void;
}) {
  const bars = Math.max(6, Math.min(160, Math.floor(width / 4)));
  const peaks = waveformPeaks(clip?.peaks, duration, bars);
  return (
    <div
      className={`timeline-clip ${variant === "text" ? "!bg-[#e9e9e9] !text-[#171717] !border-[#a3a3a3]" : ""}`}
      style={{ left, width, top: 4, bottom: 4 }}
      data-selected={selected}
      data-dragging={dragging}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={`${label}, ${duration.toFixed(2)} seconds, starts at ${fmtTime(start)}. Press Enter to select, Alt plus arrow keys to nudge, Shift+F10 for actions.`}
      aria-keyshortcuts="Enter Alt+ArrowLeft Alt+ArrowRight Shift+F10 ContextMenu"
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          onSelect();
        } else if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
          e.preventDefault();
          e.stopPropagation();
          onNudge(e.key === "ArrowLeft" ? -1 : 1);
        } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          // Expose the same action menu to keyboard users as a right-click gives.
          e.preventDefault();
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          onContextMenu({
            clientX: rect.left + 12,
            clientY: rect.bottom,
            preventDefault() {},
            stopPropagation() {},
          } as unknown as React.MouseEvent);
        }
      }}
      onPointerDown={(e) => onPointerDown(e, "move")}
      onContextMenu={onContextMenu}
      title={`${label} · ${duration.toFixed(2)}s`}
    >
      {clip?.thumb && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={clip.thumb} alt="" className="absolute inset-0 h-full w-full object-cover opacity-20" draggable={false} />
      )}
      {clip?.kind === "audio" && (
        <div className="absolute inset-x-1 bottom-1 top-3 flex items-center gap-[1px] overflow-hidden opacity-60" aria-hidden>
          {peaks.map((peak, i) => (
            <span
              key={i}
              className="min-w-[1px] flex-1 bg-[#737373]"
              style={{ height: `${Math.max(8, peak * 88)}%` }}
            />
          ))}
        </div>
      )}
      <span className={`absolute left-2 top-1.5 z-10 max-w-[calc(100%-16px)] truncate text-[10px] font-medium ${variant === "text" ? "text-[#171717]" : "text-ink"}`}>
        {label}
      </span>
      {width > 70 && (
        <span className="absolute bottom-1 right-1.5 z-10 font-mono text-[8px] text-[#737373]">
          {duration.toFixed(1)}s{fade && fade !== "none" ? " · fx" : ""}
        </span>
      )}
      {keyframes
        .filter((k) => k.time >= start - 0.01 && k.time <= start + duration + 0.01)
        .map((k) => {
          const left = Math.max(0, Math.min(100, ((k.time - start) / Math.max(0.01, duration)) * 100));
          return (
            <button
              key={k.id}
              type="button"
              className="keyframe-diamond absolute top-0 z-20 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-ink bg-white"
              style={{ left: `${left}%` }}
              title={`${k.property} = ${k.value.toFixed(2)} at ${fmtTime(k.time)}`}
              aria-label={`Keyframe ${k.property} at ${fmtTime(k.time)}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onKeyframe?.(k);
              }}
            />
          );
        })}
      <span className="trim-handle left-0" onPointerDown={(e) => onPointerDown(e, "trim-in")} title="Trim start" />
      <span className="trim-handle right-0" onPointerDown={(e) => onPointerDown(e, "trim-out")} title="Trim end" />
    </div>
  );
}
