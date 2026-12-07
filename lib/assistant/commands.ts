import {
  ASPECTS,
  buildTimeline,
  canvasPreset,
  clipMap,
  uid,
  type QAspect,
  type SegmentFX,
} from "@/lib/quick";
import { projectDuration } from "@/lib/editor/duration";
import { MIN_CLIP } from "@/lib/editor/reducer";
import { DEFAULT_COLOR_GRADE, type ColorGrade } from "@/lib/editor/color";
import { DEFAULT_CUTOUT, MASKS, type CutoutSettings } from "@/lib/editor/cutout";
import { DEFAULT_REFRAME, DEFAULT_STABILIZE } from "@/lib/editor/frameTools";
import {
  BLEND_MODES,
  EFFECTS,
  INTERPOLATIONS,
  KEYFRAME_PROPERTIES,
  TRANSITIONS,
  type ClipEffect,
  type Interpolation,
  type KeyframeProperty,
  type Transition,
} from "@/lib/editor/effects";
import type {
  AudioLayer,
  EditorAction,
  EditorCore,
  EditorElement,
} from "@/lib/editor/types";
import type { FilterPreset } from "@/lib/editor/presets";
import {
  buildCounterKeyframes,
  counterSteps,
} from "@/lib/editor/counter";
import type { CounterEffect, CounterFormat } from "@/lib/editor/effects";
import type {
  AssistantCommand,
  CommandTarget,
  CounterRequest,
  ResolvedCommand,
  SafeAudioFxPatch,
  SafeFlagPatch,
  SafeGradePatch,
} from "./types";

const ASPECT_VALUES = Object.keys(ASPECTS) as QAspect[];
const ASPECT_ALIASES: Record<string, QAspect> = {
  widescreen: "16:9", landscape: "16:9", horizontal: "16:9", hd: "16:9",
  square: "1:1", portrait: "9:16", vertical: "9:16", story: "9:16",
  classic: "4:3", ultrawide: "21:9", cinematic: "21:9",
  youtube: "yt-1080p", "1080p": "yt-1080p", fhd: "yt-1080p",
  "4k": "yt-4k", uhd: "yt-4k", shorts: "yt-shorts",
  instagram: "ig-post", "ig-feed": "ig-post", tiktok: "tiktok", snapchat: "snapchat",
  thumbnail: "yt-thumb", cover: "yt-thumb", "album-art": "album-cover",
  "podcast-art": "podcast-cover", "book": "book-cover", banner: "fb-cover",
};

function resolveAspect(value: string): QAspect | null {
  const key = value.toLowerCase().trim().replace(/\s+/g, "-");
  if (ASPECT_VALUES.includes(key as QAspect)) return key as QAspect;
  const alias = ASPECT_ALIASES[key];
  return alias && ASPECT_VALUES.includes(alias) ? alias : null;
}

const FILTER_VALUES = new Set(["none", "mono", "film", "cool", "warm", "punch", "soft", "fade"]);
const ELEMENT_KINDS = new Set(["text", "sticker", "caption", "video", "image"]);
const ANIMATIONS = new Set<string>(["none", "fade", "slide", "zoom"]);
const EFFECT_VALUES = new Set(EFFECTS.map((effect) => effect.id));
const TRANSITION_VALUES = new Set(TRANSITIONS.map((transition) => transition.id));
const BLEND_VALUES = new Set(BLEND_MODES.map((mode) => mode.id));
const MASK_VALUES = new Set(MASKS.map((mask) => mask.id));
const INTERPOLATION_VALUES = new Set(INTERPOLATIONS.map((mode) => mode.id));
const RAMP_CURVES = new Set(["montage", "hero", "bullet"]);
const COUNTER_EFFECT_VALUES = new Set<CounterEffect>(["none", "pop", "slam", "glow"]);
const KEYFRAME_RANGES = new Map<KeyframeProperty, { min: number; max: number }>(
  KEYFRAME_PROPERTIES.map((property) => [property.id, { min: property.min, max: property.max }]),
);
const clamp = (n: number, min: number, max: number) =>
  Math.min(Math.max(n, min), max);

