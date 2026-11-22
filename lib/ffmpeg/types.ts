/**
 * Contracts for Cue's local-first FFmpeg rendering layer.
 *
 * This module is deliberately dependency-free: every other file in `lib/ffmpeg`
 * implements one of these interfaces, and the editor can be wired in later
 * without changing any of them. Nothing here runs on the server or uploads media.
 */

/** Where a render runs. Cue uses client WASM; the server option is documented for parity. */
export type RenderMode = "client-wasm" | "server-worker";

export interface RenderPolicy {
  mode: RenderMode;
  reason: string;
  /** Files above this size are warned about (browser WASM has a ~2GB address limit). */
  maxClientBytes: number;
  /** Projects above this length are warned about in single-threaded mode. */
  maxClientDurationSeconds: number;
  /** True when the multi-threaded core and cross-origin isolation are enabled. */
  multithread: boolean;
}

/** Best-effort metadata gathered before a file is placed on the timeline. */
export interface MediaProbe {
  clipId: string;
  fileName: string;
  kind: "video" | "audio" | "image";
  mimeType: string;
  bytes: number;
  duration: number;
  width: number;
  height: number;
  fps: number;
  codec: string | null;
  audioCodec: string | null;
  sampleRate: number | null;
  channels: number | null;
  pixelFormat: string | null;
  rotation: number;
  vfr: boolean;
  needsNormalization: boolean;
  warnings: string[];
}

/** Encoder settings persisted with the project and passed to the compiler. */
export interface ExportSettings {
  width: number;
  height: number;
  fps: number;
  /** Constant rate factor; lower is higher quality (18 is visually lossless-ish). */
  crf: number;
  preset: "ultrafast" | "veryfast" | "fast" | "medium" | "slow";
  videoCodec: "libx264" | "libvpx-vp9";
  audioCodec: "aac" | "libopus";
  audioBitrateKbps: number;
  container: "mp4" | "webm";
  presetName?: string;
}

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  width: 1280,
  height: 720,
  fps: 30,
  crf: 23,
  preset: "veryfast",
  videoCodec: "libx264",
  audioCodec: "aac",
  audioBitrateKbps: 160,
  container: "mp4",
};

export type RenderPhase = "probe" | "prepare" | "encode" | "finalize" | "done";
export type RenderStatus = "running" | "cancelled" | "error" | "done";

export interface RenderProgress {
  phase: RenderPhase;
  status: RenderStatus;
  /** 0..100, monotonic within a phase. */
  percent: number;
  frame?: number;
  fps?: number;
  speed?: number;
  timeSeconds?: number;
  message?: string;
}

export type RenderErrorCode =
  | "UNSUPPORTED_CODEC"
  | "CORRUPT_INPUT"
  | "MEMORY_LIMIT"
  | "FFMPEG_FAILED"
  | "CANCELLED"
  | "TIMEOUT"
  | "MISSING_CORE"
  | "INVALID_PROJECT"
  | "QUOTA_EXCEEDED";

export class RenderError extends Error {
  readonly code: RenderErrorCode;
  readonly details?: string;

  constructor(code: RenderErrorCode, message: string, details?: string) {
    super(message);
    this.name = "RenderError";
    this.code = code;
    this.details = details;
  }
}

/** Structural timeline shapes. EditorCore satisfies these without importing editor internals. */
export interface InputClip {
  id: string;
  name: string;
  kind: "video" | "image" | "audio";
  duration: number;
  width?: number;
  height?: number;
}

export interface InputSegment {
  id: string;
  clipId: string;
  in: number;
  out: number;
  fx?: {
    speed?: number;
    volume?: number;
    fadeIn?: number;
    fadeOut?: number;
    x?: number;
    y?: number;
    scale?: number;
    rotation?: number;
    crop?: number;
    brightness?: number;
    contrast?: number;
    saturation?: number;
    locked?: boolean;
  };
}

export interface InputElement {
  id: string;
  kind: "text" | "sticker" | "caption" | "video" | "image";
  clipId?: string;
  sourceIn?: number;
  start: number;
  duration: number;
  label?: string;
  text?: string;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  font?: string;
  fontSize?: number;
  color?: string;
  background?: boolean;
  filter?: string;
  fadeIn?: number;
  fadeOut?: number;
  animation?: string;
  locked?: boolean;
}

export interface InputAudioLayer {
  id: string;
  clipId: string;
  start: number;
  duration: number;
  sourceIn: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  muted?: boolean;
  ducking?: number;
}

export interface InputTransition {
  id: string;
  /** Segment before the boundary; null means the start of the project. */
  fromId: string | null;
  toId: string;
  type: string;
  duration: number;
}

export interface CompileInput {
  projectName?: string;
  clips: InputClip[];
  segments: InputSegment[];
  elements: InputElement[];
  audioLayers: InputAudioLayer[];
  transitions?: InputTransition[];
  /** Probed metadata keyed by clip id. */
  probes: Record<string, MediaProbe>;
  settings: ExportSettings;
  /** Resolves a MEMFS path for an input file. Defaults to `<clipId>.<ext>`. */
  inputPathFor?: (clipId: string, extension: string) => string;
  /** Output file path in MEMFS. Defaults to `output.<container>`. */
  outputPath?: string;
  /**
   * MEMFS path to a TrueType/OpenType font used by `drawtext`. FFmpeg.wasm has
   * no system fontconfig, so text overlays need a font file to be supplied.
   */
  fontPath?: string;
}

/** Deterministic output of the timeline → FFmpeg graph compiler. */
export interface FilterGraphPlan {
  /** Full argument vector, excluding the ffmpeg executable itself. */
  args: string[];
  filterComplex: string;
  videoMap: string;
  audioMap: string | null;
  /** MEMFS input paths keyed by clip id, in argument order. */
  inputs: { clipId: string; path: string }[];
  duration: number;
  notes: string[];
}

/** Minimal FFmpeg.wasm surface used by the render pipeline. */
export interface FFmpegClient {
  load(options?: {
    multithread?: boolean;
    coreURL?: string;
    wasmURL?: string;
    workerURL?: string;
  }): Promise<void>;
  isLoaded(): boolean;
  createDir(path: string): Promise<void>;
  writeFile(path: string, data: Uint8Array | string): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
  deleteFile(path: string): Promise<void>;
  listFiles(dir?: string): Promise<string[]>;
  /** Recent FFmpeg stderr lines, used to classify non-zero exits. */
  getLogTail?(): string;
  /** Resolves with the process exit code. Must honour AbortSignal when supported. */
  run(args: string[], signal?: AbortSignal): Promise<number>;
  onProgress(listener: (progress: RenderProgress) => void): () => void;
  terminate(): Promise<void>;
}

/** An isolated MEMFS directory layout for one render job. */
export interface JobWorkspace {
  jobId: string;
  root: string;
  input(clipId: string, extension: string): string;
  intermediate(name: string): string;
  output(extension: string): string;
  paths(): string[];
  dispose(client: FFmpegClient): Promise<void>;
}

export interface RenderRequest {
  timeline: CompileInput;
  files: Map<string, File> | Record<string, File>;
  /** Optional TTF/OTF font for drawtext overlays; FFmpeg.wasm has no system fonts. */
  font?: Blob | Uint8Array;
  settings?: Partial<ExportSettings>;
  client?: FFmpegClient;
  signal?: AbortSignal;
  onProgress?: (progress: RenderProgress) => void;
}

export interface RenderResult {
  blob: Blob;
  filename: string;
  plan: FilterGraphPlan;
  probes: Record<string, MediaProbe>;
}
