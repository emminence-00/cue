/** Browser-local reference replay engine. No server routes, no media uploads. */

export { analyzeReplay } from "./analyze";
export type { ReplayAnalysis } from "./analyze";
export {
  analyzeBeats,
  decodeAudio,
  detectGrid,
  gridFromVisualMarks,
  monoMix,
  onsetEnvelope,
} from "./beats";
export { buildReplayCore } from "./rebuild";
export type { ReplayRebuildInput, ReplayRebuildResult } from "./rebuild";
export {
  effectsFromSignals,
  gradeFromProfile,
  overlaysFromSignals,
  recipeFromProfile,
} from "./visual";
export * from "./types";