/** Models may emit a named colour, a #rgb or a #rrggbb value. Only hex is stored. */
function safeColor(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const value = raw.trim().toLowerCase();
  const named: Record<string, string> = {
    green: "#00b140", blue: "#0000ff", red: "#ff0000", white: "#ffffff",
    black: "#000000", yellow: "#ffff00", magenta: "#ff00ff", cyan: "#00ffff",
  };
  if (named[value]) return named[value];
  if (/^#[0-9a-f]{6}$/.test(value)) return value;
  if (/^#[0-9a-f]{3}$/.test(value)) {
    return `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`;
  }
  return fallback;
}

type TargetKind = "segment" | "element" | "audio";
interface ResolvedTarget {
  id: string;
  kind: TargetKind;
  label: string;
}

/** Resolve a command target across clips, overlays and audio layers. */
function resolveTarget(core: EditorCore, target: CommandTarget): ResolvedTarget | null {
  const segment = findSegment(core, target);
  if (segment) {
    const clip = core.clips.find((c) => c.id === segment.item.clip.id);
    return { id: segment.id, kind: "segment", label: clip?.name ?? `clip ${segment.index + 1}` };
  }
  const element = findNamed(
    core.elements,
    target,
    core.selectedElementId,
    (e) => `${e.label} ${e.text ?? ""}`,
  );
  if (element) return { id: element.id, kind: "element", label: element.label };
  const nameOf = (layer: AudioLayer) =>
    core.clips.find((clip) => clip.id === layer.clipId)?.name ?? layer.id;
  const audio = findNamed(core.audioLayers, target, core.selectedAudioId, nameOf);
  if (audio) return { id: audio.id, kind: "audio", label: nameOf(audio) };
  return null;
}

function effectsFor(core: EditorCore, target: ResolvedTarget): ClipEffect[] {
  if (target.kind === "segment") {
    return core.segments.find((s) => s.id === target.id)?.fx?.effects ?? [];
  }
  if (target.kind === "element") {
    return core.elements.find((e) => e.id === target.id)?.effects ?? [];
  }
  return core.audioLayers.find((a) => a.id === target.id)?.effects ?? [];
}

/** Turn a target-agnostic patch into the reducer action for that target family. */
function patchAction(target: ResolvedTarget, patch: Record<string, unknown>): EditorAction {
  if (target.kind === "segment") {
    return { type: "segmentFX", id: target.id, patch: patch as Partial<SegmentFX> };
  }
  if (target.kind === "element") {
    return { type: "updateElement", id: target.id, patch: patch as Partial<EditorElement> };
  }
  return { type: "updateAudioLayer", id: target.id, patch: patch as Partial<AudioLayer> };
}

function gradeFor(core: EditorCore, target: ResolvedTarget): ColorGrade {
  const existing =
    target.kind === "segment"
      ? core.segments.find((s) => s.id === target.id)?.fx?.grade
      : target.kind === "element"
        ? core.elements.find((e) => e.id === target.id)?.grade
        : undefined;
  return { ...DEFAULT_COLOR_GRADE, ...(existing ?? {}) };
}

function safeGrade(patch: SafeGradePatch | undefined, base: ColorGrade): ColorGrade | null {
  if (!patch || typeof patch !== "object") return null;
  const grade: ColorGrade = { ...base };
  const bounds: [keyof SafeGradePatch, number, number][] = [
    ["exposure", -0.9, 1], ["contrast", -1, 1], ["saturation", -1, 1],
    ["temperature", -1, 1], ["tint", -1, 1], ["highlights", -1, 1],
    ["shadows", -1, 1], ["vignette", 0, 1],
  ];
  let changed = false;
  for (const [key, min, max] of bounds) {
    const value = patch[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      (grade as unknown as Record<string, number>)[key] = clamp(value, min, max);
      changed = true;
    }
  }
  return changed ? grade : null;
}

function safeCutout(core: EditorCore, target: ResolvedTarget): CutoutSettings {
  const existing =
    target.kind === "segment"
      ? core.segments.find((s) => s.id === target.id)?.fx?.cutout
      : target.kind === "element"
        ? core.elements.find((e) => e.id === target.id)?.cutout
        : undefined;
  return { ...DEFAULT_CUTOUT, ...(existing ?? {}), strokes: existing?.strokes ?? [] };
}

function safeFlags(raw: SafeFlagPatch | undefined): Partial<SegmentFX> | null {
  if (!raw || typeof raw !== "object") return null;
  const patch: Partial<SegmentFX> = {};
  if (typeof raw.freeze === "boolean") patch.freeze = raw.freeze;
  if (typeof raw.reverse === "boolean") patch.reverse = raw.reverse;
  if (typeof raw.loop === "boolean") patch.loop = raw.loop;
  if (raw.rampCurve && RAMP_CURVES.has(raw.rampCurve)) patch.rampCurve = raw.rampCurve;
  const ramp = raw.speedRamp;
  if (
    ramp && typeof ramp === "object" &&
    typeof ramp.start === "number" && Number.isFinite(ramp.start) &&
    typeof ramp.end === "number" && Number.isFinite(ramp.end)
  ) {
    patch.speedRamp = { start: clamp(ramp.start, 0.1, 4), end: clamp(ramp.end, 0.1, 4) };
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

function safeAudioFx(raw: SafeAudioFxPatch | undefined): Partial<AudioLayer> | null {
  if (!raw || typeof raw !== "object") return null;
  const patch: Partial<AudioLayer> = {};
  if (typeof raw.noiseReduction === "number" && Number.isFinite(raw.noiseReduction)) {
    patch.noiseReduction = clamp(raw.noiseReduction, 0, 1);
  }
  if (typeof raw.normalize === "boolean") patch.normalize = raw.normalize;
  if (typeof raw.pitch === "number" && Number.isFinite(raw.pitch)) patch.pitch = clamp(raw.pitch, 0.5, 2);
  if (typeof raw.ducking === "number" && Number.isFinite(raw.ducking)) patch.ducking = clamp(raw.ducking, 0, 1);
  return Object.keys(patch).length > 0 ? patch : null;
}

/** Shared with the auto-edit resolver so targets mean the same thing everywhere. */
export function findSegment(core: EditorCore, target: CommandTarget) {
  const items = buildTimeline(core.segments, clipMap(core.clips));
  if (target === "selected") {
    const found = items.find((i) => i.seg.id === core.selectedId);
    return found ? { id: found.seg.id, index: found.index, item: found } : null;
  }
  if (target === "first") return items[0] ? { id: items[0].seg.id, index: 0, item: items[0] } : null;
  if (target === "last") {
    const last = items[items.length - 1];
    return last ? { id: last.seg.id, index: items.length - 1, item: last } : null;
  }
  if (typeof target === "number") {
    const index = clamp(Math.round(target) - 1, 0, items.length - 1);
    const item = items[index];
    return item ? { id: item.seg.id, index, item } : null;
  }
  const name = String(target).toLowerCase().trim();
  const item =
    items.find((i) => i.clip.name.toLowerCase() === name) ??
    items.find((i) => i.clip.name.toLowerCase().includes(name));
  return item ? { id: item.seg.id, index: item.index, item } : null;
}

/** Shared with the auto-edit resolver so targets mean the same thing everywhere. */
export function findNamed<T extends { id: string }>(
  list: T[],
  target: CommandTarget,
  selectedId: string | null,
  labelOf: (item: T) => string,
) {
  if (target === "selected") return list.find((i) => i.id === selectedId) ?? null;
  if (target === "first") return list[0] ?? null;
  if (target === "last") return list[list.length - 1] ?? null;
  if (typeof target === "number") {
    return list[clamp(Math.round(target) - 1, 0, list.length - 1)] ?? null;
  }
  const q = String(target).toLowerCase().trim();
  // Stock imports hand us the freshly created clip id; named/target commands
  // hand us a label or 1-based number. Support both so imported assets can be
  // placed on a timeline, overlay or audio lane in the same batch.
  return (
    list.find((i) => i.id.toLowerCase() === q) ??
    list.find((i) => labelOf(i).toLowerCase().includes(q)) ??
    null
  );
}

/** Only known, bounded fields survive a model-generated FX patch. */
function safeFx(raw: unknown): SegmentFX | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  const num = (key: string, min: number, max: number) => {
    const value = r[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      patch[key] = clamp(value, min, max);
    }
  };
  if (typeof r.filter === "string" && FILTER_VALUES.has(r.filter)) patch.filter = r.filter;
  num("speed", 0.1, 4);
  num("volume", 0, 2);
  num("fadeIn", 0, 30);
  num("fadeOut", 0, 30);
  num("x", 0, 1);
  num("y", 0, 1);
  num("scale", 0.1, 8);
  num("rotation", -360, 360);
  num("opacity", 0, 1);
  num("crop", 0, 0.5);
  return Object.keys(patch).length > 0 ? (patch as SegmentFX) : null;
}

function safeElementPatch(raw: unknown): Partial<EditorElement> | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  if (typeof r.label === "string") patch.label = r.label.slice(0, 80);
  if (typeof r.text === "string") patch.text = r.text.slice(0, 300);
  if (typeof r.color === "string") patch.color = r.color.slice(0, 40);
  if (typeof r.align === "string" && ["left", "center", "right"].includes(r.align)) patch.align = r.align;
  if (typeof r.font === "string" && ["sans", "serif", "mono"].includes(r.font)) patch.font = r.font;
  if (typeof r.background === "boolean") patch.background = r.background;
  if (typeof r.bold === "boolean") patch.bold = r.bold;
  if (typeof r.animation === "string" && ANIMATIONS.has(r.animation)) patch.animation = r.animation;
  if (typeof r.filter === "string" && FILTER_VALUES.has(r.filter)) patch.filter = r.filter;
  const num = (key: string, min: number, max: number) => {
    const value = r[key];
    if (typeof value === "number" && Number.isFinite(value)) patch[key] = clamp(value, min, max);
  };
  num("start", 0, 100000);
  num("duration", MIN_CLIP, 100000);
  num("x", 0, 1);
  num("y", 0, 1);
  num("scale", 0.1, 8);
  num("rotation", -360, 360);
  num("opacity", 0, 1);
  num("fontSize", 0.02, 0.3);
  return Object.keys(patch).length > 0 ? (patch as Partial<EditorElement>) : null;
}

function safeAudioPatch(raw: unknown, total: number): Partial<AudioLayer> | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  const num = (key: string, min: number, max: number) => {
    const value = r[key];
    if (typeof value === "number" && Number.isFinite(value)) patch[key] = clamp(value, min, max);
  };
  num("volume", 0, 2);
  num("fadeIn", 0, 30);
  num("fadeOut", 0, 30);
  num("start", 0, Math.max(0, total));
  num("duration", MIN_CLIP, Math.max(MIN_CLIP, total));
  if (typeof r.lane === "number" && Number.isInteger(r.lane) && r.lane >= 1 && r.lane <= 12) patch.lane = r.lane;
  return Object.keys(patch).length > 0 ? (patch as Partial<AudioLayer>) : null;
}

