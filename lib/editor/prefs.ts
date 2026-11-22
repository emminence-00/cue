/** Persisted workspace, interaction and accessibility preferences. */

import { DEFAULT_SHORTCUTS, type ShortcutAction } from "./shortcuts";

const PREFS_KEY = "cue.prefs.v1";

export type EditorTool =
  | "select"
  | "blade"
  | "split"
  | "trim"
  | "ripple"
  | "roll"
  | "slip"
  | "slide"
  | "hand"
  | "zoom"
  | "text"
  | "crop"
  | "transform"
  | "mask"
  | "pen"
  | "keyframe"
  | "marker"
  | "picker";

export const EDITOR_TOOLS: { id: EditorTool; label: string; hint: string }[] = [
  { id: "select", label: "Select", hint: "V — select and move" },
  { id: "blade", label: "Blade", hint: "B — click a clip to split it" },
  { id: "split", label: "Split", hint: "Split at the playhead" },
  { id: "trim", label: "Trim", hint: "Drag clip edges" },
  { id: "ripple", label: "Ripple", hint: "Delete and close the gap" },
  { id: "roll", label: "Roll", hint: "Trim two sides of an edit" },
  { id: "slip", label: "Slip", hint: "Move source in/out together" },
  { id: "slide", label: "Slide", hint: "Move a clip between neighbours" },
  { id: "hand", label: "Hand", hint: "Pan the timeline" },
  { id: "zoom", label: "Zoom", hint: "Click to zoom in" },
  { id: "text", label: "Text", hint: "Click the canvas to add text" },
  { id: "crop", label: "Crop", hint: "Adjust crop in Properties" },
  { id: "transform", label: "Transform", hint: "Move, resize and rotate" },
  { id: "mask", label: "Mask", hint: "Edit mask in Properties" },
  { id: "pen", label: "Pen", hint: "Draw shape masks" },
  { id: "keyframe", label: "Keyframe", hint: "Add animation keyframes" },
  { id: "marker", label: "Marker", hint: "Click the ruler to add a marker" },
  { id: "picker", label: "Picker", hint: "Inspect colour under the cursor" },
];

export type WorkspacePreset = "standard" | "compact" | "focus";

export interface EditorPrefs {
  snapping: {
    enabled: boolean;
    thresholdPx: number;
    showGuides: boolean;
  };
  zoom: {
    min: number;
    max: number;
    autoRuler: boolean;
  };
  panels: {
    libraryOpen: boolean;
    propsOpen: boolean;
    timelineOpen: boolean;
    libraryWidth: number;
    propsWidth: number;
    timelineHeight: number;
    preset: WorkspacePreset;
  };
  playback: {
    autoScroll: boolean;
    loopRange: boolean;
    speed: number;
    frameRate: number;
  };
  canvas: {
    grid: boolean;
    /** Fraction of the frame used when snapToGrid is on (0.05 = 5%). */
    gridSize: number;
    snapToGrid: boolean;
    rulers: boolean;
    safeAreas: boolean;
    alignmentGuides: boolean;
    snapping: boolean;
  };
  accessibility: {
    highContrast: boolean;
    reducedMotion: boolean;
    scale: number;
    tooltips: boolean;
    announcements: boolean;
  };
  tool: EditorTool;
  shortcuts: Record<ShortcutAction, string>;
}

export function defaultPrefs(): EditorPrefs {
  return {
    snapping: { enabled: true, thresholdPx: 8, showGuides: true },
    zoom: { min: 12, max: 320, autoRuler: true },
    panels: {
      libraryOpen: true,
      propsOpen: true,
      timelineOpen: true,
      libraryWidth: 272,
      propsWidth: 300,
      timelineHeight: 304,
      preset: "standard",
    },
    playback: { autoScroll: true, loopRange: false, speed: 1, frameRate: 30 },
    canvas: { grid: false, gridSize: 0.05, snapToGrid: false, rulers: false, safeAreas: false, alignmentGuides: true, snapping: true },
    accessibility: { highContrast: false, reducedMotion: false, scale: 1, tooltips: true, announcements: true },
    tool: "select",
    shortcuts: { ...DEFAULT_SHORTCUTS },
  };
}

const PRESETS: Record<WorkspacePreset, Partial<EditorPrefs["panels"]>> = {
  standard: { libraryOpen: true, propsOpen: true, timelineOpen: true, libraryWidth: 272, propsWidth: 300, timelineHeight: 304 },
  compact: { libraryOpen: true, propsOpen: false, timelineOpen: true, libraryWidth: 224, propsWidth: 260, timelineHeight: 240 },
  focus: { libraryOpen: false, propsOpen: false, timelineOpen: true, libraryWidth: 224, propsWidth: 260, timelineHeight: 200 },
};

export function workspacePreset(name: WorkspacePreset): Partial<EditorPrefs["panels"]> {
  return { ...PRESETS[name] };
}

/** Merge persisted values defensively — an old or damaged payload must not break the editor. */
export function loadPrefs(): EditorPrefs {
  const base = defaultPrefs();
  if (typeof localStorage === "undefined") return base;
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw) as Partial<EditorPrefs>;
    return {
      snapping: { ...base.snapping, ...saved.snapping },
      zoom: { ...base.zoom, ...saved.zoom },
      panels: { ...base.panels, ...saved.panels },
      playback: { ...base.playback, ...saved.playback },
      canvas: { ...base.canvas, ...saved.canvas },
      accessibility: { ...base.accessibility, ...saved.accessibility },
      tool: saved.tool ?? base.tool,
      shortcuts: { ...base.shortcuts, ...saved.shortcuts },
    };
  } catch {
    return base;
  }
}

export function savePrefs(prefs: EditorPrefs): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* Preferences are a convenience; the editor keeps working without them. */
  }
}

export function resetPrefs(): EditorPrefs {
  const fresh = defaultPrefs();
  savePrefs(fresh);
  return fresh;
}
