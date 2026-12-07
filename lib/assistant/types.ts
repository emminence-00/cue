import type { QAspect, SegmentFX } from "@/lib/quick";
import type { AnimationPreset, AudioLayer, EditorElement } from "@/lib/editor/types";
import type { EditorAction } from "@/lib/editor/types";
import type { FilterPreset } from "@/lib/editor/presets";
import type { ColorGrade } from "@/lib/editor/color";
import type { MaskShape } from "@/lib/editor/cutout";
import type {
  BlendMode,
  CounterEffect,
  EffectType,
  Interpolation,
  KeyframeProperty,
  TransitionType,
} from "@/lib/editor/effects";
import type { AssetKind, AssetResult, AssetSourceId } from "@/lib/assets";

export type { AssetKind } from "@/lib/assets";

export type ChatRole = "user" | "assistant";

/** A stock result handed to the browser so it can fetch and import it locally. */
export interface AssetCandidate extends AssetResult {
  /** Short handle (`S1`, `S2`, …) the model uses in commands. */
  ref: string;
}

/** Compact view of the project's media bin, safe to send to a model. */
export interface AssetDescriptor {
  id: string;
  name: string;
  kind: string;
  duration: number;
  width: number;
  height: number;
  /** How many times this clip is used on the timeline / as an overlay / in audio. */
  used: number;
  /** Plain-language description of the clip's contents, when one exists. */
  description?: string;
  /**
   * Shot sheet written by the link importer: the clip's own shots, its cut
   * points and what each sampled frame shows. The planner uses it to split on
   * the original editor's boundaries instead of mid-action.
   */
  shotSheet?: string;
  /** True when the clip carries a decodable waveform. */
  hasAudio?: boolean;
  /** Detected tempo of an audio-kind clip (BPM, when a steady grid exists). */
  bpm?: number;
  /** Mean waveform level, 0..1 — a rough "how loud is this clip" signal. */
  loudness?: number;
}

/** Attribution shown in chat after a stock asset is used. */
export interface AssetAttribution {
  title: string;
  source: AssetSourceId;
  sourceLabel: string;
  license: string;
  credit: string;
  page: string;
  thumb?: string | null;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  /** Short labels for edits that were applied with this message. */
  actions?: string[];
  /** The multi-step edit plan that was executed, shown for review. */
  plan?: string[];
  /** Stock media fetched for this edit, with licence details. */
  assets?: AssetAttribution[];
  error?: boolean;
}

/** A segment can be picked by its 1-based timeline position, the selection, or clip name. */
export type CommandTarget = number | "selected" | "first" | "last" | string;

export type SafeFx = Pick<
  SegmentFX,
  "x" | "y" | "scale" | "rotation" | "opacity" | "volume" | "fadeIn" | "fadeOut" | "speed" | "crop"
> & { filter?: FilterPreset };

/** Flat, bounded subset of a colour grade a model may write in a command. */
export interface SafeGradePatch {
  exposure?: number;
  contrast?: number;
  saturation?: number;
  temperature?: number;
  tint?: number;
  highlights?: number;
  shadows?: number;
  vignette?: number;
}

/** Clip flags that are plain booleans/enums and safe to pass through. */
export interface SafeFlagPatch {
  freeze?: boolean;
  reverse?: boolean;
  loop?: boolean;
  speedRamp?: { start: number; end: number };
  rampCurve?: "montage" | "hero" | "bullet";
}

/** Audio cleanup controls exposed as real, undoable layer properties. */
export interface SafeAudioFxPatch {
  noiseReduction?: number;
  normalize?: boolean;
  pitch?: number;
  ducking?: number;
}

/**
 * Keyframe counter on a text element — a live animated number such as 1 to 10.
 * The number lives in ordinary "counter" keyframes, so it stays undoable,
 * editable on the timeline and identical in preview and export.
 */
export interface CounterRequest {
  /** Overlay element to animate. Omit it (or pass an unresolvable target) and one is created. */
  target?: CommandTarget;
  /** First and last number of the count. `from` above `to` counts down. */
  from: number;
  to: number;
  /** Timeline window the count runs across, in seconds. Default: playhead → +3s. */
  start?: number;
  end?: number;
  /** Digits after the decimal point, 0–3 (default 0). */
  decimals?: number;
  /** Text in front of the number, e.g. "$". */
  prefix?: string;
  /** Text after the number, e.g. "%". */
  suffix?: string;
  /** Thousands separators for large counts (default on). */
  grouping?: boolean;
  /** Per-step flourish while the number changes (default "pop"). */
  effect?: CounterEffect;
  /** Easing of the count itself (default easeOut). */
  interpolation?: Interpolation;
  /** Text of a created element, e.g. "Subscribers". */
  label?: string;
  /** Placement of a created element: 0..1 of the frame, size relative to frame height. */
  x?: number;
  y?: number;
  fontSize?: number;
  color?: string;
  bold?: boolean;
  align?: "left" | "center" | "right";
  background?: boolean;
}

