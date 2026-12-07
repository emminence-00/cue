/**
 * The replay recipe: a serialisable description of what an edit engine decoded
 * from a reference video. No pixels, no DOM objects, no functions — safe to
 * store with a .cue project or show as a readback in the panel.
 *
 * "Replay" means the reference file itself is used as the source, so the
 * rendered frames stay pixel-identical. The recipe describes the baked-in
 * filters/effects/overlays so they can be inspected and edited, rather than
 * being applied a second time on top of the source.
 */

import type { FilterPreset } from "@/lib/editor/presets";
import type { EffectType, TransitionType } from "@/lib/editor/effects";
import type { QAspect } from "@/lib/quick";

/** 0..1 confidence attached to every heuristic decision. */
export type Confidence = number;

export interface BeatMap {
  /** Estimated tempo. 0 when no grid could be found. */
  bpm: number;
  confidence: Confidence;
  /** Time of the first beat, in seconds. */
  offset: number;
  /** Beat times in seconds, clamped to the reference duration. */
  times: number[];
  /** Indices into `times` for downbeats (every fourth beat). */
  downbeats: number[];
  source: "audio" | "visual" | "none";
}

/** A decoded look. Intensities are estimates, not the original authoring values. */
export interface GradeSignature {
  preset: FilterPreset;
  saturation: number;
  contrast: number;
  brightness: number;
  /** -1 cool .. +1 warm. */
  temperature: number;
  palette: string[];
}

export interface EffectSignature {
  type: EffectType;
  /** 0..1 estimated strength. */
  intensity: number;
  confidence: Confidence;
  note?: string;
}

export interface OverlaySignature {
  kind: "caption" | "sticker" | "watermark" | "frame";
  /** Normalised frame coordinates, 0..1. */
  x: number;
  y: number;
  width: number;
  height: number;
  firstSeen: number;
  /** Fraction of sampled frames where the region was present. */
  coverage: number;
  confidence: Confidence;
  /** Editable placeholder text for a replacement overlay. */
  suggestion: string;
}

export interface ReplayShot {
  start: number;
  end: number;
  /** How this shot begins. Applied as a real Transition during rebuild. */
  transition: TransitionType;
  transitionDuration: number;
  /** 0..1 frame-to-frame change inside the shot. */
  motion: number;
  zoomPulse: boolean;
  grade: GradeSignature;
  effects: EffectSignature[];
  /** Index of the nearest detected beat, when a beat grid exists. */
  anchoredBeat: number | null;
}

export interface ReplayRecipe {
  version: 1;
  label: string;
  source: {
    name: string;
    duration: number;
    width: number;
    height: number;
    aspect: QAspect;
  };
  shots: ReplayShot[];
  beats: BeatMap;
  overlays: OverlaySignature[];
  global: {
    grade: GradeSignature;
    effects: EffectSignature[];
    /** Fraction of frame height occupied by black bars, top + bottom. */
    letterbox: number;
  };
  /** Overall confidence 0..1. */
  confidence: Confidence;
  /** Honest limits of pixel-based decoding, shown in the panel readback. */
  notes: string[];
}

export interface ReplayOptions {
  /** Split the timeline at decoded shot boundaries. */
  matchShots: boolean;
  /** Record decoded transitions as inactive, editable Transition objects. */
  matchTransitions: boolean;
  /** Add a marker on every detected beat, plus downbeat markers. */
  matchBeats: boolean;
  /** Add editable overlay proxies where a caption/sticker was detected. */
  matchOverlays: boolean;
  /**
   * Re-apply decoded grade/effects. Off by default: the reference already
   * contains them, so re-applying would double them and break pixel fidelity.
   * The decoded look is still attached to each shot as inactive effects.
   */
  reapplyLook: boolean;
}

export const DEFAULT_REPLAY_OPTIONS: ReplayOptions = {
  matchShots: true,
  matchTransitions: true,
  matchBeats: true,
  matchOverlays: true,
  reapplyLook: false,
};

export const clamp = (n: number, min: number, max: number): number => Math.min(Math.max(n, min), max);
