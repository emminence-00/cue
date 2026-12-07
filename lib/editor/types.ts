import { CUSTOM_CANVAS, type QClip, type QSegment, type QAspect, type SegmentFX } from "@/lib/quick";
import type { FilterPreset } from "@/lib/editor/presets";
import type { ClipEffect, Interpolation, KeyframeProperty, Transition, TransitionType } from "./effects";

export type { FilterPreset, SegmentFX };
export type { ClipEffect, Interpolation, KeyframeProperty, Transition, TransitionType };
export type { CounterEffect, CounterFormat } from "./effects";
export type { CutoutSettings, EraserStroke, EraserPoint, MaskShape } from "./cutout";
export type { ColorGrade, HueChannel, WheelName } from "./color";
export type { ReframeSettings, StabilizeSettings } from "./frameTools";

export type ElementKind = "text" | "sticker" | "caption" | "video" | "image";
export type AnimationPreset = "none" | "fade" | "slide" | "zoom";

/** The four lane families shown in the timeline. */
export type TrackKind = "main" | "video" | "text" | "audio";

/** A timeline lane. Built-in lanes cannot be removed; extra lanes can. */
export interface Track {
  id: string;
  kind: TrackKind;
  label: string;
  builtIn?: boolean;
  /** Layer and track controls — hidden/locked tracks never render or accept edits. */
  hidden?: boolean;
  locked?: boolean;
  muted?: boolean;
  solo?: boolean;
  height?: number;
  color?: string;
  collapsed?: boolean;
  groupId?: string;
}

/** A named position on the ruler, used for navigation and snapping. */
export interface Marker {
  id: string;
  time: number;
  label: string;
  color?: string;
}

/** An animated value on a clip, element or audio layer. */
export interface Keyframe {
  id: string;
  targetId: string;
  property: KeyframeProperty;
  time: number;
  value: number;
  interpolation: Interpolation;
  bezier?: [number, number, number, number];
}

/** The default lane layout, also used to upgrade older saved projects. */
export function defaultTracks(): Track[] {
  return [
    { id: "v2", kind: "video", label: "V2", builtIn: true },
    { id: "v1", kind: "main", label: "V1", builtIn: true },
    { id: "t1", kind: "text", label: "T1", builtIn: true },
    { id: "a1", kind: "audio", label: "A1", builtIn: true },
    { id: "a2", kind: "audio", label: "A2", builtIn: true },
  ];
}

/** Which lane family an overlay element belongs to by default. */
export function trackKindForElement(kind: ElementKind): "video" | "text" {
  return kind === "text" || kind === "caption" || kind === "sticker" ? "text" : "video";
}

/** Resolve the lane an element renders on; older edits may omit `trackId`. */
export function elementTrackId(
  element: Pick<EditorElement, "kind" | "trackId">,
  tracks: Track[],
): string | undefined {
  if (element.trackId && tracks.some((t) => t.id === element.trackId)) return element.trackId;
  return tracks.find((t) => t.kind === trackKindForElement(element.kind))?.id;
}

/** Resolve the lane an audio layer plays on; older edits may omit `trackId`. */
export function audioTrackId(
  layer: Pick<AudioLayer, "lane" | "trackId">,
  tracks: Track[],
): string | undefined {
  if (layer.trackId && tracks.some((t) => t.id === layer.trackId)) return layer.trackId;
  return (
    tracks.find((t) => t.kind === "audio" && t.label === `A${layer.lane}`)?.id ??
    tracks.find((t) => t.kind === "audio")?.id
  );
}

const trackById = (tracks: Track[], id: string | undefined): Track | undefined =>
  id ? tracks.find((t) => t.id === id) : undefined;

/** A hidden element (or a hidden lane) never renders on the canvas or in exports. */
export function isElementHidden(
  element: Pick<EditorElement, "kind" | "trackId">,
  tracks: Track[],
): boolean {
  return Boolean(trackById(tracks, elementTrackId(element, tracks))?.hidden);
}

/** A hidden audio layer (or a hidden lane) never plays in preview or in exports. */
export function isAudioLayerHidden(
  layer: Pick<AudioLayer, "trackId" | "lane">,
  tracks: Track[],
): boolean {
  return Boolean(trackById(tracks, audioTrackId(layer, tracks))?.hidden);
}

/** A locked element (or a locked lane) refuses every edit — drag, trim, nudge, delete. */
export function isElementLocked(
  element: Pick<EditorElement, "kind" | "trackId" | "locked">,
  tracks: Track[],
): boolean {
  return (
    Boolean(element.locked) || Boolean(trackById(tracks, elementTrackId(element, tracks))?.locked)
  );
}

