/**
 * The auto-edit operations behind the assistant's "auto" commands: silence
 * removal, scene splitting, beat-synced cuts, highlight reels and music
 * ducking. Each one analyses the real media in the browser (bytes never leave
 * the page) and lands as ONE batch of existing reducer actions, so every auto
 * edit is a single undo step and goes through the same state machine as the
 * toolbar.
 *
 * These are deterministic heuristics over audio/frames — not trained models,
 * and never described as one.
 */

import { buildTimeline, clipMap, uid, type QClip, type QSegment } from "@/lib/quick";
import { projectDuration } from "@/lib/editor/duration";
import { MIN_CLIP } from "@/lib/editor/constants";
import type { EditorAction, EditorCore } from "@/lib/editor/types";
import type { TransitionType } from "@/lib/editor/effects";
import { findNamed, findSegment } from "@/lib/assistant/commands";
import type { AssistantCommand, CommandTarget, ResolvedCommand } from "@/lib/assistant/types";
import {
  beatTimesForClip,
  detectSceneCuts,
  energyScore,
  envelopeForClip,
  silentSpans,
  type Envelope,
} from "./analyze";

export interface AutoOutcome {
  resolved: ResolvedCommand[];
  failures: string[];
}

interface TimelineItem {
  index: number;
  seg: QSegment;
  clip: QClip;
  start: number;
  end: number;
  duration: number;
}

const fail = (message: string): AutoOutcome => ({ resolved: [], failures: [message] });

/** Envelope cache shared by one run — a clip reused twice decodes once. */
function envelopeCache() {
  const cache = new Map<string, Envelope | null>();
  return async (clip: QClip): Promise<Envelope | null> => {
    const hit = cache.get(clip.id);
    if (hit !== undefined) return hit;
    const env = await envelopeForClip(clip);
    cache.set(clip.id, env);
    return env;
  };
}

function timelineOf(core: EditorCore): TimelineItem[] {
  return buildTimeline(core.segments, clipMap(core.clips)) as TimelineItem[];
}

const speedOf = (seg: QSegment) => (seg.fx?.speed && seg.fx.speed > 0 ? seg.fx.speed : 1);

/**
 * "Remove the dead air" — CapCut's AutoCut. Quiet spans are lifted out of the
 * cut with padding so word tails survive; spans are removed back-to-front so
 * earlier timestamps stay valid inside the same batch.
 */
async function autoCut(
  core: EditorCore,
  opts: { sensitivity?: number; minSilence?: number; target?: CommandTarget },
): Promise<AutoOutcome> {
  const items = timelineOf(core);
  if (items.length === 0) return fail("There is nothing on the timeline to tighten yet.");

  const chosen = opts.target ? findSegment(core, opts.target) : null;
  const scoped = chosen ? [chosen.item as TimelineItem] : items;
  const analysable = scoped.filter((item) => item.clip.kind !== "image");
  if (analysable.length === 0) return fail("Still images have no audio to analyse.");

  const envelope = envelopeCache();
  const spans: { from: number; to: number }[] = [];
  for (const item of analysable) {
    const env = await envelope(item.clip);
    if (!env) continue;
    const speed = speedOf(item.seg);
    for (const span of silentSpans(env, {
      sensitivity: opts.sensitivity,
      minSilence: opts.minSilence,
      from: item.seg.in,
      to: item.seg.out,
    })) {
      const from = item.start + (span.from - item.seg.in) / speed;
      const to = item.start + (span.to - item.seg.in) / speed;
      if (to - from >= MIN_CLIP * 2) spans.push({ from, to });
    }
  }

  // Silence that runs across a cut becomes one clean removal, not two.
  spans.sort((a, b) => a.from - b.from);
  const merged: { from: number; to: number }[] = [];
  for (const span of spans) {
    const last = merged[merged.length - 1];
    if (last && span.from - last.to < 0.08) last.to = Math.max(last.to, span.to);
    else merged.push({ ...span });
  }

  const duration = projectDuration(core);
  const removed = merged.reduce((sum, span) => sum + (span.to - span.from), 0);
  if (merged.length === 0) {
    return fail("No dead air long enough to cut — the audio is already tight.");
  }
  if (removed > duration * 0.7) {
    return fail(
      `That reads as ${removed.toFixed(0)}s of silence in a ${duration.toFixed(0)}s cut. Try a lower sensitivity, or the audio may be too quiet to trust.`,
    );
  }

  const actions: EditorAction[] = [...merged]
    .reverse()
    .map((span) => ({ type: "removeRange" as const, from: span.from, to: span.to }));
  return {
    resolved: [
      {
        action: { type: "batch", actions },
        label: `Removed ${removed.toFixed(1)}s of silence (${merged.length} cut${merged.length === 1 ? "" : "s"})`,
      },
    ],
    failures: [],
  };
}

