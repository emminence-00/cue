/**
 * "Brief → cut": turn a topic and a target runtime into a first-pass cut.
 *
 * Cue cannot generate or film footage, so a brief is assembled from freely
 * licensed stock — stills when footage does not exist — with slow Ken Burns
 * motion, timed captions and optional music. Everything is built from the
 * same primitives the timeline uses, and the whole cut lands as ONE batch
 * action, so a single undo removes it.
 */

export interface BriefBeat {
  /** Stock search phrase for this beat (visual nouns, not the whole topic). */
  query: string;
  /** On-screen caption; empty means the beat carries no text. */
  caption: string;
  /** Seconds this beat holds. */
  seconds: number;
}

export interface BriefPlan {
  topic: string;
  /** Target runtime in seconds. */
  runtime: number;
  beats: BriefBeat[];
  /** Music search phrase, or null for no music. */
  music: string | null;
  /** Who wrote the plan: the model, or the offline fallback. */
  source: "ai" | "local";
}

export interface BriefRequest {
  topic: string;
  runtime: number;
  music: boolean;
  /** Project output shape, e.g. "16:9" or "9:16" — beats suit the frame. */
  aspect?: string;
}

export const MIN_BRIEF_RUNTIME = 15;
export const MAX_BRIEF_RUNTIME = 300;
export const MIN_BRIEF_BEATS = 3;
/**
 * Denser cuts read as edits. A good 3-minute stills essay runs one shot every
 * 5–6 seconds (~30 beats); a scripted cut can push further with overlays.
 */
export const MAX_BRIEF_BEATS = 40;