/** A locked audio layer (or a locked lane) refuses every edit. */
export function isAudioLayerLocked(
  layer: Pick<AudioLayer, "trackId" | "lane" | "locked">,
  tracks: Track[],
): boolean {
  return (
    Boolean(layer.locked) || Boolean(trackById(tracks, audioTrackId(layer, tracks))?.locked)
  );
}

/** A real element composited on top of the main sequence at a timeline position. */
export interface EditorElement {
  id: string;
  kind: ElementKind;
  /** Lane the element sits on; falls back to the first compatible track. */
  trackId?: string;
  start: number;
  duration: number;
  label: string;
  x: number; // 0..1 of frame width
  y: number; // 0..1 of frame height
  scale: number;
  opacity: number;
  rotation: number;
  animation: AnimationPreset;
  filter: FilterPreset;
  // media elements
  clipId?: string;
  sourceIn?: number;
  // text elements
  text?: string;
  font?: "sans" | "serif" | "mono";
  fontSize?: number; // relative to frame height, 0.02..0.3
  color?: string;
  align?: "left" | "center" | "right";
  background?: boolean;
  bold?: boolean;
  /** Text styling beyond the basic controls. */
  letterSpacing?: number;
  lineSpacing?: number;
  outline?: number;
  shadow?: number;
  blend?: import("./effects").BlendMode;
  mask?: string;
  effects?: ClipEffect[];
  /**
   * Number formatting for a keyframe counter on this element. Present when the
   * element counts: the digits themselves live in "counter" keyframes.
   */
  counter?: import("./effects").CounterFormat;
  /** Chroma key / brush removal / shape mask applied to an image or video overlay. */
  cutout?: import("./cutout").CutoutSettings;
  /** Manual colour grade applied after the filter and effects stack. */
  grade?: import("./color").ColorGrade;
  locked?: boolean;
}

/** A clip placed on an independent audio lane, mixed during preview and export. */
export interface AudioLayer {
  id: string;
  clipId: string;
  start: number;
  duration: number;
  sourceIn: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  /** Lane number mirrored from the track label (A1 → 1, A4 → 4). */
  lane: number;
  /** Lane the layer sits on; falls back to the track matching `lane`. */
  trackId?: string;
  locked?: boolean;
  muted?: boolean;
  pitch?: number;
  normalize?: boolean;
  noiseReduction?: number;
  ducking?: number;
  effects?: ClipEffect[];
}

export type SelectionKind = "segment" | "element" | "audio";

/** The part of the editor that describes the edit itself. */
export interface EditorCore {
  projectName: string;
  clips: QClip[];
  segments: QSegment[];
  elements: EditorElement[];
  audioLayers: AudioLayer[];
  tracks: Track[];
  selectedId: string | null;
  selectedElementId: string | null;
  selectedAudioId: string | null;
  multiSelectedIds: string[];
  playhead: number;
  playing: boolean;
  aspect: QAspect;
  /** Width/height used when `aspect` is "custom" (device pixels). */
  customWidth: number;
  customHeight: number;
  muted: boolean;
  markers: Marker[];
  keyframes: Keyframe[];
  transitions: Transition[];
  /** Loop / playback range. Null means "from 0 to the end". */
  inPoint: number | null;
  outPoint: number | null;
}

