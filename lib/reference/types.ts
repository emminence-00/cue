import type { FilterPreset } from "@/lib/editor/presets";
import type { QAspect } from "@/lib/quick";

export type ReferencePlatform = "instagram" | "tiktok" | "youtube" | "direct";

/** What the server can learn about a posted video without downloading the whole file. */
export interface ReferenceMeta {
  url: string;
  canonical: string;
  platform: ReferencePlatform;
  title: string;
  author: string;
  thumbnail: string | null;
  /** Same-origin proxy URL for the media, safe to feed to a canvas. */
  mediaUrl: string | null;
  duration: number | null;
  width: number | null;
  height: number | null;
  /** Explains why playback could not be resolved (platforms block scraping). */
  note: string | null;
  /** Set for YouTube links, whose edit is decoded from public storyboard frames. */
  youtubeId?: string;
}

export type TransitionKind = "cut" | "fade" | "dissolve";

/**
 * Cheap per-sample heuristics captured during the same frame pass. All values
 * are plain numbers in 0..1 and align with the samples taken by the analyser,
 * so the replay engine can infer baked-in effects without a second decode.
 */
export interface VisualSignals {
  times: number[];
  lum: number[];
  grain: number[];
  vignette: number[];
  chroma: number[];
  scanline: number[];
  letterbox: number[];
  /** 8×5 edge-density grid per sample, row-major. */
  edgeGrid: number[][];
}

export interface StyleShot {
  start: number;
  end: number;
  transition: TransitionKind;
  /** 0..1 frame-to-frame change, used to decide zoom emphasis. */
  motion: number;
}

/** A decoded editing style — numbers, not pixels. Safe to hand to a model. */
export interface StyleProfile {
  label: string;
  source: string;
  title: string;
  author: string;
  duration: number;
  width: number;
  height: number;
  aspect: QAspect;
  shots: StyleShot[];
  avgShot: number;
  pace: "slow" | "medium" | "fast";
  filter: FilterPreset;
  captions: boolean;
  captionPosition: "lower" | "center";
  zoomPulse: boolean;
  palette: string[];
  contactSheet: string;
  /** Optional deeper signals used by the replay recipe engine. */
  visualSignals?: VisualSignals;
  metrics: {
    saturation: number;
    contrast: number;
    brightness: number;
    motion: number;
    cutCount: number;
    samples: number;
  };
}

export interface StyleInterpretation {
  name: string;
  description: string;
  filter: FilterPreset;
  pace: StyleProfile["pace"];
  captionStyle: string;
  tips: string[];
}

export interface RebuildOptions {
  matchPace: boolean;
  applyFilter: boolean;
  carryTransitions: boolean;
  addCaptions: boolean;
}
