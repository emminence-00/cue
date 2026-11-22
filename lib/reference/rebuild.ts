import { MIN_CLIP } from "@/lib/editor/constants";
import { makeTextElement } from "@/lib/editor/factories";
import type { EditorCore, EditorElement } from "@/lib/editor/types";
import { uid, type QSegment } from "@/lib/quick";
import type { FilterPreset } from "@/lib/editor/presets";
import type { RebuildOptions, StyleProfile } from "./types";

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);

export interface RebuildResult {
  core: EditorCore;
  steps: string[];
}

/** Translate a decoded style into the editor's own state so it is one undoable action. */
export function buildRebuild(
  profile: StyleProfile,
  core: EditorCore,
  options: RebuildOptions,
): RebuildResult | null {
  const pool = core.clips.filter((clip) => clip.kind !== "audio" && clip.duration > MIN_CLIP);
  if (pool.length === 0 || profile.shots.length === 0) return null;

  const available = pool.reduce((sum, clip) => sum + clip.duration, 0);
  const target = clamp(profile.duration, 2, Math.max(2, available * 2));
  const scale = target / Math.max(0.2, profile.duration);
  const speed = options.matchPace
    ? profile.pace === "fast"
      ? 1.15
      : profile.pace === "slow"
        ? 0.9
        : 1
    : 1;
  const filter: FilterPreset | undefined = options.applyFilter ? profile.filter : undefined;

  const durations = profile.shots.map((shot) =>
    clamp((shot.end - shot.start) * scale, 0.25, 8),
  );

  const segments: QSegment[] = durations.map((duration, index) => {
    const shot = profile.shots[index];
    const clip = pool[index % pool.length];
    const span = clamp(duration * speed, MIN_CLIP, clip.duration);
    const maxIn = Math.max(0, clip.duration - span);
    const inPoint = maxIn > 0 ? (index * 0.618) % maxIn : 0;
    const emphasis = profile.zoomPulse && shot.motion > 0.45;

    return {
      id: uid("seg"),
      clipId: clip.id,
      in: inPoint,
      out: inPoint + span,
      fx: {
        ...(filter && filter !== "none" ? { filter } : {}),
        ...(speed !== 1 ? { speed } : {}),
        ...(emphasis ? { scale: 1.08 } : {}),
      },
    };
  });

  // A transition describes how a shot begins, so it also affects the previous shot's tail.
  if (options.carryTransitions) {
    segments.forEach((segment, index) => {
      if (index === 0) return;
      const transition = profile.shots[index].transition;
      if (transition === "cut") return;
      const length = transition === "fade" ? 0.3 : 0.18;
      segment.fx = { ...segment.fx, fadeIn: length };
      segments[index - 1].fx = { ...segments[index - 1].fx, fadeOut: length };
    });
  }

  let elements: EditorElement[] = [];
  if (options.addCaptions) {
    const words = profile.title
      .split(/\s+/)
      .map((word) => word.replace(/[^a-zA-Z0-9'’!?.,-]/g, ""))
      .filter((word) => word.length > 1)
      .slice(0, 12);
    const captions = words.length ? words : pool.map((clip) => clip.name.replace(/\.[^.]+$/, ""));
    let cursor = 0;

    elements = segments.flatMap((segment, index) => {
      const itemDuration = (segment.out - segment.in) / (segment.fx?.speed ?? 1);
      if (itemDuration < 0.5) return [];
      const element = makeTextElement(
        captions[index % captions.length].slice(0, 40),
        cursor,
        "caption",
      );
      cursor += itemDuration;
      return [{
        ...element,
        duration: Math.min(itemDuration - 0.05, 2.8),
        y: profile.captionPosition === "center" ? 0.62 : 0.83,
        fontSize: 0.06,
        bold: true,
        background: true,
        animation: "fade" as const,
        filter: "none" as const,
      }];
    });
  }

  const steps = [
    `Rebuilt ${segments.length} cuts from ${profile.metrics.cutCount || "the"} detected change points`,
    `${profile.pace} pacing · ${profile.avgShot.toFixed(2)}s average shot`,
    `Frame set to ${profile.aspect}`,
  ];
  if (filter && filter !== "none") steps.push(`Applied ${filter} grade`);
  if (options.carryTransitions) steps.push("Carried fades and dissolves across cuts");
  if (options.addCaptions && elements.length) steps.push(`Added ${elements.length} captions`);

  return {
    core: {
      ...core,
      projectName: `${profile.title.slice(0, 48) || "Reference"} — Cue rebuild`.slice(0, 80),
      segments,
      elements,
      // Style decoding is visual-only — keep the editor's own audio intact.
      audioLayers: core.audioLayers,
      selectedId: null,
      selectedElementId: null,
      selectedAudioId: null,
      multiSelectedIds: [],
      playhead: 0,
      playing: false,
      aspect: profile.aspect,
    },
    steps,
  };
}