/**
 * "Split this into scenes" — hard-cut detection, then real split actions at
 * each change, ascending so every time stays valid inside the batch.
 */
async function splitScenes(
  core: EditorCore,
  target: CommandTarget | undefined,
  onFetch?: (label: string) => void,
): Promise<AutoOutcome> {
  const items = timelineOf(core);
  if (items.length === 0) return fail("Nothing on the timeline to split.");

  const found = target ? findSegment(core, target) : null;
  const item =
    (found?.item as TimelineItem | undefined) ??
    (items.find((i) => i.seg.id === core.selectedId) as TimelineItem | undefined) ??
    (items
      .filter((i) => i.clip.kind === "video")
      .sort((a, b) => b.duration - a.duration)[0] as TimelineItem | undefined) ??
    items[0];
  if (!item || item.clip.kind !== "video") {
    return fail("Scene detection needs a video clip — stills have no cuts to find.");
  }

  const speed = speedOf(item.seg);
  onFetch?.("Sampling frames for scene changes");
  const cuts = await detectSceneCuts(item.clip.url, item.seg.in, item.seg.out);
  if (cuts.length === 0) {
    return fail(`No hard scene changes found in ${item.clip.name}.`);
  }

  const actions: EditorAction[] = cuts.map((cut) => ({
    type: "split" as const,
    at: item.start + (cut - item.seg.in) / speed,
  }));
  return {
    resolved: [
      {
        action: { type: "batch", actions },
        label: `Split ${item.clip.name} into ${cuts.length + 1} scenes`,
      },
    ],
    failures: [],
  };
}

/**
 * "Cut on the beat" — the montage pass. The main sequence is retimed so each
 * clip spans a whole number of beats (weighted by its current length), with a
 * punch-in on every clip start and beat markers on the ruler for hand-tweaks.
 */
