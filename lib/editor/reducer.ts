import {
  buildTimeline,
  CANVAS_PRESET_IDS,
  canvasSize,
  clipMap,
  itemAt,
  uid,
  type QSegment,
} from "@/lib/quick";
import type { QClip } from "@/lib/quick";
import type {
  AudioLayer,
  EditorAction,
  EditorCore,
  EditorElement,
  EditorState,
  Keyframe,
  Track,
} from "./types";
import { audioTrackId, defaultTracks, elementTrackId, trackKindForElement } from "./types";
import { projectDuration } from "./duration";
import { MIN_CLIP } from "./constants";
import type { FilterPreset } from "./presets";

// Kept for older imports from this module.
export { MIN_CLIP };

const HISTORY_LIMIT = 50;

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);

/** Resolve an audio track by lane number, creating A3/A4/… on demand for assistant commands. */
function audioTrackFor(tracks: Track[], lane: number): { tracks: Track[]; trackId?: string } {
  const existing = tracks.find((t) => t.kind === "audio" && t.label === `A${lane}`);
  if (existing) return { tracks, trackId: existing.id };
  if (lane > 2) {
    const track: Track = { id: uid("track"), kind: "audio", label: `A${lane}` };
    return { tracks: [...tracks, track], trackId: track.id };
  }
  return { tracks, trackId: tracks.find((t) => t.kind === "audio")?.id };
}

/** Upgrade saved edits that predate tracks, and repair stale track references. */
function normalizeCore(raw: EditorCore): EditorCore {
  const tracks = raw.tracks?.length ? raw.tracks.map((t) => ({ ...t })) : defaultTracks();
  const elements = raw.elements.map((el) =>
    el.trackId && tracks.some((t) => t.id === el.trackId)
      ? el
      : { ...el, trackId: tracks.find((t) => t.kind === trackKindForElement(el.kind))?.id },
  );
  let nextTracks = tracks;
  const audioLayers = raw.audioLayers.map((a) => {
    if (a.trackId && tracks.some((t) => t.id === a.trackId)) return a;
    const found = audioTrackFor(nextTracks, a.lane);
    nextTracks = found.tracks;
    return { ...a, trackId: found.trackId };
  });
  const canvas = canvasSize("custom", raw.customWidth, raw.customHeight);
  return {
    ...raw,
    aspect: CANVAS_PRESET_IDS.includes(raw.aspect) ? raw.aspect : "16:9",
    customWidth: canvas.w,
    customHeight: canvas.h,
    tracks: nextTracks,
    elements,
    audioLayers,
    markers: Array.isArray(raw.markers) ? raw.markers : [],
    keyframes: Array.isArray(raw.keyframes) ? raw.keyframes : [],
    transitions: Array.isArray(raw.transitions) ? raw.transitions : [],
    inPoint: raw.inPoint ?? null,
    outPoint: raw.outPoint ?? null,
  };
}

/** Remove animation data that belongs to deleted targets. */
function dropKeyframes(keyframes: Keyframe[], ids: Set<string>): Keyframe[] {
  return keyframes.filter((k) => !ids.has(k.targetId));
}

/**
 * The current selection as a plain id list, whatever kind it is. Additive
 * selection must start from whichever item is selected now — a clip, an
 * element or an audio layer — or a shift-click on another kind silently
 * throws the earlier selection away.
 */
function selectionIds(core: EditorCore): string[] {
  if (core.multiSelectedIds.length) return core.multiSelectedIds;
  const one = core.selectedId ?? core.selectedElementId ?? core.selectedAudioId;
  return one ? [one] : [];
}

/** Add `id` to a multi-selection, or remove it when it is already there. */
function toggleIn(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
}

/** Ripple edits shift overlays and audio that begin at or after an edit point. */
function rippleShift(core: EditorCore, from: number, delta: number): Partial<EditorCore> {
  return {
    elements: core.elements.map((e) =>
      e.start >= from - 0.001 ? { ...e, start: Math.max(0, e.start + delta) } : e,
    ),
    audioLayers: core.audioLayers.map((a) =>
      a.start >= from - 0.001 ? { ...a, start: Math.max(0, a.start + delta) } : a,
    ),
    keyframes: core.keyframes.map((k) =>
      k.time >= from - 0.001 ? { ...k, time: Math.max(0, k.time + delta) } : k,
    ),
    markers: core.markers.map((m) =>
      m.time >= from - 0.001 ? { ...m, time: Math.max(0, m.time + delta) } : m,
    ),
  };
}

