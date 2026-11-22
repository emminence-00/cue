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
import type {
  AudioLayer,
  EditorAction,
  EditorCore,
  EditorElement,
} from "@/lib/editor/types";
import type { FilterPreset } from "@/lib/editor/presets";
import type { AssistantCommand, CommandTarget, ResolvedCommand } from "./types";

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
const ANIMATIONS = new Set(["none", "fade", "slide", "zoom"]);
const clamp = (n: number, min: number, max: number) =>
  Math.min(Math.max(n, min), max);

function findSegment(core: EditorCore, target: CommandTarget) {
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

function findNamed<T extends { id: string }>(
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
  num("scale", 0.1, 4);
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
  num("scale", 0.1, 4);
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
