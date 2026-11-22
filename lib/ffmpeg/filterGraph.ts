/**
 * lib/ffmpeg/filterGraph.ts
 *
 * Pure, deterministic translation from Cue's structural timeline shapes to an
 * FFmpeg argument vector and `filter_complex` graph.
 *
 * Design rules:
 *  - no clock, randomness, environment reads, or mutation of the input;
 *  - every floating point value is normalised through `round3`/`fmt` before it
 *    reaches a command line, so NaN/Infinity can never leak into `args`;
 *  - the graph is always complete: if a feature cannot be represented exactly,
 *    a note is emitted and a safe approximation is used instead;
 *  - input pads are allocated in first-reference order and `split`/`asplit`
 *    are inserted automatically when one decoded stream feeds many filters.
 */

import type {
  CompileInput,
  FilterGraphPlan,
  InputElement,
  InputSegment,
  InputTransition,
  MediaProbe,
} from "@/lib/ffmpeg/types";

const EPSILON = 1e-6;
const DEFAULT_FPS = 30;
const DEFAULT_DURATION = 1;
const DEFAULT_FONT_SIZE = 0.05; // fraction of the frame height
const DEFAULT_FONT_COLOR = "white";
const BOX_COLOR = "black@0.62";
const SILENCE_RATE = 48000;

type NoteSink = (message: string) => void;

interface ResolvedInputs {
  /** Input entries in stable (first-reference) order; matches `-i` order. */
  inputs: { clipId: string; path: string }[];
  indexById: Map<string, number>;
  /** Per-clip FIFO of video pad labels (e.g. `[0:v]` or split outputs). */
  videoPads: Map<string, string[]>;
  /** Per-clip FIFO of audio pad labels (e.g. `[0:a]` or asplit outputs). */
  audioPads: Map<string, string[]>;
  /** `split` / `asplit` chains that must precede the rest of the graph. */
  splitFilters: string[];
}

interface SegmentTiming {
  segment: InputSegment;
  /** Source trim interval. */
  sourceStart: number;
  sourceEnd: number;
  /** Speed-adjusted duration on the output timeline. */
  duration: number;
  speed: number;
  /** Filter output label for this segment, e.g. `[vseg0]`. */
  label: string;
}

/* -------------------------------------------------------------------------- */
/* Small deterministic helpers                                                 */
/* -------------------------------------------------------------------------- */