async function cutOnBeats(
  core: EditorCore,
  target: CommandTarget | undefined,
  onFetch?: (label: string) => void,
): Promise<AutoOutcome> {
  const items = timelineOf(core);
  if (items.length < 2) {
    return fail("Beat sync needs at least two clips on the main sequence.");
  }

  let music: QClip | null = target ? (findNamed(core.clips, target, null, (c) => c.name) ?? null) : null;
  if (!music) {
    const withAudio = core.clips.filter((clip) => Array.isArray(clip.peaks) && clip.peaks.length > 8);
    music =
      withAudio.filter((clip) => clip.kind === "audio").sort((a, b) => b.duration - a.duration)[0] ??
      withAudio.sort((a, b) => b.duration - a.duration)[0] ??
      null;
  }
  if (!music) {
    return fail("Import the music track first — I need a clip with audio to read the beat from.");
  }

  onFetch?.(`Reading the beat grid of ${music.name}`);
  const grid = await beatTimesForClip(music);
  if (!grid || grid.times.length < 4) {
    return fail(`No clear beat in ${music.name} — try a track with a steadier rhythm.`);
  }

  const layer = core.audioLayers.find((entry) => entry.clipId === music!.id);
  const offset = layer ? layer.start - layer.sourceIn : 0;
  // The horizon is the main sequence, not the whole project: beat sync snaps
  // the existing cut onto the grid, it does not stretch footage to fill the
  // music (a 22s cut under a 30s song keeps its own length).
  const sequenceEnd = items.reduce((sum, item) => sum + item.duration, 0);
  const gaps = grid.times
    .slice(1)
    .map((time, index) => time - grid!.times[index])
    .filter((gap) => gap > 0.05)
    .sort((a, b) => a - b);
  const period = gaps[Math.floor(gaps.length / 2)] || 0.5;
  const beats = grid.times.map((time) => time + offset).filter((time) => time >= -0.01 && time < sequenceEnd - 0.05);
  if (beats.length < items.length) {
    return fail(
      `Only ${beats.length} beats fit inside the ${sequenceEnd.toFixed(0)}s cut — ${items.length} clips need at least one each. Use a faster section of the track or fewer clips.`,
    );
  }

  // Weighted allocation: a 6s shot keeps roughly six times the beats of a 1s
  // shot, but every clip gets at least one full beat.
  const weights = items.map((item) => Math.max(0.05, item.duration));
  const weightSum = weights.reduce((sum, value) => sum + value, 0);
  const counts = items.map((_, index) => Math.max(1, Math.round((beats.length * weights[index]) / weightSum)));
  const bySize = counts.map((count, index) => ({ count, index })).sort((a, b) => b.count - a.count);
  let drift = beats.length - counts.reduce((sum, value) => sum + value, 0);
  let guard = 0;
  while (drift !== 0 && guard < 10_000) {
    const entry = bySize[guard % bySize.length];
    if (drift > 0) {
      counts[entry.index] += 1;
      drift -= 1;
    } else if (counts[entry.index] > 1) {
      counts[entry.index] -= 1;
      drift += 1;
    }
    guard += 1;
  }

  // Trims change every later start, so compute the new layout first and place
  // punch-ins on the retimed starts, not the old ones.
  const retimed: { seg: QSegment; in: number; out: number; start: number; duration: number }[] = [];
  let cursor = 0;
  let clamped = 0;
  items.forEach((item, index) => {
    const speed = speedOf(item.seg);
    const sourceSpan = counts[index] * period * speed;
    const available = item.clip.duration - item.seg.in;
    const nextOut = Math.min(item.clip.duration, item.seg.in + sourceSpan);
    if (sourceSpan > available + 0.001) clamped += 1;
    const out = Math.max(item.seg.in + MIN_CLIP, nextOut);
    const duration = (out - item.seg.in) / speed;
    retimed.push({ seg: item.seg, in: item.seg.in, out, start: cursor, duration });
    cursor += duration;
  });

  const actions: EditorAction[] = [];
  retimed.forEach((entry) => {
    if (Math.abs(entry.out - entry.seg.out) > 0.01) {
      actions.push({ type: "select", id: entry.seg.id });
      actions.push({ type: "trim", id: entry.seg.id, in: entry.in, out: entry.out });
    }
  });
  if (retimed.length <= 64) {
    retimed.forEach((entry) => {
      const base = entry.seg.fx?.scale ?? 1;
      const span = Math.min(0.28, entry.duration * 0.35);
      if (span < 0.05) return;
      actions.push({
        type: "addKeyframe",
        keyframe: { id: uid("kf"), targetId: entry.seg.id, property: "scale", time: entry.start, value: base, interpolation: "easeOut" },
      });
      actions.push({
        type: "addKeyframe",
        keyframe: {
          id: uid("kf"),
          targetId: entry.seg.id,
          property: "scale",
          time: entry.start + span,
          value: base * 1.12,
          interpolation: "easeOut",
        },
      });
    });
  }
  // Ruler markers on downbeats, CapCut-style, for hand alignment afterwards.
  for (let i = 0; i < beats.length && i < 192; i += 4) {
    actions.push({
      type: "addMarker",
      marker: { id: uid("beat"), time: beats[i], label: "beat" },
    });
  }

  const note = clamped > 0 ? ` (${clamped} shot${clamped === 1 ? "" : "s"} ran out of footage and keep their full length)` : "";
  return {
    resolved: [
      {
        action: { type: "batch", actions },
        label: `Synced ${items.length} cuts to ${beats.length} beats at ${grid.bpm} BPM${note}`,
      },
    ],
    failures: [],
  };
}

/**
 * "Make a 30 second highlight" — rank the segments by loudness (a decent
 * proxy for "something happens" in vlogs, sports and event footage), keep the
 * best until the target runtime is filled, drop the rest and put quick
 * alternating transitions on the new boundaries.
 */
