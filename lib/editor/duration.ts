/**
 * Project length, including everything that lives on the timeline.
 *
 * `totalDuration()` only measures the main sequence. Text, overlay and audio
 * layers can start later or outlive the last clip, so clamps, playback, ruler
 * sizing and export all have to use the furthest end of any content instead.
 */
import { totalDuration } from "@/lib/quick";
import type { EditorCore } from "./types";

export function projectDuration(core: EditorCore): number {
  let end = totalDuration(core.segments, new Map(core.clips.map((c) => [c.id, c])));
  for (const element of core.elements) end = Math.max(end, element.start + element.duration);
  for (const layer of core.audioLayers) end = Math.max(end, layer.start + layer.duration);
  for (const marker of core.markers) end = Math.max(end, marker.time);
  return Math.max(0, end);
}