/** Round to millisecond precision and collapse -0/NaN/Infinity to 0. */
function round3(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Canonical textual form used everywhere in `args` and `filterComplex`. */
function fmt(value: number): string {
  return String(round3(value));
}

/** Return a finite fallback for missing/broken numeric fields, optionally noting it. */
function finiteOr(
  value: number | undefined,
  fallback: number,
  note?: NoteSink,
  message?: string,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    // `undefined` simply means "field not set"; only a broken numeric value
    // (NaN/Infinity) is worth reporting to the caller.
    if (note && message && typeof value === "number") note(message);
    return fallback;
  }
  return value;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Positive, even integer - required by yuv420p and most codecs. */
function evenInt(value: number, minimum = 2): number {
  const rounded = Math.max(minimum, Math.round(Number.isFinite(value) ? value : minimum));
  return rounded % 2 === 0 ? rounded : rounded + 1;
}

function degreesToRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Quote a drawtext value for FFmpeg's filtergraph parser.
 *
 * A single-quoted region makes colons, commas and brackets literal, which is
 * exactly what caption text needs. Only backslashes and the quote character
 * itself need escaping inside that region. Newlines are flattened because a
 * filter option cannot span lines.
 */
function escapeDrawtextText(text: string): string {
  const flat = text.replace(/\r?\n/g, " ");
  return `'${flat.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

function findClip(input: CompileInput, clipId: string): InputClipLike | undefined {
  return input.clips.find((clip) => clip.id === clipId);
}

type InputClipLike = CompileInput["clips"][number];

function probeFor(input: CompileInput, clipId: string): MediaProbe | undefined {
  return input.probes[clipId] as MediaProbe | undefined;
}

/** FFmpeg extension implied by probe data, falling back to the clip record. */
function extensionForKind(kind: "video" | "image" | "audio" | undefined): string {
  if (kind === "audio") return "mp3";
  if (kind === "image") return "png";
  return "mp4";
}

function hasText(element: InputElement): boolean {
  return typeof element.text === "string" && element.text.length > 0;
}

/** True when an element consumes a decoded video/image clip pad. */
function usesMedia(element: InputElement): boolean {
  if (typeof element.clipId !== "string" || element.clipId.length === 0) return false;
  if (element.kind === "video" || element.kind === "image") return true;
  // A sticker may be either a glyph (text) or a small image (clipId).
  return element.kind === "sticker" && !hasText(element);
}

function isTextLike(element: InputElement): boolean {
  return element.kind === "text" || element.kind === "caption" || element.kind === "sticker";
}

/** Whether a clip can feed an audio chain. Unknown clips are optimistically included. */
function clipHasAudio(input: CompileInput, clipId: string): boolean {
  const probe = probeFor(input, clipId);
  if (probe) return probe.kind !== "image" && probe.audioCodec !== null;
  const clip = findClip(input, clipId);
  return clip ? clip.kind !== "image" : true;
}

/** Speed must be strictly positive; out-of-range values are clamped with a note. */
function sanitizeSpeed(speed: number | undefined, id: string, note: NoteSink): number {
  const value = finiteOr(speed, 1, note, `Segment '${id}' has an invalid speed; used 1.`);
  if (value <= 0) {
    note(`Segment '${id}' has a non-positive speed; used 1.`);
    return 1;
  }
  const clamped = clamp(value, 0.05, 20);
  if (clamped !== value) {
    note(`Segment '${id}' speed ${fmt(value)} clamped to ${fmt(clamped)} for FFmpeg.`);
  }
  return clamped;
}

/**
 * Export duration is the furthest end of any segment, element or audio layer,
 * widened only when speed-adjusted segments would otherwise be truncated.
 */
function computeDuration(input: CompileInput, note: NoteSink): number {
  let literalEnd = 0;
  for (const segment of input.segments) {
    literalEnd = Math.max(literalEnd, finiteOr(segment.out, 0));
  }
  for (const element of input.elements) {
    literalEnd = Math.max(
      literalEnd,
      finiteOr(element.start, 0) + finiteOr(element.duration, 0),
    );
  }
  for (const layer of input.audioLayers) {
    literalEnd = Math.max(literalEnd, finiteOr(layer.start, 0) + finiteOr(layer.duration, 0));
  }

  const fps = clamp(finiteOr(input.settings.fps, DEFAULT_FPS), 1, 240);
  let speedAdjustedEnd = 0;
  for (const segment of input.segments) {
    const speed = sanitizeSpeed(segment.fx?.speed, segment.id, note);
    const sourceStart = Math.max(0, finiteOr(segment.in, 0));
    const sourceEnd = Math.max(sourceStart + 1 / fps, finiteOr(segment.out, sourceStart + 1 / fps));
    speedAdjustedEnd += (sourceEnd - sourceStart) / speed;
  }

  if (speedAdjustedEnd > literalEnd + EPSILON) {
    note("Export duration extended to cover the speed-adjusted segment timeline.");
  }

  let duration = round3(Math.max(literalEnd, speedAdjustedEnd));
  if (!Number.isFinite(duration) || duration <= 0) {
    duration = DEFAULT_DURATION;
    note("Timeline has no positive duration; exported one second of black/silence.");
  }
  return duration;
}

/* -------------------------------------------------------------------------- */
/* Input resolution and pad allocation                                         */
/* -------------------------------------------------------------------------- */

/**
 * Collects only clips that are actually referenced, in first-reference order:
 * segments first, then media elements, then audio layers. Repeated references
 * to one clip share a single `-i` entry and get `split`/`asplit` output pads.
 */
function resolveInputs(input: CompileInput, note: NoteSink): ResolvedInputs {
  const clipIds: string[] = [];
  const seen = new Set<string>();
  const remember = (clipId: string | undefined): void => {
    if (typeof clipId !== "string" || clipId.length === 0 || seen.has(clipId)) return;
    seen.add(clipId);
    clipIds.push(clipId);
  };

  for (const segment of input.segments) remember(segment.clipId);
  for (const element of input.elements) {
    if (usesMedia(element)) remember(element.clipId);
  }
  for (const layer of input.audioLayers) remember(layer.clipId);

  const inputs = clipIds.map((clipId) => {
    const probe = probeFor(input, clipId);
    const clip = findClip(input, clipId);
    const extension = extensionForKind(probe ? probe.kind : clip ? clip.kind : undefined);
    if (!probe && !clip) {
      note(`Clip '${clipId}' has neither a probe nor a clip record; assumed MP4 video.`);
    }
    const path = input.inputPathFor
      ? input.inputPathFor(clipId, extension)
      : `${clipId}.${extension}`;
    return { clipId, path };
  });

  const indexById = new Map<string, number>();
  inputs.forEach((entry, index) => indexById.set(entry.clipId, index));

  // Build the consumer queues in the same order the chains will be emitted.
  const videoConsumers: string[] = [];
  const audioConsumers: string[] = [];
  for (const segment of input.segments) {
    videoConsumers.push(segment.clipId);
    if (!clipHasAudio(input, segment.clipId)) {
      note(
        `Segment '${segment.id}' references clip '${segment.clipId}' with no audio stream; ` +
          "no audio chain was emitted.",
      );
    } else {
      audioConsumers.push(segment.clipId);
    }
  }
  for (const element of input.elements) {
    if (usesMedia(element)) videoConsumers.push(element.clipId as string);
  }
  for (const layer of input.audioLayers) {
    if (!clipHasAudio(input, layer.clipId)) {
      note(
        `Audio layer '${layer.id}' references clip '${layer.clipId}' with no audio stream; ` +
          "the layer was skipped.",
      );
    } else {
      audioConsumers.push(layer.clipId);
    }
  }

  const videoPads = new Map<string, string[]>();
  const audioPads = new Map<string, string[]>();
  const splitFilters: string[] = [];

  const allocatePads = (
    consumers: string[],
    audio: boolean,
    target: Map<string, string[]>,
  ): void => {
    const kind = audio ? "a" : "v";
    for (const entry of inputs) {
      const count = consumers.reduce((total, id) => total + (id === entry.clipId ? 1 : 0), 0);
      const inputIndex = indexById.get(entry.clipId);
      if (typeof inputIndex !== "number" || count === 0) {
        target.set(entry.clipId, []);
        continue;
      }
      const source = `[${inputIndex}:${kind}]`;
      if (count === 1) {
        target.set(entry.clipId, [source]);
        continue;
      }
      const outputs: string[] = [];
      for (let index = 0; index < count; index += 1) {
        outputs.push(`[s${audio ? "a" : "v"}${inputIndex}_${index}]`);
      }
      target.set(entry.clipId, outputs);
      splitFilters.push(`${source}${audio ? "asplit" : "split"}=${count}${outputs.join("")}`);
    }
  };

  allocatePads(videoConsumers, false, videoPads);
  allocatePads(audioConsumers, true, audioPads);

  return { inputs, indexById, videoPads, audioPads, splitFilters };
}

/** Take the next allocated pad for a clip, with a safe fallback for odd input. */
function takePad(
  pads: Map<string, string[]>,
  clipId: string,
  indexById: Map<string, number>,
  audio: boolean,
): string {
  const queue = pads.get(clipId);
  const allocated = queue && queue.shift();
  if (allocated) return allocated;
  const index = indexById.get(clipId);
  return `[${typeof index === "number" ? index : 0}:${audio ? "a" : "v"}]`;
}

/* -------------------------------------------------------------------------- */
/* Segment timing                                                              */
/* -------------------------------------------------------------------------- */

function buildSegmentTimings(
  input: CompileInput,
  note: NoteSink,
  fps: number,
): SegmentTiming[] {
  return input.segments.map((segment, index) => {
    const speed = sanitizeSpeed(segment.fx?.speed, segment.id, note);
    const rawStart = finiteOr(segment.in, 0);
    const rawEnd = finiteOr(segment.out, rawStart + 1 / fps);
    const sourceStart = round3(Math.max(0, rawStart));
    const sourceEnd = round3(Math.max(sourceStart + 1 / fps, rawEnd));
    if (rawEnd <= rawStart) {
      note(`Segment '${segment.id}' has a non-positive trim range; used one frame.`);
    }
    return {
      segment,
      sourceStart,
      sourceEnd,
      duration: round3((sourceEnd - sourceStart) / speed),
      speed,
      label: `[vseg${index}]`,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* Main video sequence                                                         */
/* -------------------------------------------------------------------------- */

function findTransition(
  transitions: InputTransition[],
  fromId: string,
  toId: string,
): InputTransition | undefined {
  return transitions.find((transition) => {
    return transition.fromId === fromId && transition.toId === toId;
  });
}

/** Emits one labelled trim/grade/fade chain for a main timeline segment. */
function buildSegmentChain(
  timing: SegmentTiming,
  pads: ResolvedInputs,
  note: NoteSink,
  width: number,
  height: number,
  fps: number,
): string {
  const segment = timing.segment;
  const fx = segment.fx;
  const source = takePad(pads.videoPads, segment.clipId, pads.indexById, false);

  const parts: string[] = [
    `trim=start=${fmt(timing.sourceStart)}:end=${fmt(timing.sourceEnd)}`,
    `setpts=(PTS-STARTPTS)/${fmt(timing.speed)}`,
    `fps=${fmt(fps)}`,
    `scale=${width}:${height}:force_original_aspect_ratio=increase`,
    `crop=${width}:${height}`,
    "format=yuv420p",
  ];

  const brightness = fx?.brightness;
  const contrast = fx?.contrast;
  const saturation = fx?.saturation;
  if (
    typeof brightness === "number" ||
    typeof contrast === "number" ||
    typeof saturation === "number"
  ) {
    const b = clamp(finiteOr(brightness, 0), -1, 1);
    const c = clamp(finiteOr(contrast, 1), -1000, 1000);
    const s = clamp(finiteOr(saturation, 1), 0, 3);
    const wasClamped =
      (typeof brightness === "number" && b !== brightness) ||
      (typeof contrast === "number" && c !== contrast) ||
      (typeof saturation === "number" && s !== saturation);
    if (wasClamped) {
      note(`Segment '${segment.id}' colour adjustments were clamped to FFmpeg eq ranges.`);
    }
    parts.push(`eq=brightness=${fmt(b)}:contrast=${fmt(c)}:saturation=${fmt(s)}`);
  }

  if (typeof fx?.rotation === "number" && Number.isFinite(fx.rotation) && fx.rotation !== 0) {
    parts.push(
      `rotate=${fmt(degreesToRadians(fx.rotation))}:ow=${width}:oh=${height}:c=black`,
    );
  }

  // Pixel translations are straightforward: enlarge the canvas, then crop the
  // same window back out. Anything ambiguous is reported instead of guessed.
  if (typeof fx?.x === "number" || typeof fx?.y === "number") {
    const rawX = finiteOr(fx?.x, 0);
    const rawY = finiteOr(fx?.y, 0);
    const dx = Math.round(rawX);
    const dy = Math.round(rawY);
    if (dx !== 0 || dy !== 0) {
      const padWidth = evenInt(width + Math.abs(dx));
      const padHeight = evenInt(height + Math.abs(dy));
      parts.push(
        `pad=w=${padWidth}:h=${padHeight}:x=${dx > 0 ? Math.abs(dx) : 0}:` +
          `y=${dy > 0 ? Math.abs(dy) : 0}:color=black`,
      );
      parts.push(
        `crop=${width}:${height}:x=${dx < 0 ? Math.abs(dx) : 0}:` +
          `y=${dy < 0 ? Math.abs(dy) : 0}`,
      );
    } else if (rawX !== 0 || rawY !== 0) {
      note(`Segment '${segment.id}' sub-pixel x/y translation could not be represented.`);
    }
  }

  const fadeIn = clamp(finiteOr(fx?.fadeIn, 0), 0, timing.duration);
  if (fadeIn > 0) parts.push(`fade=t=in:st=0:d=${fmt(fadeIn)}`);
  const fadeOut = clamp(finiteOr(fx?.fadeOut, 0), 0, timing.duration);
  if (fadeOut > 0) {
    parts.push(`fade=t=out:st=${fmt(Math.max(0, timing.duration - fadeOut))}:d=${fmt(fadeOut)}`);
  }

  if (fx?.locked) {
    note(`Segment '${segment.id}' is locked; lock state has no effect on rendering.`);
  }
  if (typeof fx?.scale === "number" && fx.scale !== 1) {
    note(`Segment '${segment.id}' fx.scale is not applied (segments always fill the canvas).`);
  }
  if (typeof fx?.crop === "number" && fx.crop !== 0) {
    note(`Segment '${segment.id}' fx.crop is not applied; only aspect-fill crop is used.`);
  }

  return `${source}${parts.join(",")}${timing.label}`;
}

/**
 * Combines all segment chains into `[vcat]`. Consecutive segments without a
 * usable transition are concatenated; valid non-cut transitions split the
 * sequence into groups that are joined with `xfade=transition=fade`.
 */
function buildMainVideo(
  filters: string[],
  timings: SegmentTiming[],
  input: CompileInput,
  pads: ResolvedInputs,
  note: NoteSink,
  width: number,
  height: number,
  fps: number,
  duration: number,
): void {
  if (timings.length === 0) {
    note("No video segments; exported a black background.");
    filters.push(`color=c=black:s=${width}x${height}:r=${fmt(fps)}:d=${fmt(duration)},format=yuv420p[vcat]`);
    return;
  }

  for (const timing of timings) {
    filters.push(buildSegmentChain(timing, pads, note, width, height, fps));
  }

  const transitions = input.transitions ? input.transitions.slice() : [];
  const segmentIds = new Set(input.segments.map((segment) => segment.id));
  for (const transition of transitions) {
    if (transition.fromId === null) {
      note(`Transition '${transition.id}' starts at the project beginning; no clip to blend from.`);
    } else if (!segmentIds.has(transition.fromId) || !segmentIds.has(transition.toId)) {
      note(`Transition '${transition.id}' references an unknown segment and was ignored.`);
    }
  }

  const groups: SegmentTiming[][] = [[timings[0]]];
  const boundaries: (InputTransition | undefined)[] = [];
  for (let index = 1; index < timings.length; index += 1) {
    const previous = timings[index - 1];
    const next = timings[index];
    const transition = findTransition(transitions, previous.segment.id, next.segment.id);
    let usable = false;
    if (transition) {
      if (transition.type === "cut") {
        note(`Cut at '${next.segment.id}' uses plain concatenation.`);
      } else {
        const transitionDuration = finiteOr(transition.duration, 0);
        const limit = Math.min(previous.duration, next.duration);
        if (transitionDuration <= EPSILON || transitionDuration >= limit) {
          note(
            `Transition '${transition.id}' duration ${fmt(transitionDuration)} is too long or ` +
              "non-positive for its clips; concatenated instead.",
          );
        } else {
          if (transition.type !== "fade") {
            note(`Transition '${transition.id}' type '${transition.type}' rendered as a fade.`);
          }
          usable = true;
        }
      }
    }
    if (usable) {
      boundaries.push(transition);
      groups.push([next]);
    } else {
      groups[groups.length - 1].push(next);
    }
  }

  const groupLabels: string[] = [];
  const groupDurations: number[] = [];
  groups.forEach((group, groupIndex) => {
    groupDurations.push(round3(group.reduce((sum, timing) => sum + timing.duration, 0)));
    if (group.length === 1) {
      groupLabels.push(group[0].label);
      return;
    }
    const label = `[vgrp${groupIndex}]`;
    filters.push(`${group.map((timing) => timing.label).join("")}concat=n=${group.length}:v=1:a=0${label}`);
    groupLabels.push(label);
  });

  if (groupLabels.length === 1) {
    filters.push(`${groupLabels[0]}null[vcat]`);
    return;
  }

  let running = groupDurations[0];
  let accumulated = groupLabels[0];
  for (let index = 1; index < groupLabels.length; index += 1) {
    const transition = boundaries[index - 1];
    const transitionDuration = finiteOr(transition ? transition.duration : 0, 0);
    const offset = round3(Math.max(0, running - transitionDuration));
    const label = index === groupLabels.length - 1 ? "[vcat]" : `[vxf${index}]`;
    filters.push(
      `${accumulated}${groupLabels[index]}xfade=transition=fade:duration=${fmt(transitionDuration)}` +
        `:offset=${fmt(offset)}${label}`,
    );
    running = round3(running + groupDurations[index] - transitionDuration);
    accumulated = label;
  }
}

/* -------------------------------------------------------------------------- */
/* Overlay elements                                                            */
/* -------------------------------------------------------------------------- */

/** Normalised element window on the export timeline. */
function elementWindow(element: InputElement, fps: number, note: NoteSink): {
  start: number;
  end: number;
  duration: number;
} {
  const start = round3(Math.max(0, finiteOr(element.start, 0)));
  const duration = round3(
    Math.max(1 / fps, finiteOr(element.duration, 1 / fps, note, `Element '${element.id}' has an invalid duration; used one frame.`)),
  );
  return { start, end: round3(start + duration), duration };
}

function fontColorWithAlpha(element: InputElement, note: NoteSink): string {
  const raw = element.color;
  let color = DEFAULT_FONT_COLOR;
  if (typeof raw === "string" && raw.length > 0) {
    const hex6 = /^#?([0-9a-fA-F]{6})$/.exec(raw);
    const hex3 = /^#?([0-9a-fA-F]{3})$/.exec(raw);
    if (hex6) {
      color = `0x${hex6[1].toLowerCase()}`;
    } else if (hex3) {
      color = `0x${hex3[1]
        .toLowerCase()
        .split("")
        .map((digit) => digit + digit)
        .join("")}`;
    } else if (/^[A-Za-z]+$/.test(raw)) {
      color = raw;
    } else {
      note(`Element '${element.id}' colour '${raw}' is not a CSS hex/named colour; used white.`);
    }
  }
  const opacity = clamp(finiteOr(element.opacity, 1), 0, 1);
  return opacity < 1 ? `${color}@${fmt(opacity)}` : color;
}

/** Normalised x/y (0..1 of the available drawing area) to drawtext expressions. */
function drawtextPosition(element: InputElement): { x: string; y: string } {
  const px = clamp(finiteOr(element.x, 0.5), -1, 2);
  const py = clamp(finiteOr(element.y, 0.5), -1, 2);
  return {
    x: `${fmt(px)}*(W-text_w)`,
    y: `${fmt(py)}*(H-text_h)`,
  };
}

function buildTextOverlay(
  current: string,
  element: InputElement,
  index: number,
  note: NoteSink,
  height: number,
  fps: number,
  fontPath?: string,
): string {
  const window = elementWindow(element, fps, note);
  const fontSizeFraction = clamp(finiteOr(element.fontSize, DEFAULT_FONT_SIZE), 0.001, 1);
  if (typeof element.fontSize === "number" && element.fontSize > 1) {
    note(`Element '${element.id}' fontSize treated as a fraction of frame height and clamped.`);
  }
  const fontSizePx = Math.max(1, Math.round(fontSizeFraction * height));
  const position = drawtextPosition(element);
  const options: string[] = [];
  if (fontPath) {
    options.push(`fontfile=${fontPath}`);
  } else {
    note(`Element '${element.id}' needs a font file for drawtext; pass fontPath when rendering in FFmpeg.wasm.`);
  }
  options.push(
    `text=${escapeDrawtextText(element.text as string)}`,
    `fontsize=${fontSizePx}`,
    `fontcolor=${fontColorWithAlpha(element, note)}`,
    `x=${position.x}`,
    `y=${position.y}`,
  );
  if (element.background) options.push(`box=1:boxcolor=${BOX_COLOR}`);
  if (typeof element.rotation === "number" && Number.isFinite(element.rotation) && element.rotation !== 0) {
    options.push(`rotation=${fmt(degreesToRadians(element.rotation))}`);
  }
  options.push(`enable='between(t,${fmt(window.start)},${fmt(window.end)})'`);

  if (element.fadeIn && element.fadeIn > 0 || element.fadeOut && element.fadeOut > 0) {
    note(`Element '${element.id}' text fade-in/out is not representable; used a hard enable window.`);
  }
  if (element.animation) {
    note(`Element '${element.id}' animation '${element.animation}' is not representable for text.`);
  }
  if (element.filter) {
    note(`Element '${element.id}' filter '${element.filter}' is not representable for text.`);
  }
  if (element.font) {
    note(`Element '${element.id}' requests font '${element.font}'; FFmpeg's default font is used.`);
  }
  if (element.locked) {
    note(`Element '${element.id}' is locked; lock state has no effect on rendering.`);
  }

  return `${current}drawtext=${options.join(":")}[vov${index}]`;
}