async function highlightReel(core: EditorCore, runtime?: number): Promise<AutoOutcome> {
  const items = timelineOf(core);
  if (items.length < 2) {
    return fail("Highlights pick the best of several clips — add more footage first.");
  }
  const target = Math.max(5, Math.min(600, runtime ?? 30));
  const total = projectDuration(core);
  if (total <= target + 1) {
    return fail(`The cut is already ${total.toFixed(0)}s — under the ${target}s target.`);
  }

  const envelope = envelopeCache();
  const scored: { item: TimelineItem; score: number }[] = [];
  for (const item of items) {
    const env = item.clip.kind === "image" ? null : await envelope(item.clip);
    const loudness = env ? energyScore(env, item.seg.in, item.seg.out) : 0.4;
    const lengthBonus = item.duration >= 1.5 && item.duration <= 12 ? 0.12 : 0;
    scored.push({ item, score: loudness + lengthBonus });
  }
  scored.sort((a, b) => b.score - a.score);

  const keptIds = new Set<string>();
  let keptDuration = 0;
  for (const entry of scored) {
    if (keptDuration >= target) break;
    keptIds.add(entry.item.seg.id);
    keptDuration += entry.item.duration;
  }
  const removed = items.filter((item) => !keptIds.has(item.seg.id));
  if (removed.length === 0) return fail("Nothing to drop — every clip already fits the target.");

  const actions: EditorAction[] = [{ type: "removeMany", ids: removed.map((item) => item.seg.id) }];
  const keptInOrder = items.filter((item) => keptIds.has(item.seg.id));
  if (keptInOrder.length >= 3) {
    const kinds: TransitionType[] = ["dissolve", "whip"];
    keptInOrder.forEach((item, index) => {
      if (index === 0) return;
      actions.push({
        type: "addTransition",
        transition: {
          id: uid("tr"),
          fromId: keptInOrder[index - 1].seg.id,
          toId: item.seg.id,
          type: kinds[(index - 1) % 2],
          duration: 0.3,
          params: {},
        },
      });
    });
  }

  return {
    resolved: [
      {
        action: { type: "batch", actions },
        label: `Kept ${keptInOrder.length} best moments — ${keptDuration.toFixed(0)}s of the original ${total.toFixed(0)}s`,
      },
    ],
    failures: [],
  };
}

/**
 * "Duck the music under my voice" — sets the existing (and previously
 * unreachable) ducking property on audio layers, which audioLayerGain applies
 * in preview and export.
 */
function duckMusic(core: EditorCore, amount?: number): AutoOutcome {
  const target = Math.max(0.2, Math.min(0.95, amount ?? 0.65));
  if (core.audioLayers.length === 0) {
    return fail("No audio layers to duck — add the music as an audio layer first.");
  }
  // The video's own sound never sits on an audio lane, so with a single layer
  // that layer is the music bed. With several, the first added is most likely
  // the voiceover; the rest get ducked.
  const layers = core.audioLayers.length >= 2 ? core.audioLayers.slice(1) : core.audioLayers;
  const actions: EditorAction[] = layers.map((layer) => ({
    type: "updateAudioLayer" as const,
    id: layer.id,
    patch: { ducking: target },
  }));
  return {
    resolved: [
      {
        action: { type: "batch", actions },
        label: `Ducked ${layers.length} music layer${layers.length === 1 ? "" : "s"} to ${Math.round(target * 100)}% under the voice`,
      },
    ],
    failures: [],
  };
}

/** Resolve one auto command against the live core, in the browser. */
export async function runAutoCommand(
  cmd: AssistantCommand,
  core: EditorCore,
  onFetch?: (label: string) => void,
): Promise<AutoOutcome> {
  switch (cmd.type) {
    case "autoCut":
      return autoCut(core, { sensitivity: cmd.sensitivity, minSilence: cmd.minSilence, target: cmd.target });
    case "splitScenes":
      return splitScenes(core, cmd.target, onFetch);
    case "cutOnBeats":
      return cutOnBeats(core, cmd.target, onFetch);
    case "highlights":
      return highlightReel(core, cmd.runtime);
    case "duckMusic":
      return duckMusic(core, cmd.amount);
    default:
      return fail("That auto command isn't supported.");
  }
}
