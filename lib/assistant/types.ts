import type { QAspect, SegmentFX } from "@/lib/quick";
import type { AudioLayer, EditorElement } from "@/lib/editor/types";
import type { EditorAction } from "@/lib/editor/types";
import type { FilterPreset } from "@/lib/editor/presets";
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
  | { type: "undo" }
  | { type: "redo" }
  | { type: "export" };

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
}

export interface ResolvedCommand {
  action: EditorAction;
  label: string;
  /** Side effects the reducer cannot express (currently only export). */
  effect?: "export";
}