function buildMediaOverlay(
  filters: string[],
  current: string,
  element: InputElement,
  index: number,
  input: CompileInput,
  pads: ResolvedInputs,
  note: NoteSink,
  fps: number,
): string {
  const clipId = element.clipId as string;
  const source = takePad(pads.videoPads, clipId, pads.indexById, false);
  const probe = probeFor(input, clipId);
  const clip = findClip(input, clipId);
  const isImage = probe ? probe.kind === "image" : clip ? clip.kind === "image" : false;
  const sourceWidth = Math.max(2, finiteOr(probe ? probe.width : clip ? clip.width : undefined, 1280));
  const sourceHeight = Math.max(2, finiteOr(probe ? probe.height : clip ? clip.height : undefined, 720));
  const window = elementWindow(element, fps, note);

  const rawScale = finiteOr(element.scale, 1);
  const scale = clamp(rawScale, 0.01, 4);
  if (scale !== rawScale) {
    note(`Element '${element.id}' scale clamped to ${fmt(scale)}.`);
  }
  const overlayWidth = evenInt(sourceWidth * scale);
  const overlayHeight = evenInt(sourceHeight * scale);

  const parts: string[] = [];
  if (isImage) {
    // A still input is a single frame; loop it so `enable` can show it for the
    // whole element window without requiring per-input `-loop 1` in `args`.
    parts.push("loop=loop=-1:size=1:start=0");
    parts.push(`trim=duration=${fmt(window.duration)}`);
    parts.push("setpts=PTS-STARTPTS");
  } else {
    const sourceIn = Math.max(0, finiteOr(element.sourceIn, 0));
    parts.push(`trim=start=${fmt(sourceIn)}:end=${fmt(sourceIn + window.duration)}`);
    parts.push("setpts=PTS-STARTPTS");
  }
  parts.push(`fps=${fmt(fps)}`);
  parts.push(`scale=${overlayWidth}:${overlayHeight}:force_original_aspect_ratio=decrease`);

  const opacity = clamp(finiteOr(element.opacity, 1), 0, 1);
  const fadeIn = clamp(finiteOr(element.fadeIn, 0), 0, window.duration);
  const fadeOut = clamp(finiteOr(element.fadeOut, 0), 0, window.duration);
  const rotation =
    typeof element.rotation === "number" && Number.isFinite(element.rotation)
      ? element.rotation
      : 0;
  const needsAlpha = opacity < 1 || fadeIn > 0 || fadeOut > 0 || rotation !== 0;
  if (needsAlpha) parts.push("format=rgba");
  if (opacity < 1) parts.push(`colorchannelmixer=aa=${fmt(opacity)}`);
  if (fadeIn > 0) parts.push(`fade=t=in:st=0:d=${fmt(fadeIn)}:alpha=1`);
  if (fadeOut > 0) {
    parts.push(`fade=t=out:st=${fmt(Math.max(0, window.duration - fadeOut))}:d=${fmt(fadeOut)}:alpha=1`);
  }
  if (rotation !== 0) parts.push(`rotate=${fmt(degreesToRadians(rotation))}:c=none`);

  const px = clamp(finiteOr(element.x, 0.5), -1, 2);
  const py = clamp(finiteOr(element.y, 0.5), -1, 2);
  const overlayOptions = [
    `x=${fmt(px)}*(W-w)`,
    `y=${fmt(py)}*(H-h)`,
    `enable='between(t,${fmt(window.start)},${fmt(window.end)})'`,
    "format=auto",
  ];
  const overlayLabel = `[ovsrc${index}]`;
  const outputLabel = `[vov${index}]`;

  if (element.animation) {
    note(`Element '${element.id}' animation '${element.animation}' is not representable; rendered static.`);
  }
  if (element.filter) {
    note(`Element '${element.id}' filter '${element.filter}' is not representable; ignored.`);
  }
  if (element.locked) {
    note(`Element '${element.id}' is locked; lock state has no effect on rendering.`);
  }

  filters.push(`${source}${parts.join(",")}${overlayLabel}`);
  return `${current}${overlayLabel}overlay=${overlayOptions.join(":")}${outputLabel}`;
}

