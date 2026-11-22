import type { QAspect } from "@/lib/quick";
import type { FilterPreset } from "@/lib/editor/presets";

export type CaptionStyle = "discord" | "bold" | "minimal" | "caption" | "none";

/** A shot-length loop. The decoder cycles it to build the cut map. */
export interface ShotPattern {
  lengths: number[];
  /** Fraction of jitter applied to each shot length (0..1). */
  jitter: number;
}

/**
 * A style decoded from language. Numbers and labels only — no pixels, so it
 * can be produced locally or by a model and applied by the same reducer path.
 */
export interface StyleRecipe {
  id: string;
  name: string;
  creator: string | null;
  summary: string;
  /** Phrases that identify the style in a typed request. */
  aliases: string[];
  /** Weaker semantic cues used for scoring and for the decoded readout. */
  signals: string[];
  aspect: QAspect;
  grade: FilterPreset;
  cut: "hard" | "fade" | "dissolve";
  shots: ShotPattern;
  speed: number;
  /** Punch-in scale on accented shots; 1 disables it. */
  punchIn: number;
  captions: {
    style: CaptionStyle;
    position: "lower" | "center";
    usernames: string[];
    lines: string[];
  };
  /** Glyphs for reaction pops; empty disables them. */
  reactions: string[];
  audioNote: string | null;
  palette: string[];
}

/** The result of decoding a typed style request. */
export interface DecodedStyle {
  recipe: StyleRecipe;
  /** 0..1 — how strongly the prompt matched. */
  confidence: number;
  /** Aliases/signals that fired, shown back to the user. */
  matched: string[];
  /** Topic pulled out of "…about my cat" / "…called X", if any. */
  topic: string | null;
  /** Modifiers the request applied to the base recipe. */
  overrides: string[];
  /** Human-readable decoding decisions. */
  readout: string[];
}
