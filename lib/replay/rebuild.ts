/**
 * Recipe → editor state. Replay keeps the reference file as the source, so the
 * rendered frames are the original frames; the recipe becomes editable timeline
 * structure (shot cuts, transitions, beat markers, overlay slots).
 */

import type { ClipEffect, EffectType } from "@/lib/editor/effects";
import { makeTextElement } from "@/lib/editor/factories";
import type { EditorCore, EditorElement, Marker, Transition } from "@/lib/editor/types";
import { uid, type QSegment, type SegmentFX } from "@/lib/quick";
import { clamp, type ReplayOptions, type ReplayRecipe, type ReplayShot } from "./types";

export interface ReplayRebuildInput {
  recipe: ReplayRecipe;
  core: EditorCore;
  /** The imported reference clip, already added to `core.clips`. */
  referenceClipId: string;
  options: ReplayOptions;
}

export interface ReplayRebuildResult {
  core: EditorCore;
  steps: string[];
}

/** Translate a decoded recipe into one undoable `replaceCore` payload. */
export function buildReplayCore(input: ReplayRebuildInput): ReplayRebuildResult | null {
  const { recipe, core, referenceClipId, options } = input;
  const clip = core.clips.find((item) => item.id === referenceClipId && item.kind !== "audio");
  if (!clip) return null;

  const duration = clamp(Math.min(recipe.source.duration, clip.duration), 0.2, 3600);
  const shots = options.matchShots && recipe.shots.length
    ? recipe.shots
    : [{
        start: 0,
        end: duration,
        transition: "cut" as const,
        transitionDuration: 0,
        motion: 0,
        zoomPulse: false,
        grade: recipe.global.grade,
        effects: recipe.global.effects,
        anchoredBeat: null,
      }];

  /**
   * Every decoded effect becomes a real ClipEffect. It stays disabled because
   * the reference frames already contain it; a single toggle in Properties
   * turns it into an active edit. Grade estimates are represented by disabled
   * brightness/contrast/saturation effects with the decoded values in params.
   */
  function decodedEffects(shot: ReplayShot): ClipEffect[] {
    const list: ClipEffect[] = shot.effects.map((signature) => ({
      id: uid("fx"),
      type: signature.type,
      enabled: false,
      intensity: clamp(signature.intensity, 0, 1),
      params: {
        decoded: 1,
        confidence: clamp(signature.confidence, 0, 1),
        ...(signature.note ? { note: signature.note } : {}),
      },
    }));
    if (options.reapplyLook) return list;

    const gradeProxies: [EffectType, number][] = [
      ["brightness", shot.grade.brightness],
      ["contrast", shot.grade.contrast],
      ["saturation", shot.grade.saturation],
    ];
    for (const [type, value] of gradeProxies) {
      list.push({
        id: uid("fx"),
        type,
        enabled: false,
        intensity: clamp(value, 0, 1),
        params: {
          decoded: 1,
          preset: shot.grade.preset,
          temperature: shot.grade.temperature,
          palette: shot.grade.palette.slice(0, 6).join(" "),
        },
      });
    }
    return list;
  }

  const segments: QSegment[] = shots.map((shot) => {
    const start = clamp(shot.start, 0, duration - 0.05);
    const end = clamp(shot.end, start + 0.05, duration);
    const effects = decodedEffects(shot);
    const fx: SegmentFX = { effects };

    // Opt-in only: reusing the decoded look on the reference itself doubles it.
    if (options.reapplyLook) {
      if (shot.grade.preset !== "none") fx.filter = shot.grade.preset;
      fx.brightness = shot.grade.brightness;
      fx.contrast = shot.grade.contrast;
      fx.saturation = shot.grade.saturation;
      for (const effect of effects) effect.enabled = true;
    }
    return { id: uid("seg"), clipId: referenceClipId, in: start, out: end, fx };
  });

  // Decoded transitions are recorded with their real type and duration but
  // inactive. Adding fade envelopes here would change the reference frames.
  const transitions: Transition[] = [];
  if (options.matchTransitions) {
    shots.forEach((shot, index) => {
      if (index === 0 || shot.transition === "cut" || !segments[index]) return;
      transitions.push({
        id: uid("tr"),
        fromId: segments[index - 1].id,
        toId: segments[index].id,
        type: shot.transition,
        duration: clamp(shot.transitionDuration || 0.2, 0.05, 2),
        enabled: false,
        params: { source: "decoded" },
      });
    });
  }

  const markers: Marker[] = [];
  if (options.matchBeats) {
    recipe.beats.times.slice(0, 400).forEach((time, index) => {
      const downbeat = index % 4 === 0;
      markers.push({
        id: uid("mk"),
        time: clamp(time, 0, duration),
        label: downbeat ? `Downbeat ${index / 4 + 1}` : `Beat ${index + 1}`,
        color: downbeat ? "#fafafa" : "#737373",
      });
    });
  }
  recipe.shots.slice(0, 200).forEach((shot, index) => {
    markers.push({
      id: uid("mk"),
      time: clamp(shot.start, 0, duration),
      label: `Shot ${index + 1}`,
      color: "#a3a3a3",
    });
  });

  let elements: EditorElement[] = [];
  if (options.matchOverlays) {
    elements = recipe.overlays.map((overlay, index) => {
      const base = makeTextElement(overlay.suggestion, overlay.firstSeen, "caption");
      return {
        ...base,
        label: `Overlay slot ${index + 1} — ${overlay.kind}`,
        x: clamp(overlay.x + overlay.width / 2, 0, 1),
        y: clamp(overlay.y + overlay.height / 2, 0, 1),
        scale: clamp(overlay.width * 4, 0.4, 2),
        duration: Math.max(0.5, Math.min(3, duration - overlay.firstSeen)),
        // Hidden by default: the original overlay is already baked into the
        // replay source. Raise opacity after replacing its text/art.
        opacity: 0,
        filter: "none",
        animation: "none" as const,
        fontSize: 0.055,
        bold: true,
        background: true,
      };
    });
  }

  const steps = [
    `Replaying ${recipe.source.name} as the source — ${duration.toFixed(2)}s of original frames`,
    `Rebuilt ${segments.length} ${segments.length === 1 ? "span" : "shots"} from decoded boundaries`,
  ];
  if (options.matchBeats && recipe.beats.times.length) {
    steps.push(`${recipe.beats.bpm} BPM · ${recipe.beats.times.length} beat markers from ${recipe.beats.source} analysis`);
  }
  if (options.matchTransitions && transitions.length) {
    steps.push(`Recorded ${transitions.length} decoded transitions (inactive until enabled)`);
  }
  if (options.matchOverlays && elements.length) {
    steps.push(`Added ${elements.length} editable overlay slots (hidden over the baked-in art)`);
  }
  steps.push(
    options.reapplyLook
      ? "Re-applied the decoded look on top of the reference frames"
      : "Attached decoded grades/effects to each shot as inactive, editable effects",
  );

  return {
    core: {
      ...core,
      projectName: `${recipe.label.slice(0, 48) || "Reference"} — Replay`.slice(0, 80),
      segments,
      elements,
      // The reference clip's own audio plays through the main video element in
      // both preview and export. Stale audio layers would double it.
      audioLayers: [],
      markers,
      transitions,
      // Keyframes target ids from the previous timeline, so they cannot survive
      // a full rebuild.
      keyframes: [],
      selectedId: null,
      selectedElementId: null,
      selectedAudioId: null,
      multiSelectedIds: [],
      playhead: 0,
      playing: false,
      aspect: recipe.source.aspect,
      inPoint: null,
      outPoint: null,
    },
    steps,
  };
}