/** Applies elements in array order and returns the final current video label. */
function applyOverlays(
  filters: string[],
  current: string,
  input: CompileInput,
  pads: ResolvedInputs,
  note: NoteSink,
  height: number,
  fps: number,
): string {
  let label = current;
  input.elements.forEach((element, index) => {
    let chain: string;
    if (isTextLike(element) && hasText(element)) {
      chain = buildTextOverlay(label, element, index, note, height, fps, input.fontPath);
    } else if (usesMedia(element)) {
      chain = buildMediaOverlay(filters, label, element, index, input, pads, note, fps);
    } else {
      note(`Element '${element.id}' has neither usable text nor a media clip; skipped.`);
      return;
    }
    // Every element builder terminates its chain at `[vov<index>]`.
    filters.push(chain);
    label = `[vov${index}]`;
  });
  return label;
}

/* -------------------------------------------------------------------------- */
/* Audio                                                                       */
/* -------------------------------------------------------------------------- */

function buildAudio(
  filters: string[],
  input: CompileInput,
  pads: ResolvedInputs,
  timings: SegmentTiming[],
  note: NoteSink,
  fps: number,
): void {
  const chains: string[] = [];

  for (let index = 0; index < input.segments.length; index += 1) {
    const segment = input.segments[index];
    if (!clipHasAudio(input, segment.clipId)) continue;
    const timing = timings[index];
    const source = takePad(pads.audioPads, segment.clipId, pads.indexById, true);
    const parts: string[] = [
      `atrim=start=${fmt(timing.sourceStart)}:end=${fmt(timing.sourceEnd)}`,
      "asetpts=PTS-STARTPTS",
      `aformat=sample_rates=${SILENCE_RATE}:channel_layouts=stereo`,
    ];
    if (timing.speed !== 1) {
      const tempo = clamp(timing.speed, 0.5, 2);
      if (tempo !== timing.speed) {
        note(`Segment '${segment.id}' speed ${fmt(timing.speed)} clamped to ${fmt(tempo)} for atempo.`);
      }
      parts.push(`atempo=${fmt(tempo)}`);
    }
    parts.push(`volume=${fmt(clamp(finiteOr(segment.fx?.volume, 1), 0, 4))}`);

    const fadeIn = clamp(finiteOr(segment.fx?.fadeIn, 0), 0, timing.duration);
    if (fadeIn > 0) parts.push(`afade=t=in:st=0:d=${fmt(fadeIn)}`);
    const fadeOut = clamp(finiteOr(segment.fx?.fadeOut, 0), 0, timing.duration);
    if (fadeOut > 0) {
      parts.push(`afade=t=out:st=${fmt(Math.max(0, timing.duration - fadeOut))}:d=${fmt(fadeOut)}`);
    }

    const label = `[aseg${index}]`;
    filters.push(`${source}${parts.join(",")}${label}`);
    chains.push(label);
  }

  input.audioLayers.forEach((layer, index) => {
    if (!clipHasAudio(input, layer.clipId)) return;
    const source = takePad(pads.audioPads, layer.clipId, pads.indexById, true);
    const sourceIn = Math.max(0, finiteOr(layer.sourceIn, 0));
    const duration = Math.max(1 / fps, finiteOr(layer.duration, 0));
    const start = Math.max(0, finiteOr(layer.start, 0));
    const parts: string[] = [
      `atrim=start=${fmt(sourceIn)}:end=${fmt(sourceIn + duration)}`,
      "asetpts=PTS-STARTPTS",
      `aformat=sample_rates=${SILENCE_RATE}:channel_layouts=stereo`,
      `adelay=${Math.round(start * 1000)}:all=1`,
      `volume=${fmt(clamp(finiteOr(layer.volume, 1), 0, 4))}`,
    ];

    const fadeIn = clamp(finiteOr(layer.fadeIn, 0), 0, duration);
    if (fadeIn > 0) parts.push(`afade=t=in:st=0:d=${fmt(fadeIn)}`);
    const fadeOut = clamp(finiteOr(layer.fadeOut, 0), 0, duration);
    if (fadeOut > 0) {
      parts.push(`afade=t=out:st=${fmt(Math.max(0, duration - fadeOut))}:d=${fmt(fadeOut)}`);
    }
    if (layer.muted) parts.push("volume=0");
    if (typeof layer.ducking === "number" && layer.ducking > 0) {
      note(`Audio layer '${layer.id}' ducking is not representable in a single amix.`);
    }

    const label = `[alayer${index}]`;
    filters.push(`${source}${parts.join(",")}${label}`);
    chains.push(label);
  });

  if (chains.length > 0) {
    filters.push(
      `${chains.join("")}amix=inputs=${chains.length}:duration=longest:normalize=0[aout]`,
    );
  } else {
    filters.push(`anullsrc=r=${SILENCE_RATE}:cl=stereo[aout]`);
    note("Timeline has no audio inputs; emitted generated stereo silence.");
  }
}

