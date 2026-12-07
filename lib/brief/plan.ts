/**
 * Offline beat planning — the deterministic half of "Brief → cut".
 *
 * Without a provider key the cut still works: equal-length beats built from
 * the topic, a title on the first beat only, and no invented facts. Fake
 * captions about a real person would be worse than no captions.
 */

import {
  MAX_BRIEF_BEATS,
  MAX_BRIEF_RUNTIME,
  MIN_BRIEF_BEATS,
  MIN_BRIEF_RUNTIME,
  type BriefPlan,
  type BriefRequest,
} from "./types";

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);

/** ~5s per beat keeps stills moving without strobing. */
export function briefBeatCount(runtime: number): number {
  return clamp(Math.round(runtime / 5), MIN_BRIEF_BEATS, MAX_BRIEF_BEATS);
}

export function clampRuntime(runtime: number): number {
  return clamp(Math.round(runtime), MIN_BRIEF_RUNTIME, MAX_BRIEF_RUNTIME);
}

export function planBriefLocally(request: BriefRequest): BriefPlan {
  const runtime = clampRuntime(request.runtime);
  const topic = request.topic.trim().slice(0, 80);
  const count = briefBeatCount(runtime);
  const seconds = runtime / count;

  // Vertical frames want subjects and portraits; landscape wants scenes.
  const spreads = request.aspect === "9:16"
    ? ["", " portrait", " portrait", " close up", " portrait"]
    : ["", " landscape", " street", " portrait", " crowd", " skyline"];
  const beats = Array.from({ length: count }, (_, index) => ({
    query: index === 0 ? topic : `${topic}${spreads[index % spreads.length]}`,
    caption: index === 0 ? topic : "",
    seconds,
  }));

  return {
    topic,
    runtime,
    beats,
    music: request.music ? "cinematic ambient music" : null,
    source: "local",
  };
}