/** Pure state transition. No browser APIs, no side effects — easy to test. */
function applyCore(core: EditorCore, action: EditorAction): EditorCore {
  const byId = clipMap(core.clips);
  const items = buildTimeline(core.segments, byId);
  const total = projectDuration(core);
  const selected = core.segments.find((s) => s.id === core.selectedId) ?? null;
  const selectedIndex = selected ? core.segments.indexOf(selected) : -1;
  const speedOf = (s: QSegment) => s.fx?.speed ?? 1;
  const trackOf = (kind: "video" | "text") => core.tracks.find((t) => t.kind === kind)?.id;

  switch (action.type) {
    case "setProjectName":
      return { ...core, projectName: action.value.slice(0, 80) };

    case "addMedia":
      return {
        ...core,
        clips: [...core.clips, ...action.clips],
        segments: [...core.segments, ...action.segments],
        selectedId: core.selectedId ?? action.segments[0]?.id ?? null,
      };

    case "updateClip": {
      if (!byId.has(action.id)) return core;
      return {
        ...core,
        clips: core.clips.map((c) => (c.id === action.id ? { ...c, ...action.patch } : c)),
      };
    }

    case "removeClip": {
      const goneSegments = new Set(core.segments.filter((s) => s.clipId === action.clipId).map((s) => s.id));
      const goneElements = new Set(core.elements.filter((e) => e.clipId === action.clipId).map((e) => e.id));
      const goneAudio = new Set(core.audioLayers.filter((a) => a.clipId === action.clipId).map((a) => a.id));
      return {
        ...core,
        clips: core.clips.filter((c) => c.id !== action.clipId),
        segments: core.segments.filter((s) => s.clipId !== action.clipId),
        elements: core.elements.filter((e) => e.clipId !== action.clipId),
        audioLayers: core.audioLayers.filter((a) => a.clipId !== action.clipId),
        keyframes: dropKeyframes(core.keyframes, new Set([...goneSegments, ...goneElements, ...goneAudio])),
        transitions: core.transitions.filter(
          (t) => !goneSegments.has(t.toId) && !(t.fromId && goneSegments.has(t.fromId)),
        ),
        selectedId: selected?.clipId === action.clipId ? null : core.selectedId,
        selectedElementId: null,
        selectedAudioId: null,
      };
    }

    case "addSegment": {
      const clip = byId.get(action.clipId);
      if (!clip) return core;
      const id = uid("seg");
      return {
        ...core,
        segments: [...core.segments, { id, clipId: clip.id, in: 0, out: clip.duration }],
        selectedId: id,
        selectedElementId: null,
        selectedAudioId: null,
      };
    }

    case "insertSegment": {
      const clip = byId.get(action.clipId);
      if (!clip) return core;
      const id = uid("seg");
      const segments = [...core.segments];
      const index = action.beforeId ? segments.findIndex((s) => s.id === action.beforeId) : segments.length;
      // Drags may ask for a short default length; it never exceeds the source.
      const out =
        action.duration == null
          ? clip.duration
          : clamp(action.duration, MIN_CLIP, clip.duration);
      segments.splice(index < 0 ? segments.length : index, 0, {
        id,
        clipId: clip.id,
        in: 0,
        out,
      });
      return { ...core, segments, selectedId: id, selectedElementId: null, selectedAudioId: null };
    }

    case "insertSegments": {
      const inserted = action.clipIds
        .map((clipId) => byId.get(clipId))
        .filter((clip): clip is QClip => clip !== undefined && clip.kind !== "audio")
        .map((clip) => ({ id: uid("seg"), clipId: clip.id, in: 0, out: clip.duration }));
      if (inserted.length === 0) return core;
      const segments = [...core.segments];
      const index = action.beforeId ? segments.findIndex((s) => s.id === action.beforeId) : segments.length;
      segments.splice(index < 0 ? segments.length : index, 0, ...inserted);
      return {
        ...core,
        segments,
        selectedId: inserted[0].id,
        multiSelectedIds: inserted.map((segment) => segment.id),
        selectedElementId: null,
        selectedAudioId: null,
      };
    }

    case "select":
      return {
        ...core,
        selectedId: action.id,
        selectedElementId: null,
        selectedAudioId: null,
        multiSelectedIds: [],
      };

    case "selectMany": {
      const ids = action.ids;
      const segmentId = ids.find((id) => core.segments.some((s) => s.id === id)) ?? null;
      const elementId = ids.find((id) => core.elements.some((e) => e.id === id)) ?? null;
      const audioId = ids.find((id) => core.audioLayers.some((a) => a.id === id)) ?? null;
      return {
        ...core,
        selectedId: segmentId,
        selectedElementId: elementId,
        selectedAudioId: audioId,
        multiSelectedIds: ids,
      };
    }

    case "selectElement": {
      if (action.additive && action.id) {
        const ids = toggleIn(selectionIds(core), action.id);
        return {
          ...core,
          selectedElementId: action.id,
          selectedId: null,
          selectedAudioId: null,
          multiSelectedIds: ids,
        };
      }
      return {
        ...core,
        selectedElementId: action.id,
        selectedId: null,
        selectedAudioId: null,
        multiSelectedIds: [],
      };
    }

    case "selectAudio": {
      if (action.additive && action.id) {
        const ids = toggleIn(selectionIds(core), action.id);
        return {
          ...core,
          selectedAudioId: action.id,
          selectedId: null,
          selectedElementId: null,
          multiSelectedIds: ids,
        };
      }
      return {
        ...core,
        selectedAudioId: action.id,
        selectedId: null,
        selectedElementId: null,
        multiSelectedIds: [],
      };
    }

    case "seek":
      return { ...core, playhead: clamp(action.time, 0, Math.max(0, total - 0.001)) };

    case "playing":
      return { ...core, playing: action.value };

    case "aspect":
      return { ...core, aspect: action.value };

    case "setCustomResolution": {
      const size = canvasSize("custom", action.width, action.height);
      return { ...core, aspect: "custom", customWidth: size.w, customHeight: size.h };
    }

    case "muted":
      return { ...core, muted: action.value };

    case "trim": {
      if (!selected || selected.id !== action.id) return core;
      const clip = byId.get(selected.clipId);
      const max = clip?.duration ?? selected.out;
      const next: QSegment = {
        ...selected,
        in: clamp(action.in ?? selected.in, 0, (action.out ?? selected.out) - MIN_CLIP),
        out: clamp(action.out ?? selected.out, (action.in ?? selected.in) + MIN_CLIP, max),
      };
      return {
        ...core,
        segments: core.segments.map((s) => (s.id === action.id ? next : s)),
        playhead: clamp(core.playhead, 0, Math.max(0, total - 0.001)),
      };
    }

    case "split": {
      const item = itemAt(items, action.at);
      if (!item) return core;
      const local = (action.at - item.start) * speedOf(item.seg);
      const minSource = MIN_CLIP * speedOf(item.seg);
      if (local < minSource || item.seg.out - local < minSource) return core;
      const at = item.seg.in + local;
      const right: QSegment = { ...item.seg, id: uid("seg"), in: at };
      const segments = [...core.segments];
      segments.splice(item.index, 1, { ...item.seg, out: at }, right);
      return { ...core, segments, selectedId: right.id, selectedElementId: null, selectedAudioId: null };
    }

    case "remove":
      return {
        ...core,
        segments: core.segments.filter((s) => s.id !== action.id),
        keyframes: dropKeyframes(core.keyframes, new Set([action.id])),
        transitions: core.transitions.filter(
          (t) => t.toId !== action.id && t.fromId !== action.id,
        ),
        selectedId: core.selectedId === action.id ? null : core.selectedId,
        multiSelectedIds: core.multiSelectedIds.filter((id) => id !== action.id),
        playhead: clamp(core.playhead, 0, Math.max(0, total - 0.001)),
      };

    case "removeMany": {
      const ids = new Set(action.ids);
      return {
        ...core,
        segments: core.segments.filter((s) => !ids.has(s.id)),
        elements: core.elements.filter((e) => !ids.has(e.id)),
        audioLayers: core.audioLayers.filter((a) => !ids.has(a.id)),
        keyframes: dropKeyframes(core.keyframes, ids),
        transitions: core.transitions.filter(
          (t) => !ids.has(t.toId) && !(t.fromId && ids.has(t.fromId)),
        ),
        selectedId: core.selectedId && ids.has(core.selectedId) ? null : core.selectedId,
        selectedElementId: null,
        selectedAudioId: null,
        multiSelectedIds: [],
        playhead: clamp(core.playhead, 0, Math.max(0, total - 0.001)),
      };
    }

    case "removeRange": {
      const from = clamp(action.from, 0, total);
      const to = clamp(action.to, from, total);
      if (to - from < MIN_CLIP) return core;
      const segments: QSegment[] = [];
      const keptIds = new Set<string>();
      for (const item of items) {
        if (item.end <= from + 0.0001 || item.start >= to - 0.0001) {
          segments.push(item.seg);
          keptIds.add(item.seg.id);
          continue;
        }
        const speed = speedOf(item.seg);
        const left = Math.min(item.end, from) - item.start;
        const right = item.end - Math.max(item.start, to);
        if (left >= MIN_CLIP - 0.0001) {
          segments.push({ ...item.seg, out: item.seg.in + left * speed });
          keptIds.add(item.seg.id);
        }
        if (right >= MIN_CLIP - 0.0001) {
          const tail: QSegment = {
            ...item.seg,
            id: uid("seg"),
            in: item.seg.out - right * speed,
          };
          segments.push(tail);
          keptIds.add(tail.id);
        }
      }
      if (segments.length === core.segments.length && segments.every((s, i) => s === core.segments[i])) return core;
      const removed = new Set(core.segments.filter((s) => !keptIds.has(s.id)).map((s) => s.id));
      return {
        ...core,
        segments,
        keyframes: dropKeyframes(core.keyframes, removed),
        transitions: core.transitions.filter(
          (t) => !removed.has(t.toId) && !(t.fromId && removed.has(t.fromId)),
        ),
        selectedId: core.selectedId && keptIds.has(core.selectedId) ? core.selectedId : null,
        multiSelectedIds: core.multiSelectedIds.filter((id) => keptIds.has(id)),
        playhead: clamp(core.playhead, 0, Math.max(0, total - (to - from))),
      };
    }

    case "duplicate": {
      if (!selected || selected.id !== action.id) return core;
      const copy: QSegment = { ...selected, id: uid("seg") };
      const segments = [...core.segments];
      segments.splice(selectedIndex + 1, 0, copy);
      return { ...core, segments, selectedId: copy.id };
    }

    case "move": {
      if (!selected || selected.id !== action.id) return core;
      const nextIndex = selectedIndex + action.dir;
      if (nextIndex < 0 || nextIndex >= core.segments.length) return core;
      const segments = [...core.segments];
      [segments[selectedIndex], segments[nextIndex]] = [segments[nextIndex], segments[selectedIndex]];
      return { ...core, segments };
    }

    case "reorder": {
      const from = core.segments.findIndex((s) => s.id === action.fromId);
      const to = core.segments.findIndex((s) => s.id === action.toId);
      if (from < 0 || to < 0 || from === to) return core;
      const segments = [...core.segments];
      const [moved] = segments.splice(from, 1);
      segments.splice(to, 0, moved);
      return { ...core, segments };
    }

    case "merge": {
      if (!selected || selected.id !== action.id) return core;
      const next = core.segments[selectedIndex + 1];
      if (!next || next.clipId !== selected.clipId) return core;
      if (Math.abs(next.in - selected.out) > 0.05) return core;
      if (speedOf(next) !== speedOf(selected)) return core;
      const segments = [...core.segments];
      segments.splice(selectedIndex, 2, { ...selected, out: next.out });
      return { ...core, segments };
    }

    case "setEdge": {
      if (!selected || selected.id !== action.id) return core;
      const item = items.find((i) => i.seg.id === action.id);
      if (!item || action.time < item.start || action.time >= item.end) return core;
      const clip = byId.get(selected.clipId);
      const max = clip?.duration ?? selected.out;
      const sourceTime = item.seg.in + (action.time - item.start) * speedOf(item.seg);
      const next: QSegment =
        action.edge === "in"
          ? { ...selected, in: clamp(sourceTime, 0, selected.out - MIN_CLIP) }
          : { ...selected, out: clamp(sourceTime, selected.in + MIN_CLIP, max) };
      return {
        ...core,
        segments: core.segments.map((s) => (s.id === action.id ? next : s)),
      };
    }

    case "segmentFX": {
      const target = core.segments.find((s) => s.id === action.id);
      if (!target) return core;
      return {
        ...core,
        segments: core.segments.map((s) =>
          s.id === action.id ? { ...s, fx: { ...s.fx, ...action.patch } } : s,
        ),
      };
    }

    case "addElement":
      return {
        ...core,
        elements: [
          ...core.elements,
          { ...action.element, trackId: action.element.trackId ?? trackOf(trackKindForElement(action.element.kind)) },
        ],
        selectedElementId: action.element.id,
        selectedId: null,
        selectedAudioId: null,
      };

    case "duplicateElement": {
      const index = core.elements.findIndex((e) => e.id === action.id);
      if (index < 0) return core;
      const original = core.elements[index];
      const copy: EditorElement = {
        ...original,
        id: uid("el"),
        label: `${original.label} copy`,
        x: clamp(original.x + 0.03, 0, 1),
        y: clamp(original.y + 0.03, 0, 1),
      };
      const elements = [...core.elements];
      elements.splice(index + 1, 0, copy);
      return {
        ...core,
        elements,
        selectedElementId: copy.id,
        selectedId: null,
        selectedAudioId: null,
      };
    }

    case "updateElement":
      return {
        ...core,
        elements: core.elements.map((e) => {
          if (e.id !== action.id) return e;
          const trackId =
            action.patch.trackId ??
            (action.patch.kind && action.patch.kind !== e.kind
              ? trackOf(trackKindForElement(action.patch.kind))
              : e.trackId);
          return { ...e, ...action.patch, trackId };
        }),
      };

    case "removeElement":
      return {
        ...core,
        elements: core.elements.filter((e) => e.id !== action.id),
        keyframes: dropKeyframes(core.keyframes, new Set([action.id])),
        selectedElementId: core.selectedElementId === action.id ? null : core.selectedElementId,
      };

    case "elementLayer": {
      const index = core.elements.findIndex((e) => e.id === action.id);
      const next = index + action.dir;
      if (index < 0 || next < 0 || next >= core.elements.length) return core;
      const elements = [...core.elements];
      [elements[index], elements[next]] = [elements[next], elements[index]];
      return { ...core, elements };
    }

    case "moveElement":
      return {
        ...core,
        elements: core.elements.map((e) =>
          e.id === action.id ? { ...e, start: clamp(action.start, 0, Math.max(0, total - 0.1)) } : e,
        ),
      };

    case "trimElement":
      return {
        ...core,
        elements: core.elements.map((e) =>
          e.id === action.id
            ? {
                ...e,
                start: clamp(action.start, 0, Math.max(0, total - 0.1)),
                duration: clamp(action.duration, 0.2, Math.max(0.2, total - action.start)),
              }
            : e,
        ),
      };

    case "segmentToElement": {
      const item = items.find((i) => i.seg.id === action.id);
      if (!item) return core;
      const element = {
        id: uid("el"),
        kind: (item.clip.kind === "audio" ? "text" : item.clip.kind) as
          | "video"
          | "image"
          | "text",
        trackId: trackOf("video"),
        start: item.start,
        duration: item.duration,
        label: item.clip.name,
        x: 0.5,
        y: 0.5,
        scale: 1,
        opacity: 1,
        rotation: 0,
        animation: "none" as const,
        filter: (item.seg.fx?.filter ?? "none") as FilterPreset,
        clipId: item.clip.id,
        sourceIn: item.seg.in,
      };
      return {
        ...core,
        segments: core.segments.filter((s) => s.id !== action.id),
        elements: [...core.elements, element],
        selectedElementId: element.id,
        selectedId: null,
      };
    }

    case "elementToSegment": {
      const element = core.elements.find((e) => e.id === action.id);
      if (!element?.clipId) return core;
      const clip = byId.get(element.clipId);
      if (!clip) return core;
      const beforeId =
        items.find((i) => i.start >= element.start + 0.001)?.seg.id ?? null;
      const segment: QSegment = {
        id: uid("seg"),
        clipId: clip.id,
        in: Math.min(element.sourceIn ?? 0, Math.max(0, clip.duration - MIN_CLIP)),
        out: Math.min((element.sourceIn ?? 0) + element.duration, clip.duration),
        fx: { filter: element.filter },
      };
      const segments = [...core.segments];
      const index = beforeId ? segments.findIndex((s) => s.id === beforeId) : segments.length;
      segments.splice(index < 0 ? segments.length : index, 0, segment);
      return {
        ...core,
        segments,
        elements: core.elements.filter((e) => e.id !== action.id),
        selectedId: segment.id,
        selectedElementId: null,
      };
    }

    case "addAudioLayer": {
      let tracks = core.tracks;
      let trackId = action.layer.trackId;
      if (!trackId) {
        const found = audioTrackFor(tracks, action.layer.lane);
        tracks = found.tracks;
        trackId = found.trackId;
      }
      return {
        ...core,
        tracks,
        audioLayers: [...core.audioLayers, { ...action.layer, trackId }],
        selectedAudioId: action.layer.id,
        selectedId: null,
        selectedElementId: null,
      };
    }

    case "updateAudioLayer": {
      let tracks = core.tracks;
      const audioLayers = core.audioLayers.map((a) => {
        if (a.id !== action.id) return a;
        let trackId = action.patch.trackId;
        if (!trackId && action.patch.lane !== undefined && action.patch.lane !== a.lane) {
          const found = audioTrackFor(tracks, action.patch.lane);
          tracks = found.tracks;
          trackId = found.trackId;
        }
        return { ...a, ...action.patch, trackId: trackId ?? a.trackId };
      });
      return { ...core, tracks, audioLayers };
    }

    case "removeAudioLayer":
      return {
        ...core,
        audioLayers: core.audioLayers.filter((a) => a.id !== action.id),
        keyframes: dropKeyframes(core.keyframes, new Set([action.id])),
        selectedAudioId: core.selectedAudioId === action.id ? null : core.selectedAudioId,
      };

    case "moveAudioLayer":
      return {
        ...core,
        audioLayers: core.audioLayers.map((a) =>
          a.id === action.id ? { ...a, start: Math.max(0, action.start) } : a,
        ),
      };

    case "trimAudioLayer":
      return {
        ...core,
        audioLayers: core.audioLayers.map((a) =>
          a.id === action.id
            ? {
                ...a,
                start: Math.max(0, action.start),
                duration: Math.max(0.2, action.duration),
              }
            : a,
        ),
      };

    case "addTrack": {
      const kind = action.kind;
      const prefix = kind === "video" ? "V" : kind === "text" ? "T" : "A";
      const used = new Set(
        core.tracks.filter((t) => t.kind === kind).map((t) => Number(t.label.slice(1)) || 0),
      );
      let number = kind === "video" ? 2 : 1;
      while (used.has(number)) number += 1;
      const track: Track = { id: uid("track"), kind, label: `${prefix}${number}` };
      const index = core.tracks.reduce(
        (last, t, i) => (t.kind === kind || (kind === "video" && t.kind === "main") ? i : last),
        core.tracks.length - 1,
      );
      const tracks = [...core.tracks];
      tracks.splice(index + 1, 0, track);
      return { ...core, tracks };
    }

    case "removeTrack": {
      const track = core.tracks.find((t) => t.id === action.id);
      // The main lane holds the sequence itself, so it can never be removed.
      if (!track || track.kind === "main") return core;
      const onTrack = (id: string | undefined) => id === action.id;

      // Elements move to another lane of the same family; without one they go.
      const elements: EditorElement[] = [];
      const removedElementIds = new Set<string>();
      for (const element of core.elements) {
        if (!onTrack(elementTrackId(element, core.tracks))) {
          elements.push(element);
          continue;
        }
        const fallback = core.tracks.find(
          (t) => t.id !== action.id && t.kind === trackKindForElement(element.kind),
        );
        if (fallback) elements.push({ ...element, trackId: fallback.id });
        else removedElementIds.add(element.id);
      }

      // Audio layers behave the same, keeping their lane number in sync.
      const audioLayers: AudioLayer[] = [];
      const removedAudioIds = new Set<string>();
      for (const layer of core.audioLayers) {
        if (!onTrack(audioTrackId(layer, core.tracks))) {
          audioLayers.push(layer);
          continue;
        }
        const fallback = core.tracks.find((t) => t.kind === "audio" && t.id !== action.id);
        if (fallback) {
          audioLayers.push({
            ...layer,
            trackId: fallback.id,
            lane: Number(fallback.label.slice(1)) || layer.lane,
          });
        } else {
          removedAudioIds.add(layer.id);
        }
      }

      const gone = new Set<string>([...removedElementIds, ...removedAudioIds]);
      const stillThere = (id: string | null) => id !== null && !gone.has(id);
      return {
        ...core,
        tracks: core.tracks.filter((t) => t.id !== action.id),
        elements,
        audioLayers,
        keyframes: dropKeyframes(core.keyframes, gone),
        selectedElementId: stillThere(core.selectedElementId) ? core.selectedElementId : null,
        selectedAudioId: stillThere(core.selectedAudioId) ? core.selectedAudioId : null,
        multiSelectedIds: core.multiSelectedIds.filter((id) => !gone.has(id)),
        playhead: clamp(core.playhead, 0, Math.max(0, total - 0.001)),
      };
    }

    case "renameTrack": {
      const label = action.label.trim().slice(0, 6).toUpperCase();
      if (!label) return core;
      return {
        ...core,
        tracks: core.tracks.map((t) => (t.id === action.id ? { ...t, label } : t)),
      };
    }

    // ---- markers, ranges and navigation ---------------------------------
    case "addMarker": {
      const marker = {
        ...action.marker,
        time: clamp(action.marker.time, 0, Math.max(0, total)),
      };
      return { ...core, markers: [...core.markers, marker].sort((a, b) => a.time - b.time) };
    }

    case "updateMarker": {
      const existing = core.markers.find((m) => m.id === action.id);
      if (!existing) return core;
      return {
        ...core,
        markers: core.markers
          .map((m) =>
            m.id === action.id
              ? { ...m, ...action.patch, time: clamp(action.patch.time ?? m.time, 0, Math.max(0, total)) }
              : m,
          )
          .sort((a, b) => a.time - b.time),
      };
    }

    case "removeMarker":
      return { ...core, markers: core.markers.filter((m) => m.id !== action.id) };

    case "setRange": {
      const nextIn = action.in === undefined ? core.inPoint : action.in;
      const nextOut = action.out === undefined ? core.outPoint : action.out;
      if (nextIn !== null && nextOut !== null && nextIn >= nextOut - MIN_CLIP) return core;
      return {
        ...core,
        inPoint: nextIn === null ? null : clamp(nextIn, 0, Math.max(0, total - MIN_CLIP)),
        outPoint: nextOut === null ? null : clamp(nextOut, MIN_CLIP, Math.max(MIN_CLIP, total)),
      };
    }

    // ---- animation -------------------------------------------------------
    case "addKeyframe": {
      const frame = {
        ...action.keyframe,
        time: Math.max(0, action.keyframe.time),
      };
      const keyframes = core.keyframes.filter(
        (k) => !(k.targetId === frame.targetId && k.property === frame.property && Math.abs(k.time - frame.time) < 0.02),
      );
      return { ...core, keyframes: [...keyframes, frame].sort((a, b) => a.time - b.time) };
    }

    case "updateKeyframe":
      return {
        ...core,
        keyframes: core.keyframes
          .map((k) => (k.id === action.id ? { ...k, ...action.patch, time: Math.max(0, action.patch.time ?? k.time) } : k))
          .sort((a, b) => a.time - b.time),
      };

    case "removeKeyframe":
      return { ...core, keyframes: core.keyframes.filter((k) => k.id !== action.id) };

    case "removeKeyframes": {
      const ids = new Set(action.ids);
      return { ...core, keyframes: core.keyframes.filter((k) => !ids.has(k.id)) };
    }

    // ---- effects and transitions ----------------------------------------
    case "setEffects": {
      const segment = core.segments.find((s) => s.id === action.targetId);
      if (segment) {
        return {
          ...core,
          segments: core.segments.map((s) =>
            s.id === action.targetId ? { ...s, fx: { ...s.fx, effects: action.effects } } : s,
          ),
        };
      }
      if (core.elements.some((e) => e.id === action.targetId)) {
        return {
          ...core,
          elements: core.elements.map((e) =>
            e.id === action.targetId ? { ...e, effects: action.effects } : e,
          ),
        };
      }
      return {
        ...core,
        audioLayers: core.audioLayers.map((a) =>
          a.id === action.targetId ? { ...a, effects: action.effects } : a,
        ),
      };
    }

    case "addTransition": {
      if (!core.segments.some((s) => s.id === action.transition.toId)) return core;
      const transition = {
        ...action.transition,
        duration: clamp(action.transition.duration, 0, 2),
      };
      return {
        ...core,
        transitions: [
          ...core.transitions.filter((t) => t.toId !== transition.toId),
          transition,
        ].sort((a, b) => a.toId.localeCompare(b.toId)),
      };
    }

    case "updateTransition":
      return {
        ...core,
        transitions: core.transitions.map((t) =>
          t.id === action.id ? { ...t, ...action.patch, duration: clamp(action.patch.duration ?? t.duration, 0, 2) } : t,
        ),
      };

    case "removeTransition":
      return { ...core, transitions: core.transitions.filter((t) => t.id !== action.id) };

    // ---- track and layer controls ---------------------------------------
    case "setTrackProps":
      return {
        ...core,
        tracks: core.tracks.map((t) =>
          t.id === action.id
            ? { ...t, ...action.patch, height: action.patch.height ? Math.max(30, Math.min(120, action.patch.height)) : t.height }
            : t,
        ),
      };

    case "reorderTrack": {
      const from = core.tracks.findIndex((t) => t.id === action.fromId);
      const to = core.tracks.findIndex((t) => t.id === action.toId);
      if (from < 0 || to < 0 || from === to) return core;
      const tracks = [...core.tracks];
      const [moved] = tracks.splice(from, 1);
      tracks.splice(to, 0, moved);
      return { ...core, tracks };
    }

    case "setSegmentFlags": {
      const target = core.segments.find((s) => s.id === action.id);
      if (!target) return core;
      return {
        ...core,
        segments: core.segments.map((s) =>
          s.id === action.id ? { ...s, fx: { ...s.fx, ...action.patch } } : s,
        ),
      };
    }

    // ---- editing operations ---------------------------------------------
    case "rippleDelete": {
      const item = items.find((i) => i.seg.id === action.id);
      if (!item) return core;
      const shifted = rippleShift(core, item.start, -item.duration);
      return {
        ...core,
        segments: core.segments.filter((s) => s.id !== action.id),
        ...shifted,
        keyframes: dropKeyframes(shifted.keyframes ?? core.keyframes, new Set([action.id])),
        transitions: core.transitions.filter((t) => t.toId !== action.id && t.fromId !== action.id),
        selectedId: core.selectedId === action.id ? null : core.selectedId,
        multiSelectedIds: core.multiSelectedIds.filter((id) => id !== action.id),
        playhead: clamp(core.playhead, 0, Math.max(0, total - item.duration)),
      };
    }

    case "rippleTrim": {
      const item = items.find((i) => i.seg.id === action.id);
      if (!item) return core;
      const clip = byId.get(item.seg.clipId);
      const max = clip?.duration ?? item.seg.out;
      const sourceDelta = action.delta * speedOf(item.seg);
      const nextOut = clamp(item.seg.out + sourceDelta, item.seg.in + MIN_CLIP, max);
      const applied = nextOut - item.seg.out;
      const timelineDelta = applied / speedOf(item.seg);
      if (Math.abs(applied) < 0.0001) return core;
      return {
        ...core,
        segments: core.segments.map((s) => (s.id === action.id ? { ...s, out: nextOut } : s)),
        ...rippleShift(core, item.end, timelineDelta),
        playhead: clamp(core.playhead, 0, Math.max(0, total + timelineDelta)),
      };
    }

    case "rollEdit": {
      const index = core.segments.findIndex((s) => s.id === action.id);
      if (index < 0 || index >= core.segments.length - 1) return core;
      const left = core.segments[index];
      const right = core.segments[index + 1];
      const leftClip = byId.get(left.clipId);
      const rightClip = byId.get(right.clipId);
      const leftMax = leftClip?.duration ?? left.out;
      const rightMax = rightClip?.duration ?? right.out;
      const leftOut = clamp(left.out + action.delta * speedOf(left), left.in + MIN_CLIP, leftMax);
      const rightIn = clamp(right.in + action.delta * speedOf(right), 0, right.out - MIN_CLIP);
      const leftApplied = (leftOut - left.out) / speedOf(left);
      const rightApplied = (rightIn - right.in) / speedOf(right);
      if (Math.abs(leftApplied - rightApplied) > 0.001) return core;
      return {
        ...core,
        segments: core.segments.map((s, i) =>
          i === index ? { ...s, out: leftOut } : i === index + 1 ? { ...s, in: rightIn } : s,
        ),
      };
    }

    case "slipEdit": {
      const target = core.segments.find((s) => s.id === action.id);
      if (!target) return core;
      const clip = byId.get(target.clipId);
      const max = clip?.duration ?? target.out;
      const span = target.out - target.in;
      const nextIn = clamp(target.in + action.delta, 0, max - span);
      return {
        ...core,
        segments: core.segments.map((s) =>
          s.id === action.id ? { ...s, in: nextIn, out: nextIn + span } : s,
        ),
      };
    }

    case "slideEdit": {
      const index = core.segments.findIndex((s) => s.id === action.id);
      const next = index + action.delta;
      if (index < 0 || next < 0 || next >= core.segments.length) return core;
      const segments = [...core.segments];
      [segments[index], segments[next]] = [segments[next], segments[index]];
      return { ...core, segments };
    }

    case "overwrite": {
      const clip = byId.get(action.clipId);
      if (!clip || clip.kind === "audio") return core;
      const at = clamp(action.at, 0, Math.max(0, total));
      const index = items.findIndex((i) => at < i.end);
      const segment: QSegment = {
        id: uid("seg"),
        clipId: clip.id,
        in: 0,
        out: clip.duration,
      };
      const segments = [...core.segments];
      segments.splice(index < 0 ? segments.length : index, 0, segment);
      return {
        ...core,
        segments,
        selectedId: segment.id,
        ...rippleShift(core, at, clip.duration),
      };
    }

    case "applyFXToSelection": {
      const ids = core.multiSelectedIds.length
        ? core.multiSelectedIds
        : core.selectedId
          ? [core.selectedId]
          : [];
      if (!ids.length) return core;
      const set = new Set(ids);
      return {
        ...core,
        segments: core.segments.map((s) =>
          set.has(s.id) ? { ...s, fx: { ...s.fx, ...action.patch } } : s,
        ),
      };
    }

    case "setElementPropsMany": {
      const ids = new Set(action.ids);
      return {
        ...core,
        elements: core.elements.map((e) => (ids.has(e.id) ? { ...e, ...action.patch } : e)),
      };
    }

    // ---- selection helpers ----------------------------------------------
    case "selectInRange": {
      const from = Math.min(action.from, action.to);
      const to = Math.max(action.from, action.to);
      const ids = items
        .filter((i) => i.start < to && i.end > from)
        .map((i) => i.seg.id);
      return { ...core, selectedId: ids[0] ?? null, multiSelectedIds: ids, selectedElementId: null, selectedAudioId: null };
    }

    case "selectBefore":
      return {
        ...core,
        multiSelectedIds: items.filter((i) => i.end <= action.time).map((i) => i.seg.id),
        selectedId: null,
        selectedElementId: null,
        selectedAudioId: null,
      };

    case "selectAfter":
      return {
        ...core,
        multiSelectedIds: items.filter((i) => i.start >= action.time).map((i) => i.seg.id),
        selectedId: null,
        selectedElementId: null,
        selectedAudioId: null,
      };

    case "selectLinked": {
      const origin = core.segments.find((s) => s.id === action.id);
      if (!origin?.fx?.linkId) return core;
      const ids = core.segments
        .filter((s) => s.fx?.linkId === origin.fx?.linkId)
        .map((s) => s.id);
      return { ...core, multiSelectedIds: ids, selectedId: ids[0] ?? null };
    }

    case "invertSelection": {
      const current = new Set(core.multiSelectedIds.length ? core.multiSelectedIds : core.selectedId ? [core.selectedId] : []);
      const ids = core.segments.map((s) => s.id).filter((id) => !current.has(id));
      return { ...core, multiSelectedIds: ids, selectedId: ids[0] ?? null };
    }

    case "selectOnTrack": {
      const track = core.tracks.find((t) => t.id === action.trackId);
      if (!track) return core;
      if (track.kind === "main") {
        const ids = items.filter((i) => i.clip.kind !== "audio").map((i) => i.seg.id);
        return { ...core, multiSelectedIds: ids, selectedId: ids[0] ?? null };
      }
      const elements = core.elements.filter((e) => e.trackId === action.trackId).map((e) => e.id);
      const audio = core.audioLayers.filter((a) => a.trackId === action.trackId).map((a) => a.id);
      if (audio.length && !elements.length) {
        return { ...core, selectedAudioId: audio[0], multiSelectedIds: audio, selectedId: null, selectedElementId: null };
      }
      return { ...core, selectedElementId: elements[0] ?? null, multiSelectedIds: elements, selectedId: null, selectedAudioId: null };
    }

    case "replaceCore":
      return normalizeCore(action.core);

    default:
      return core;
  }
}