/** The small, explicit vocabulary the assistant is allowed to use. */
export type AssistantCommand =
  | { type: "trim"; target: CommandTarget; in?: number; out?: number; shortenBy?: number }
  | { type: "split"; at: number }
  | { type: "remove"; target: CommandTarget }
  | { type: "duplicate"; target: CommandTarget }
  | { type: "move"; target: CommandTarget; to: number }
  | { type: "merge"; target: CommandTarget }
  | { type: "select"; target: CommandTarget }
  | { type: "selectMany"; targets: CommandTarget[] }
  | { type: "insert"; clip: CommandTarget; before?: CommandTarget }
  | { type: "seek"; at: number }
  | { type: "playback"; value: boolean }
  | { type: "aspect"; value: QAspect }
  | { type: "mute"; value: boolean }
  | { type: "projectName"; value: string }
  | { type: "fx"; target: CommandTarget; patch: SafeFx }
  | { type: "addElement"; element: Partial<EditorElement> & { kind: EditorElement["kind"] } }
  | { type: "updateElement"; target: CommandTarget; patch: Partial<EditorElement> }
  | { type: "removeElement"; target: CommandTarget }
  | { type: "addAudio"; layer: Partial<AudioLayer> & { clip: CommandTarget } }
  | { type: "updateAudio"; target: CommandTarget; patch: Partial<AudioLayer> }
  | { type: "removeAudio"; target: CommandTarget }
  /**
   * Place an asset from the media bin or from the searched stock candidates.
   * `asset` is a bin clip name/id, a stock ref such as "S2", or empty when
   * `query` is set (the browser then searches and imports the best match).
   */
  | {
      type: "useAsset";
      asset: string;
      placement: "timeline" | "overlay" | "audio";
      query?: string;
      kind?: AssetKind;
      at?: number;
      before?: CommandTarget;
      duration?: number;
      x?: number;
      y?: number;
      volume?: number;
    }
  /**
   * Whole-cut request: "make a 5 minute video on Malala". The browser runs the
   * Brief pipeline (beat plan → licensed stills per beat → Ken Burns motion →
   * captions → optional music) and lands it as one batch.
   */
  | {
      type: "buildBrief";
      topic: string;
      runtime: number;
      music: boolean;
    }
  /**
   * Import a clip from a YouTube or TikTok post link. The browser resolves the
   * link, downloads the file through Cue's proxy, samples a still every 10s,
   * finds the post's cuts and (with a vision key) reads each frame — the
   * clip lands with a shot sheet the planner can reason about.
   */
  | { type: "importClip"; url: string; at?: number }

  // ---- compositing & finishing ------------------------------------------
  /** Chroma key / green-screen removal on a clip or overlay. */
  | {
      type: "chromaKey";
      target: CommandTarget;
      color?: string;
      strength?: number;
      mode?: "chroma" | "auto";
    }
  /** Geometric mask (circle, rectangle, split, filmstrip, star). */
  | { type: "cutoutMask"; target: CommandTarget; mask: MaskShape; feather?: number }
  | { type: "clearCutout"; target: CommandTarget }
  /** Transition into a clip, i.e. at the boundary before it. */
  | { type: "transition"; kind: TransitionType; target: CommandTarget; duration?: number }
  | { type: "removeTransition"; target: CommandTarget }
  /** Add, replace, remove or clear a stackable renderer-backed effect. */
  | {
      type: "effect";
      target: CommandTarget;
      effect: EffectType;
      intensity?: number;
      mode?: "add" | "remove" | "clear";
    }
  /** Animation keyframe on a clip, overlay or audio layer. */
  | {
      type: "keyframe";
      target: CommandTarget;
      property: KeyframeProperty;
      time: number;
      value: number;
      interpolation?: Interpolation;
    }
  /** Preset entrance animation on an overlay element (opacity keyframes on clips). */
  | { type: "animate"; target: CommandTarget; preset: AnimationPreset }
  /** Animated number on a text element — "count from 1 to 10 with a pop". */
  | ({ type: "counter" } & CounterRequest)
  /** Freeze, reverse, loop and speed-ramp flags. */
  | { type: "flags"; target: CommandTarget; patch: SafeFlagPatch }
  /** Manual colour grade. */
  | { type: "grade"; target: CommandTarget; patch: SafeGradePatch }
  /** Subject-aware crop and motion-based stabilisation. */
  | { type: "reframe"; target: CommandTarget; enabled?: boolean }
  | { type: "stabilize"; target: CommandTarget; enabled?: boolean }
  /** Blend a clip or overlay with the layers underneath. */
  | { type: "blend"; target: CommandTarget; mode: BlendMode }
  /** Audio cleanup on a named audio layer. */
  | { type: "audioFX"; target: CommandTarget; patch: SafeAudioFxPatch }
  /** Named marker on the ruler. */
  | { type: "marker"; at: number; label?: string; color?: string }
  /** Lift a time range out of the cut and close the gap. */
  | { type: "removeRange"; from: number; to: number }

  // ---- auto edit: browser-side analysis over the real media --------------
  /**
   * Remove silent stretches (dead air, long pauses) with padding. The browser
   * decodes the clips' audio locally and lifts quiet spans out of the cut.
   */
  | { type: "autoCut"; target?: CommandTarget; sensitivity?: number; minSilence?: number }
  /** Split a clip at detected hard scene changes. */
  | { type: "splitScenes"; target?: CommandTarget }
  /**
   * Retime the main sequence so every cut lands on a beat of a music clip.
   * `target` names the music; omit it to use the best track in the project.
   */
  | { type: "cutOnBeats"; target?: CommandTarget }
  /** Rebuild the cut down to its loudest/best moments within `runtime` seconds. */
  | { type: "highlights"; runtime?: number }
  /** Duck music audio layers under the video's own audio. */
  | { type: "duckMusic"; amount?: number }

  | { type: "undo" }
  | { type: "redo" }
  | { type: "export" };