/** Every change to the edit is expressed as one of these actions. */
export type EditorAction =
  | { type: "setProjectName"; value: string }
  | { type: "addMedia"; clips: QClip[]; segments: QSegment[] }
  | { type: "updateClip"; id: string; patch: Partial<QClip> }
  | { type: "removeClip"; clipId: string }
  | { type: "addSegment"; clipId: string }
  | { type: "insertSegment"; clipId: string; beforeId: string | null; duration?: number }
  | { type: "insertSegments"; clipIds: string[]; beforeId: string | null }
  | { type: "select"; id: string | null }
  | { type: "selectMany"; ids: string[] }
  /** `additive` keeps the current multi-selection and toggles `id` in or out of it. */
  | { type: "selectElement"; id: string | null; additive?: boolean }
  | { type: "selectAudio"; id: string | null; additive?: boolean }
  | { type: "seek"; time: number }
  | { type: "playing"; value: boolean }
  | { type: "aspect"; value: QAspect }
  | { type: "setCustomResolution"; width: number; height: number }
  | { type: "muted"; value: boolean }
  | { type: "trim"; id: string; in?: number; out?: number }
  | { type: "split"; at: number }
  | { type: "remove"; id: string }
  | { type: "removeMany"; ids: string[] }
  | { type: "duplicate"; id: string }
  | { type: "move"; id: string; dir: -1 | 1 }
  | { type: "reorder"; fromId: string; toId: string }
  | { type: "merge"; id: string }
  | { type: "setEdge"; id: string; edge: "in" | "out"; time: number }
  | { type: "segmentFX"; id: string; patch: Partial<SegmentFX> }
  | { type: "addElement"; element: EditorElement }
  | { type: "duplicateElement"; id: string }
  | { type: "updateElement"; id: string; patch: Partial<EditorElement> }
  | { type: "removeElement"; id: string }
  | { type: "elementLayer"; id: string; dir: -1 | 1 }
  | { type: "moveElement"; id: string; start: number }
  | { type: "trimElement"; id: string; start: number; duration: number }
  | { type: "segmentToElement"; id: string }
  | { type: "elementToSegment"; id: string }
  | { type: "addAudioLayer"; layer: AudioLayer }
  | { type: "updateAudioLayer"; id: string; patch: Partial<AudioLayer> }
  | { type: "removeAudioLayer"; id: string }
  | { type: "moveAudioLayer"; id: string; start: number }
  | { type: "trimAudioLayer"; id: string; start: number; duration: number }
  | { type: "addTrack"; kind: Exclude<TrackKind, "main"> }
  | { type: "removeTrack"; id: string }
  | { type: "renameTrack"; id: string; label: string }
  | { type: "replaceCore"; core: EditorCore }
  | { type: "batch"; actions: EditorAction[] }

  // Markers, ranges and navigation
  | { type: "addMarker"; marker: Marker }
  | { type: "updateMarker"; id: string; patch: Partial<Marker> }
  | { type: "removeMarker"; id: string }
  | { type: "setRange"; in?: number | null; out?: number | null }

  // Animation
  | { type: "addKeyframe"; keyframe: Keyframe }
  | { type: "updateKeyframe"; id: string; patch: Partial<Keyframe> }
  | { type: "removeKeyframe"; id: string }
  | { type: "removeKeyframes"; ids: string[] }

  // Effects and transitions
  | { type: "setEffects"; targetId: string; effects: ClipEffect[] }
  | { type: "addTransition"; transition: Transition }
  | { type: "updateTransition"; id: string; patch: Partial<Transition> }
  | { type: "removeTransition"; id: string }

  // Layer / track controls
  | { type: "setTrackProps"; id: string; patch: Partial<Track> }
  | { type: "reorderTrack"; fromId: string; toId: string }
  | { type: "setSegmentFlags"; id: string; patch: Partial<SegmentFX> }

  // Editing operations
  | { type: "rippleDelete"; id: string }
  /** Lift every frame between two timeline times, closing the gap. */
  | { type: "removeRange"; from: number; to: number }
  | { type: "rippleTrim"; id: string; delta: number }
  | { type: "rollEdit"; id: string; delta: number }
  | { type: "slipEdit"; id: string; delta: number }
  | { type: "slideEdit"; id: string; delta: -1 | 1 }
  | { type: "overwrite"; clipId: string; at: number }
  | { type: "applyFXToSelection"; patch: Partial<SegmentFX> }
  | { type: "setElementPropsMany"; ids: string[]; patch: Partial<EditorElement> }

  // Selection helpers
  | { type: "selectInRange"; from: number; to: number }
  | { type: "selectBefore"; time: number }
  | { type: "selectAfter"; time: number }
  | { type: "selectLinked"; id: string }
  | { type: "invertSelection" }
  | { type: "selectOnTrack"; trackId: string }

  | { type: "undo" }
  | { type: "redo" };

/** Undo history wraps the edit state. Non-editing changes (selection, seeking) are not recorded. */
export interface EditorState {
  past: EditorCore[];
  present: EditorCore;
  future: EditorCore[];
}

export const emptyCore = (): EditorCore => ({
  projectName: "Untitled cut",
  clips: [],
  segments: [],
  elements: [],
  audioLayers: [],
  tracks: defaultTracks(),
  selectedId: null,
  selectedElementId: null,
  selectedAudioId: null,
  multiSelectedIds: [],
  playhead: 0,
  playing: false,
  aspect: "16:9",
  customWidth: CUSTOM_CANVAS.w,
  customHeight: CUSTOM_CANVAS.h,
  muted: false,
  markers: [],
  keyframes: [],
  transitions: [],
  inPoint: null,
  outPoint: null,
});

export const initialEditorState: EditorState = {
  past: [],
  future: [],
  present: emptyCore(),
};
