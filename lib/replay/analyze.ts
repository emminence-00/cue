/**
 * Top-level replay analysis. Everything happens in the browser: the reference
 * file is decoded locally for frames and audio, then reduced to a plain recipe.
 */

import { analyzeReferenceVideo } from "@/lib/reference/analyze";
import type { StyleProfile } from "@/lib/reference/types";
import { analyzeBeats } from "./beats";
import type { ReplayRecipe } from "./types";
import { recipeFromProfile } from "./visual";

export interface ReplayAnalysis {
  recipe: ReplayRecipe;
  /** The existing style profile, reused by the panel's readback. */
  profile: StyleProfile;
}

export async function analyzeReplay(input: {
  file: Blob;
  name?: string;
  onProgress?: (percent: number, label: string) => void;
}): Promise<ReplayAnalysis> {
  const { file, name, onProgress } = input;
  const label = name || "Reference video";
  const url = URL.createObjectURL(file);

  try {
    const profile = await analyzeReferenceVideo({
      src: url,
      meta: { title: label },
      // Replay must cover the whole reference, not the 45s preview window.
      maxSeconds: 3600,
      onProgress: (percent, step) => onProgress?.(Math.round(percent * 0.7), step),
    });

    const visualMarks = profile.shots.slice(1).map((shot) => shot.start);
    const beats = await analyzeBeats({
      blob: file,
      duration: profile.duration,
      visualMarks,
      onProgress: (percent, step) => onProgress?.(70 + Math.round(percent * 0.3), step),
    });

    return { recipe: recipeFromProfile(profile, beats, label), profile };
  } finally {
    URL.revokeObjectURL(url);
  }
}