/** The commands the browser resolves by analysing the real media locally. */
export const AUTO_COMMAND_TYPES: readonly AssistantCommand["type"][] = [
  "autoCut",
  "splitScenes",
  "cutOnBeats",
  "highlights",
  "duckMusic",
];

export interface AssistantReply {
  message: string;
  commands: AssistantCommand[];
  /** Human-readable steps of the plan that was applied. */
  plan?: string[];
}

/** What the model decided it needed before writing the edit plan. */
export interface AssetIntent {
  query: string;
  kind: AssetKind;
}

/** Metadata only — file contents never leave the browser. */
export interface TimelineSnapshot {
  projectName: string;
  aspect: QAspect;
  total: number;
  playhead: number;
  selectedIndex: number | null;
  clips: {
    id: string;
    name: string;
    kind: string;
    duration: number;
    width: number;
    height: number;
    used: number;
    description?: string;
    /** Shot sheet from the link importer (shots, cuts, per-frame vision notes). */
    shotSheet?: string;
    /** True when the clip carries a decodable waveform. */
    hasAudio?: boolean;
    /** Detected tempo of an audio-kind clip (BPM, when a steady grid exists). */
    bpm?: number;
    /** Mean waveform level, 0..1 — a rough "how loud is this clip" signal. */
    loudness?: number;
  }[];
  segments: {
    index: number;
    id: string;
    clipId: string;
    name: string;
    in: number;
    out: number;
    duration: number;
    fx?: SegmentFX;
  }[];
  elements: EditorElement[];
  audioLayers: AudioLayer[];
  selectedElementId: string | null;
  selectedAudioId: string | null;
  multiSelectedIds: string[];
}

export interface AssistantResponse {
  reply: AssistantReply;
  mode: "ai" | "local";
  /** Which BYOK provider answered, when `mode` is "ai". */
  provider?: string | null;
  /** Stock candidates found by the graph, used by the browser to import picks. */
  assets?: AssetCandidate[];
  engine: "langgraph";
  /**
   * Why the run ended in local-planner mode (a rejected model reply, an
   * unusable response, or a missing key). The composer surfaces this verbatim
   * so a degraded answer is never silently presented as a good one.
   */
  note?: string;
}

export interface ResolvedCommand {
  action: EditorAction;
  label: string;
  /** Side effects the reducer cannot express (currently only export). */
  effect?: "export";
}