/** Turn model commands into editor actions. Nothing here touches the DOM. */
export function resolveCommands(
  commands: AssistantCommand[],
  core: EditorCore,
): ResolvedCommand[] {
  const total = projectDuration(core);
  const items = buildTimeline(core.segments, clipMap(core.clips));
  const out: ResolvedCommand[] = [];

  for (const cmd of commands) {
    if (!cmd || typeof cmd !== "object") continue;

    switch (cmd.type) {
      case "split": {
        if (!Number.isFinite(cmd.at)) break;
        const at = clamp(cmd.at, 0, total);
        out.push({ action: { type: "split", at }, label: `Split at ${at.toFixed(1)}s` });
        break;
      }

      case "trim": {
        const found = findSegment(core, cmd.target);
        if (!found) break;
        const { item, index } = found;
        let nextIn = item.seg.in;
        let nextOut = item.seg.out;
        if (typeof cmd.in === "number" && Number.isFinite(cmd.in)) {
          nextIn = clamp(cmd.in, 0, nextOut - MIN_CLIP);
        }
        if (typeof cmd.out === "number" && Number.isFinite(cmd.out)) {
          nextOut = clamp(cmd.out, nextIn + MIN_CLIP, item.clip.duration);
        }
        if (typeof cmd.shortenBy === "number" && cmd.shortenBy > 0 && cmd.shortenBy < 1) {
          nextOut = nextIn + (nextOut - nextIn) * (1 - cmd.shortenBy);
          nextOut = Math.max(nextOut, nextIn + MIN_CLIP);
        }
        out.push({
          action: { type: "batch", actions: [
            { type: "select", id: found.id },
            { type: "trim", id: found.id, in: nextIn, out: nextOut },
          ] },
          label: `Trimmed clip ${index + 1} to ${(nextOut - nextIn).toFixed(1)}s`,
        });
        break;
      }

      case "remove": {
        const found = findSegment(core, cmd.target);
        if (!found) break;
        out.push({ action: { type: "remove", id: found.id }, label: `Removed clip ${found.index + 1}` });
        break;
      }

      case "duplicate": {
        const found = findSegment(core, cmd.target);
        if (!found) break;
        out.push({
          action: { type: "batch", actions: [
            { type: "select", id: found.id },
            { type: "duplicate", id: found.id },
          ] },
          label: `Duplicated clip ${found.index + 1}`,
        });
        break;
      }

      case "move": {
        const found = findSegment(core, cmd.target);
        if (!found || !Number.isFinite(cmd.to)) break;
        const to = clamp(Math.round(cmd.to) - 1, 0, items.length - 1);
        const destination = items[to];
        if (!destination || destination.seg.id === found.id) break;
        out.push({
          action: { type: "reorder", fromId: found.id, toId: destination.seg.id },
          label: `Moved clip ${found.index + 1} to position ${to + 1}`,
        });
        break;
      }

      case "merge": {
        const found = findSegment(core, cmd.target);
        if (!found) break;
        out.push({
          action: { type: "batch", actions: [
            { type: "select", id: found.id },
            { type: "merge", id: found.id },
          ] },
          label: `Merged clip ${found.index + 1}`,
        });
        break;
      }

      case "insert": {
        const clip = findNamed(core.clips, cmd.clip, null, (c) => c.name);
        if (!clip) break;
        const before = cmd.before ? findSegment(core, cmd.before) : null;
        out.push({
          action: { type: "insertSegment", clipId: clip.id, beforeId: before?.id ?? null },
          label: `Inserted ${clip.name}`,
        });
        break;
      }

      case "select": {
        const found = findSegment(core, cmd.target);
        if (!found) break;
        out.push({ action: { type: "select", id: found.id }, label: `Selected clip ${found.index + 1}` });
        break;
      }

      case "selectMany": {
        const ids = (cmd.targets ?? [])
          .map((t) => findSegment(core, t)?.id)
          .filter((id): id is string => Boolean(id));
        if (ids.length === 0) break;
        out.push({ action: { type: "selectMany", ids }, label: `Selected ${ids.length} clips` });
        break;
      }

      case "seek": {
        if (!Number.isFinite(cmd.at)) break;
        const at = clamp(cmd.at, 0, total);
        out.push({ action: { type: "seek", time: at }, label: `Moved playhead to ${at.toFixed(1)}s` });
        break;
      }

      case "playback":
        out.push({
          action: { type: "playing", value: Boolean(cmd.value) },
          label: cmd.value ? "Playing" : "Paused",
        });
        break;

      case "aspect": {
        const value = resolveAspect(String(cmd.value));
        if (value) {
          out.push({ action: { type: "aspect", value }, label: `Frame set to ${canvasPreset(value).label}` });
        }
        break;
      }

      case "mute":
        out.push({
          action: { type: "muted", value: Boolean(cmd.value) },
          label: cmd.value ? "Muted playback" : "Unmuted playback",
        });
        break;

      case "projectName": {
        const name = String(cmd.value ?? "").trim().slice(0, 80);
        if (!name) break;
        out.push({ action: { type: "setProjectName", value: name }, label: `Renamed project to ${name}` });
        break;
      }

      case "fx": {
        const found = findSegment(core, cmd.target);
        const patch = safeFx(cmd.patch);
        if (!found || !patch) break;
        out.push({
          action: { type: "batch", actions: [
            { type: "select", id: found.id },
            { type: "segmentFX", id: found.id, patch },
          ] },
          label: `Applied FX to clip ${found.index + 1}`,
        });
        break;
      }

      case "addElement": {
        const el = cmd.element;
        if (!el || !ELEMENT_KINDS.has(el.kind)) break;
        const start = clamp(Number(el.start) || 0, 0, Math.max(0, total));
        const duration = clamp(Number(el.duration) || 2, MIN_CLIP, Math.max(MIN_CLIP, total - start));
        const element: EditorElement = {
          id: uid("elem"),
          kind: el.kind,
          start,
          duration,
          label: String(el.label ?? el.text ?? el.kind).slice(0, 80),
          x: clamp(Number(el.x ?? 0.5), 0, 1),
          y: clamp(Number(el.y ?? 0.5), 0, 1),
          scale: clamp(Number(el.scale ?? 1), 0.1, 4),
          opacity: clamp(Number(el.opacity ?? 1), 0, 1),
          rotation: Number(el.rotation) || 0,
          animation:
            typeof el.animation === "string" && ANIMATIONS.has(el.animation)
              ? (el.animation as EditorElement["animation"])
              : "none",
          filter: FILTER_VALUES.has(String(el.filter)) ? (el.filter as FilterPreset) : "none",
          text: typeof el.text === "string" ? el.text.slice(0, 300) : undefined,
          clipId: typeof el.clipId === "string" ? el.clipId : undefined,
          sourceIn: typeof el.sourceIn === "number" ? Math.max(0, el.sourceIn) : undefined,
        };
        out.push({
          action: { type: "batch", actions: [
            { type: "addElement", element },
            { type: "selectElement", id: element.id },
          ] },
          label: `Added ${element.kind} “${element.label}”`,
        });
        break;
      }

      case "updateElement": {
        const found = findNamed(
          core.elements,
          cmd.target,
          core.selectedElementId,
          (e) => `${e.label} ${e.text ?? ""}`,
        );
        const patch = safeElementPatch(cmd.patch);
        if (!found || !patch) break;
        out.push({
          action: { type: "updateElement", id: found.id, patch },
          label: `Updated element “${found.label}”`,
        });
        break;
      }

      case "removeElement": {
        const found = findNamed(
          core.elements,
          cmd.target,
          core.selectedElementId,
          (e) => `${e.label} ${e.text ?? ""}`,
        );
        if (!found) break;
        out.push({ action: { type: "removeElement", id: found.id }, label: `Removed element “${found.label}”` });
        break;
      }

      case "addAudio": {
        const clip = findNamed(core.clips, cmd.layer?.clip, null, (c) => c.name);
        if (!clip) break;
        const sourceIn = clamp(Number(cmd.layer?.sourceIn) || 0, 0, Math.max(0, clip.duration - MIN_CLIP));
        const start = clamp(Number(cmd.layer?.start) || 0, 0, Math.max(0, total));
        const duration = clamp(
          Number(cmd.layer?.duration) || Math.max(MIN_CLIP, clip.duration - sourceIn),
          MIN_CLIP,
          Math.max(MIN_CLIP, clip.duration - sourceIn),
        );
        const layer: AudioLayer = {
          id: uid("audio"),
          clipId: clip.id,
          start,
          duration,
          sourceIn,
          volume: clamp(Number(cmd.layer?.volume ?? 1), 0, 2),
          fadeIn: Math.max(0, Number(cmd.layer?.fadeIn) || 0),
          fadeOut: Math.max(0, Number(cmd.layer?.fadeOut) || 0),
          lane: Number.isInteger(Number(cmd.layer?.lane)) && Number(cmd.layer?.lane) >= 1 && Number(cmd.layer?.lane) <= 12
            ? Number(cmd.layer?.lane)
            : 1,
        };
        out.push({
          action: { type: "batch", actions: [
            { type: "addAudioLayer", layer },
            { type: "selectAudio", id: layer.id },
          ] },
          label: `Added ${clip.name} to audio lane ${layer.lane}`,
        });
        break;
      }

      case "updateAudio": {
        const nameOf = (l: AudioLayer) =>
          core.clips.find((c) => c.id === l.clipId)?.name ?? l.id;
        const found = findNamed(core.audioLayers, cmd.target, core.selectedAudioId, nameOf);
        const patch = safeAudioPatch(cmd.patch, total);
        if (!found || !patch) break;
        out.push({
          action: { type: "updateAudioLayer", id: found.id, patch },
          label: `Updated audio “${nameOf(found)}”`,
        });
        break;
      }

      case "removeAudio": {
        const nameOf = (l: AudioLayer) =>
          core.clips.find((c) => c.id === l.clipId)?.name ?? l.id;
        const found = findNamed(core.audioLayers, cmd.target, core.selectedAudioId, nameOf);
        if (!found) break;
        out.push({ action: { type: "removeAudioLayer", id: found.id }, label: `Removed audio “${nameOf(found)}”` });
        break;
      }

      case "chromaKey":
      case "cutoutMask":
      case "clearCutout": {
        const target = resolveTarget(core, cmd.target);
        if (!target || target.kind === "audio") break;
        const cutout = safeCutout(core, target);
        if (cmd.type === "clearCutout") {
          out.push({
            action: { type: "batch", actions: [
              { type: "select", id: target.id },
              patchAction(target, { cutout: { ...DEFAULT_CUTOUT } }),
            ] },
            label: `Cleared the cutout on ${target.label}`,
          });
          break;
        }
        if (cmd.type === "chromaKey") {
          cutout.mode = cmd.mode === "auto" ? "auto" : "chroma";
          cutout.color = safeColor(cmd.color, cutout.color);
          if (typeof cmd.strength === "number" && Number.isFinite(cmd.strength)) {
            cutout.strength = clamp(cmd.strength, 0, 1);
          }
        } else {
          if (!MASK_VALUES.has(cmd.mask)) break;
          cutout.mask = cmd.mask;
          if (typeof cmd.feather === "number" && Number.isFinite(cmd.feather)) {
            cutout.maskFeather = clamp(cmd.feather, 0, 1);
          }
        }
        out.push({
          action: { type: "batch", actions: [
            { type: "select", id: target.id },
            patchAction(target, { cutout }),
          ] },
          label: cmd.type === "chromaKey"
            ? `Keyed the ${cutout.mode === "auto" ? "background" : cutout.color} out of ${target.label}`
            : `Applied a ${cutout.mask} mask to ${target.label}`,
        });
        break;
      }

      case "transition":
      case "removeTransition": {
        const found = findSegment(core, cmd.target);
        if (!found) break;
        if (cmd.type === "removeTransition") {
          const existing = core.transitions.find((t) => t.toId === found.id);
          if (!existing) break;
          out.push({ action: { type: "removeTransition", id: existing.id }, label: `Removed transition into clip ${found.index + 1}` });
          break;
        }
        if (!TRANSITION_VALUES.has(cmd.kind)) break;
        const existing = core.transitions.find((t) => t.toId === found.id);
        const transition: Transition = {
          id: existing?.id ?? uid("tr"),
          fromId: items[found.index - 1]?.seg.id ?? null,
          toId: found.id,
          type: cmd.kind,
          duration: typeof cmd.duration === "number" && Number.isFinite(cmd.duration)
            ? clamp(cmd.duration, 0, 2)
            : 0.4,
          params: existing?.params ?? {},
        };
        out.push({
          action: { type: "addTransition", transition },
          label: transition.type === "cut"
            ? `Cut into clip ${found.index + 1}`
            : `Added ${transition.type} transition into clip ${found.index + 1}`,
        });
        break;
      }

      case "effect": {
        const target = resolveTarget(core, cmd.target);
        if (!target || !EFFECT_VALUES.has(cmd.effect)) break;
        const existing = effectsFor(core, target);
        const mode = cmd.mode ?? "add";
        let effects: ClipEffect[];
        if (mode === "clear") effects = [];
        else if (mode === "remove") effects = existing.filter((e) => e.type !== cmd.effect);
        else {
          const intensity = typeof cmd.intensity === "number" && Number.isFinite(cmd.intensity)
            ? clamp(cmd.intensity, 0, 1)
            : 0.5;
          const current = existing.find((e) => e.type === cmd.effect);
          effects = current
            ? existing.map((e) => e.type === cmd.effect ? { ...e, enabled: true, intensity } : e)
            : [...existing, { id: uid("fx"), type: cmd.effect, enabled: true, intensity, params: {} }];
        }
        out.push({
          action: { type: "batch", actions: [
            { type: "select", id: target.id },
            patchAction(target, { effects }),
          ] },
          label: `${mode === "clear" ? "Cleared effects on" : mode === "remove" ? `Removed ${cmd.effect} from` : `Applied ${cmd.effect} to`} ${target.label}`,
        });
        break;
      }

      case "keyframe": {
        const target = resolveTarget(core, cmd.target);
        const range = KEYFRAME_RANGES.get(cmd.property);
        if (!target || !range) break;
        const time = typeof cmd.time === "number" && Number.isFinite(cmd.time)
          ? clamp(cmd.time, 0, total)
          : core.playhead;
        const value = typeof cmd.value === "number" && Number.isFinite(cmd.value)
          ? clamp(cmd.value, range.min, range.max)
          : range.min;
        const rawInterpolation = cmd.interpolation;
        const interpolation: Interpolation =
          rawInterpolation && INTERPOLATION_VALUES.has(rawInterpolation)
            ? rawInterpolation
            : "easeInOut";
        out.push({
          action: { type: "addKeyframe", keyframe: {
            id: uid("kf"),
            targetId: target.id,
            property: cmd.property,
            time,
            value,
            interpolation,
          } },
          label: `Animated ${cmd.property} on ${target.label} at ${time.toFixed(1)}s`,
        });
        break;
      }

      case "animate": {
        const preset = ANIMATIONS.has(cmd.preset) ? cmd.preset : "fade";
        const element = findNamed(
          core.elements,
          cmd.target,
          core.selectedElementId,
          (e) => `${e.label} ${e.text ?? ""}`,
        );
        if (element) {
          out.push({
            action: { type: "updateElement", id: element.id, patch: { animation: preset } },
            label: `Animated “${element.label}” with ${preset}`,
          });
          break;
        }
        const found = findSegment(core, cmd.target);
        if (!found || preset === "none") break;
        const fx = found.item.seg.fx ?? {};
        const start = found.item.start;
        const span = Math.min(0.5, found.item.duration / 2);
        const kf = (property: KeyframeProperty, time: number, value: number): EditorAction => ({
          type: "addKeyframe",
          keyframe: {
            id: uid("kf"), targetId: found.id, property, time,
            value, interpolation: "easeOut",
          },
        });
        const actions: EditorAction[] =
          preset === "fade"
            ? [kf("opacity", start, 0), kf("opacity", start + span, fx.opacity ?? 1)]
            : preset === "slide"
              ? [kf("x", start, clamp((fx.x ?? 0.5) - 0.25, -1, 1)), kf("x", start + span, fx.x ?? 0.5)]
              : [kf("scale", start, 0.75), kf("scale", start + span, fx.scale ?? 1)];
        out.push({
          action: { type: "batch", actions },
          label: `Animated clip ${found.index + 1} with ${preset}`,
        });
        break;
      }

      case "counter": {
  const request = cmd;
  const from = clamp(Number(request.from) || 0, -1000000, 1000000);
  const to = clamp(Number(request.to) || 0, -1000000, 1000000);
  if (from === to) break;
  const askedStart = typeof request.start === "number" && Number.isFinite(request.start) && request.start >= 0 ? request.start : null;
  const start = askedStart ?? Math.max(0, core.playhead);
  const end =
    typeof request.end === "number" && Number.isFinite(request.end) && request.end > start + 0.1
      ? request.end
      : start + 3;
  const effect: CounterEffect =
    request.effect !== undefined && COUNTER_EFFECT_VALUES.has(request.effect) ? request.effect : "pop";
  const interpolation: Interpolation =
    request.interpolation && INTERPOLATION_VALUES.has(request.interpolation)
      ? request.interpolation
      : "easeOut";
  const prefix = typeof request.prefix === "string" ? request.prefix.slice(0, 4) : "";
  const suffix = typeof request.suffix === "string" ? request.suffix.slice(0, 4) : "";
  const format: CounterFormat = {
    decimals: clamp(Math.round(Number(request.decimals) || 0), 0, 3),
    grouping: request.grouping !== false,
    ...(prefix ? { prefix } : {}),
    ...(suffix ? { suffix } : {}),
  };
  const label = String(request.label ?? "").trim().slice(0, 80);

  // A counter needs a text element. Use the named/selected one when it shows
  // text, otherwise lay down a new centred element so the edit still lands.
  const found = findNamed(
    core.elements,
    request.target ?? "selected",
    core.selectedElementId,
    (e) => `${e.label} ${e.text ?? ""}`,
  );
  const element = found && (found.kind === "text" || found.kind === "caption" || found.kind === "sticker") ? found : null;

  const created: EditorElement | null = element
    ? null
    : {
        id: uid("elem"),
        kind: "text",
        label: label || "Count",
        text: label || "Count",
        start,
        duration: Math.max(0.5, end - start),
        x: clamp(Number(request.x ?? 0.5), 0, 1),
        y: clamp(Number(request.y ?? 0.5), 0, 1),
        scale: 1,
        opacity: 1,
        rotation: 0,
        animation: "none",
        filter: "none",
        fontSize: clamp(Number(request.fontSize ?? 0.12), 0.02, 0.3),
        color: typeof request.color === "string" ? request.color.slice(0, 40) : "#ffffff",
        bold: request.bold !== false,
        align: request.align === "left" || request.align === "right" ? request.align : "center",
        background: request.background === true,
        counter: format,
      };

  const targetId = element?.id ?? created!.id;
  // Replacing a count must not stack frames on top of the old one: drop the
  // old counter and the pulses it laid inside this window.
  const doomed = core.keyframes
    .filter(
      (k) =>
        k.targetId === targetId &&
        (k.property === "counter" ||
          ((k.property === "scale" || k.property === "brightness") &&
            k.time >= start - 0.05 &&
            k.time <= end + 0.4)),
    )
    .map((k) => k.id);

  const actions: EditorAction[] = [];
  if (created) {
    actions.push({ type: "addElement", element: created }, { type: "selectElement", id: created.id });
  } else if (element) {
    // Keep the element covering the window it is counting across.
    const nextStart = Math.min(element.start, start);
    actions.push({
      type: "updateElement",
      id: element.id,
      patch: {
        counter: format,
        start: nextStart,
        duration: Math.max(element.duration, end - nextStart),
        ...(label ? { label, text: label } : {}),
      },
    });
  }
  if (doomed.length > 0) actions.push({ type: "removeKeyframes", ids: doomed });
  actions.push(
    ...buildCounterKeyframes({ targetId, from, to, start, end, effect, interpolation }).map((keyframe) => ({
      type: "addKeyframe" as const,
      keyframe,
    })),
  );

  const steps = counterSteps(from, to);
  out.push({
    action: { type: "batch", actions },
    label: element
      ? `Counting ${from} to ${to}${suffix} on “${element.label}”`
      : `Added a counter from ${from} to ${to}${suffix}`,
  });
  if (steps > 1 && effect !== "none") {
    // Note the flourish in the label so a silent count is never claimed to have one.
    out[out.length - 1].label += ` with a ${effect} on each number`;
  }
  break;
}

case "flags": {
        const found = findSegment(core, cmd.target);
        const patch = safeFlags(cmd.patch);
        if (!found || !patch) break;
        out.push({
          action: { type: "batch", actions: [
            { type: "select", id: found.id },
            { type: "setSegmentFlags", id: found.id, patch },
          ] },
          label: `Updated clip ${found.index + 1} playback flags`,
        });
        break;
      }

      case "grade": {
        const target = resolveTarget(core, cmd.target);
        if (!target || target.kind === "audio") break;
        const grade = safeGrade(cmd.patch, gradeFor(core, target));
        if (!grade) break;
        out.push({
          action: { type: "batch", actions: [
            { type: "select", id: target.id },
            patchAction(target, { grade }),
          ] },
          label: `Graded ${target.label}`,
        });
        break;
      }

      case "reframe":
      case "stabilize": {
        const found = findSegment(core, cmd.target);
        if (!found) break;
        const enabled = cmd.enabled !== false;
        const patch = cmd.type === "reframe"
          ? { reframe: { ...DEFAULT_REFRAME, ...(found.item.seg.fx?.reframe ?? {}), enabled } }
          : { stabilize: { ...DEFAULT_STABILIZE, ...(found.item.seg.fx?.stabilize ?? {}), enabled } };
        out.push({
          action: { type: "batch", actions: [
            { type: "select", id: found.id },
            { type: "setSegmentFlags", id: found.id, patch },
          ] },
          label: `${enabled ? "Enabled" : "Disabled"} ${cmd.type} on clip ${found.index + 1}`,
        });
        break;
      }

      case "blend": {
        const target = resolveTarget(core, cmd.target);
        if (!target || !BLEND_VALUES.has(cmd.mode)) break;
        out.push({
          action: { type: "batch", actions: [
            { type: "select", id: target.id },
            patchAction(target, { blend: cmd.mode }),
          ] },
          label: `Set ${target.label} blend to ${cmd.mode}`,
        });
        break;
      }

      case "audioFX": {
        const nameOf = (layer: AudioLayer) =>
          core.clips.find((c) => c.id === layer.clipId)?.name ?? layer.id;
        const found = findNamed(core.audioLayers, cmd.target, core.selectedAudioId, nameOf);
        const patch = safeAudioFx(cmd.patch);
        if (!found || !patch) break;
        out.push({
          action: { type: "updateAudioLayer", id: found.id, patch },
          label: `Cleaned up audio “${nameOf(found)}”`,
        });
        break;
      }

      case "marker": {
        const at = typeof cmd.at === "number" && Number.isFinite(cmd.at)
          ? clamp(cmd.at, 0, total)
          : core.playhead;
        const label = String(cmd.label ?? "Marker").trim().slice(0, 40) || "Marker";
        out.push({
          action: { type: "addMarker", marker: {
            id: uid("mk"),
            time: at,
            label,
            ...(safeColor(cmd.color, "") ? { color: safeColor(cmd.color, "") } : {}),
          } },
          label: `Added marker “${label}” at ${at.toFixed(1)}s`,
        });
        break;
      }

      case "removeRange": {
        const from = typeof cmd.from === "number" && Number.isFinite(cmd.from) ? cmd.from : core.playhead;
        const to = typeof cmd.to === "number" && Number.isFinite(cmd.to) ? cmd.to : total;
        if (to - from < MIN_CLIP) break;
        out.push({
          action: { type: "removeRange", from, to },
          label: `Removed ${from.toFixed(1)}–${to.toFixed(1)}s from the cut`,
        });
        break;
      }

      case "undo":
        out.push({ action: { type: "undo" }, label: "Undid the last edit" });
        break;

      case "redo":
        out.push({ action: { type: "redo" }, label: "Redid the last edit" });
        break;

      case "export":
        out.push({
          action: { type: "batch", actions: [] },
          label: "Started MP4 export",
          effect: "export",
        });
        break;
    }
  }

  return out;
}