/* -------------------------------------------------------------------------- */
/* Public entry point                                                          */
/* -------------------------------------------------------------------------- */

/** Compile a structural Cue timeline into a deterministic FFmpeg render plan. */
export function compileFilterGraph(input: CompileInput): FilterGraphPlan {
  const noteSet = new Set<string>();
  const note: NoteSink = (message) => {
    noteSet.add(message);
  };

  const settings = input.settings;
  const fps = clamp(finiteOr(settings.fps, DEFAULT_FPS), 1, 240);
  const width = evenInt(finiteOr(settings.width, 1280), 16);
  const height = evenInt(finiteOr(settings.height, 720), 16);
  const duration = computeDuration(input, note);

  const pads = resolveInputs(input, note);
  const filters: string[] = pads.splitFilters.slice();

  const timings = buildSegmentTimings(input, note, fps);
  buildMainVideo(filters, timings, input, pads, note, width, height, fps, duration);

  const afterOverlays = applyOverlays(filters, "[vcat]", input, pads, note, height, fps);
  filters.push(`${afterOverlays}null[vout]`);

  buildAudio(filters, input, pads, timings, note, fps);

  const filterComplex = filters.join(";\n");
  const args: string[] = ["-y"];
  for (const entry of pads.inputs) args.push("-i", entry.path);
  args.push("-filter_complex", filterComplex);
  args.push("-map", "[vout]", "-map", "[aout]");
  args.push("-t", fmt(duration), "-r", fmt(fps));
  args.push(
    "-c:v",
    settings.videoCodec,
    "-preset",
    settings.preset,
    "-crf",
    String(Math.round(clamp(finiteOr(settings.crf, 23), 0, 51))),
  );
  if (settings.videoCodec === "libvpx-vp9") {
    note("'-preset' is an x264 option; VP9 renders may ignore it.");
  }
  args.push(
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    settings.audioCodec,
    "-b:a",
    `${Math.round(clamp(finiteOr(settings.audioBitrateKbps, 160), 32, 10240))}k`,
    "-shortest",
  );
  if (settings.container === "mp4") args.push("-movflags", "+faststart");
  args.push(
    typeof input.outputPath === "string" && input.outputPath.length > 0
      ? input.outputPath
      : `output.${settings.container}`,
  );

  return {
    args,
    filterComplex,
    videoMap: "[vout]",
    audioMap: "[aout]",
    inputs: pads.inputs.slice(),
    duration,
    notes: Array.from(noteSet),
  };
}