const LIVE_ACTIONS = new Set<EditorAction["type"]>([
  "setProjectName",
  "updateClip",
  "select",
  "selectMany",
  "selectElement",
  "selectAudio",
  "selectInRange",
  "selectBefore",
  "selectAfter",
  "selectLinked",
  "invertSelection",
  "selectOnTrack",
  "seek",
  "playing",
  "aspect",
  "setCustomResolution",
  "muted",
]);

function applyAction(core: EditorCore, action: EditorAction): EditorCore {
  if (action.type === "batch") {
    let next = core;
    for (const part of action.actions) next = applyAction(next, part);
    return next;
  }
  return applyCore(core, action);
}

function commit(state: EditorState, next: EditorCore): EditorState {
  return {
    past: [...state.past, state.present].slice(-HISTORY_LIMIT),
    present: next,
    future: [],
  };
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  if (action.type === "undo") {
    if (state.past.length === 0) return state;
    return {
      past: state.past.slice(0, -1),
      present: state.past[state.past.length - 1],
      future: [state.present, ...state.future],
    };
  }

  if (action.type === "redo") {
    if (state.future.length === 0) return state;
    return {
      past: [...state.past, state.present],
      present: state.future[0],
      future: state.future.slice(1),
    };
  }

  const next = applyAction(state.present, action);
  if (next === state.present) return state;
  return LIVE_ACTIONS.has(action.type) ? { ...state, present: next } : commit(state, next);
}

