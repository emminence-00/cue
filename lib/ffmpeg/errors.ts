/**
 * FFmpeg failure classification and user-facing error copy for Cue's renders.
 *
 * Deliberately decoupled from React, the editor and the quick-cut layer so the
 * same code can run in a worker or a test harness. Only the structural types in
 * `@/lib/ffmpeg/types` are used.
 */

import { RenderError } from "@/lib/ffmpeg/types";
import type { ExportSettings, MediaProbe, RenderErrorCode } from "@/lib/ffmpeg/types";

const MAX_DETAILS_LENGTH = 1_200;
const BYTES_PER_PIXEL = 4;
/** Decode + filter + encode buffers held at once, per input. */
const DECODE_BUFFER_FACTOR = 6;
/** Same client WASM budget used by `execution.ts`. */
const MEMORY_BUDGET_BYTES = 1_500_000_000;

interface ErrorCopy {
  title: string;
  fallbackDetail?: string;
}

/** One entry per RenderErrorCode so every code has user-facing copy. */
const ERROR_COPY: Record<RenderErrorCode, ErrorCopy> = {
  UNSUPPORTED_CODEC: {
    title: "Unsupported codec",
    fallbackDetail: "Try an H.264/AAC MP4 or a VP9/Opus WebM source.",
  },
  CORRUPT_INPUT: {
    title: "Unreadable media file",
    fallbackDetail: "Re-add the clip — the file may be damaged or missing.",
  },
  MEMORY_LIMIT: {
    title: "Not enough browser memory",
    fallbackDetail: "Export a shorter segment, or lower the resolution and frame rate.",
  },
  FFMPEG_FAILED: {
    title: "The export could not be completed",
    fallbackDetail: "Try again, or simplify the export settings.",
  },
  CANCELLED: { title: "Export cancelled" },
  TIMEOUT: {
    title: "The export timed out",
    fallbackDetail: "Try a shorter timeline or simpler export settings.",
  },
  MISSING_CORE: {
    title: "The FFmpeg engine is unavailable",
    fallbackDetail: "Reload the page so the local WASM core can load again.",
  },
  INVALID_PROJECT: {
    title: "This project can't be exported",
    fallbackDetail: "Check the timeline for an invalid clip or element and try again.",
  },
  QUOTA_EXCEEDED: {
    title: "Browser storage is full",
    fallbackDetail: "Free up space or allow site storage, then try again.",
  },
};

/**
 * Ordered failure patterns. Memory is first because an OOM often comes with
 * secondary decoder/encoder messages that would otherwise win classification.
 */
const FAILURE_PATTERNS: ReadonlyArray<{
  code: RenderErrorCode;
  message: string;
  pattern: RegExp;
}> = [
  {
    code: "MEMORY_LIMIT",
    message:
      "The browser ran out of memory while rendering. Export a shorter segment, or lower the resolution/frame rate.",
    pattern:
      /cannot allocate memory|could not allocate|out of memory|\boom\b|aborted|allocation failed|memory access out of bounds|heap limit/i,
  },
  {
    code: "UNSUPPORTED_CODEC",
    message:
      "FFmpeg can't encode or decode one of these codecs in the browser. Try H.264/AAC (MP4) or VP9/Opus (WebM).",
    pattern:
      /unknown (?:encoder|decoder|codec)|(?:encoder|decoder|codec) [^\n]{0,40}not found|unsupported (?:codec|encoder|decoder|pixel format)|codec (?:not supported|is not supported)|no such (?:encoder|decoder|codec)/i,
  },
  {
    code: "QUOTA_EXCEEDED",
    message:
      "Browser storage is full or write access was denied. Free space (or allow site storage) and try again.",
    pattern:
      /quota|permission denied|access denied|operation not permitted|read-only file ?system|no space left|disk full|storage full/i,
  },
  {
    code: "CORRUPT_INPUT",
    message:
      "FFmpeg could not read an input file. It may be damaged or missing — re-add that clip and try again.",
    pattern:
      /invalid data found|invalid or corrupt|corrupt(?:ed)? (?:input|file|data)|moov atom not found|no such file or directory|could not find codec parameters|failed to open input|cannot open input|unable to open/i,
  },
];

/** Shape of a RenderError, including deserialized/serialized copies. */
interface RenderErrorLike {
  code: RenderErrorCode;
  message: string;
  details?: string;
}

function isRenderErrorCode(value: string): value is RenderErrorCode {
  return Object.prototype.hasOwnProperty.call(ERROR_COPY, value);
}

function isRenderErrorLike(value: unknown): value is RenderErrorLike {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { code?: unknown; message?: unknown; details?: unknown };
  return (
    typeof candidate.code === "string" &&
    isRenderErrorCode(candidate.code) &&
    typeof candidate.message === "string" &&
    (candidate.details === undefined || typeof candidate.details === "string")
  );
}

/**
 * Strip ANSI noise, replace absolute local paths with `<path>`, collapse
 * whitespace and keep only the informative tail of FFmpeg output.
 */
function sanitizeDetails(raw: string): string {
  let clean = raw
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/file:\/\/[^\s"'<>]+/gi, "<path>")
    .replace(/[A-Za-z]:[/\\][^\s"'<>]+/g, "<path>")
    .replace(/(^|[\s"'(=,])\/[^\s"'<>),]+/g, "$1<path>")
    .replace(/\s+/g, " ")
    .trim();

  if (clean.length > MAX_DETAILS_LENGTH) {
    clean = `…${clean.slice(clean.length - (MAX_DETAILS_LENGTH - 1))}`;
  }
  return clean;
}

function safeDetail(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const clean = sanitizeDetails(value);
  return clean || undefined;
}

function joinDetails(...parts: Array<string | undefined>): string | undefined {
  const cleaned = parts.map(safeDetail).filter((part): part is string => Boolean(part));
  if (cleaned.length === 0) return undefined;
  const joined = cleaned.join("\n");
  return joined.length > MAX_DETAILS_LENGTH
    ? `${joined.slice(0, MAX_DETAILS_LENGTH - 1)}…`
    : joined;
}

function messageFromUnknown(error: unknown): string | undefined {
  if (typeof error === "string") return error.trim() || undefined;
  if (error instanceof Error) return error.message || undefined;
  if (typeof error === "object" && error !== null && "message" in error) {
    const value = (error as { message?: unknown }).message;
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  }
  return undefined;
}

function nameFromUnknown(error: unknown): string {
  if (typeof error === "object" && error !== null && "name" in error) {
    const value = (error as { name?: unknown }).name;
    return typeof value === "string" ? value : "";
  }
  return "";
}

function sameText(a: string | undefined, b: string): boolean {
  return Boolean(a) && (a as string).trim().toLowerCase() === b.trim().toLowerCase();
}

function classifyMessage(haystack: string): RenderErrorCode | undefined {
  return FAILURE_PATTERNS.find((entry) => entry.pattern.test(haystack))?.code;
}

function inferCode(error: unknown): RenderErrorCode {
  if (isAbortError(error)) return "CANCELLED";

  const haystack = `${nameFromUnknown(error)} ${messageFromUnknown(error) ?? ""}`;
  if (/timed? ?out|timeout|deadline exceeded/i.test(haystack)) return "TIMEOUT";
  if (
    /missing (?:core|wasm|worker)|failed to (?:load|fetch)[^\n]{0,40}(?:core|wasm)|coreURL|wasmURL/i.test(
      haystack,
    )
  ) {
    return "MISSING_CORE";
  }
  if (/invalid (?:project|timeline|plan)|empty (?:project|timeline)|no clips/i.test(haystack)) {
    return "INVALID_PROJECT";
  }
  return classifyMessage(haystack) ?? "FFMPEG_FAILED";
}

/** Turn raw FFmpeg stderr and an exit code into a classified RenderError. */
export function errorFromFFmpeg(stderr: string, exitCode: number): RenderError {
  const source = typeof stderr === "string" ? stderr : "";
  const match = FAILURE_PATTERNS.find((entry) => entry.pattern.test(source));
  const details = safeDetail(source);

  if (match) {
    return new RenderError(match.code, match.message, details);
  }
  if (exitCode !== 0) {
    return new RenderError(
      "FFMPEG_FAILED",
      `FFmpeg failed while rendering (exit code ${exitCode}).`,
      details,
    );
  }
  return new RenderError(
    "FFMPEG_FAILED",
    "FFmpeg reported an error but exited normally.",
    details,
  );
}

/** Friendly title/detail/code for UI surfaces, from any thrown value. */
export function formatRenderError(error: unknown): {
  title: string;
  detail?: string;
  code: RenderErrorCode;
} {
  if (isRenderErrorLike(error)) {
    const code = error.code;
    const copy = ERROR_COPY[code];
    const primary = sameText(error.message, copy.title) ? undefined : error.message;
    const detail = joinDetails(primary, error.details) ?? safeDetail(copy.fallbackDetail);
    return detail ? { title: copy.title, detail, code } : { title: copy.title, code };
  }

  const code = inferCode(error);
  const copy = ERROR_COPY[code];
  const message = messageFromUnknown(error);
  const detail =
    joinDetails(sameText(message, copy.title) ? undefined : message) ??
    safeDetail(copy.fallbackDetail);
  return detail ? { title: copy.title, detail, code } : { title: copy.title, code };
}

/** True for AbortError/DOMException name AbortError and CANCELLED renders. */
export function isAbortError(error: unknown): boolean {
  if (error instanceof RenderError) return error.code === "CANCELLED";
  if (isRenderErrorLike(error)) return error.code === "CANCELLED";
  return nameFromUnknown(error) === "AbortError";
}

function finitePositive(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function formatSize(bytes: number): string {
  if (bytes >= 1_000_000_000) {
    return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
  }
  if (bytes >= 1_000_000) {
    return `${Math.round(bytes / 1_000_000)} MB`;
  }
  return `${Math.round(bytes / 1_000)} KB`;
}

/**
 * Fail early when a project is likely to exhaust browser WASM memory.
 *
 * Estimate per input as `duration × fps × width × height × 4`, times ~6 for
 * decode/filter/encode buffers. Output settings are used as a floor so a small
 * source scaled up to a large export is still accounted for. Reported sizes
 * are capped at the 1.5 GB client budget even when the raw estimate is larger.
 */
export function guardMemory(probes: MediaProbe[], settings: ExportSettings): void {
  let estimate = 0;
  let heaviest = { label: "", bytes: 0 };

  for (const probe of probes) {
    const width = Math.max(finitePositive(probe.width), finitePositive(settings.width));
    const height = Math.max(finitePositive(probe.height), finitePositive(settings.height));
    // Audio-only or malformed probes have no video buffers to account for.
    if (width === 0 || height === 0) continue;

    const fps = Math.max(finitePositive(probe.fps), finitePositive(settings.fps));
    const duration = finitePositive(probe.duration);
    if (fps === 0 || duration === 0) continue;

    const bytes = duration * fps * width * height * BYTES_PER_PIXEL * DECODE_BUFFER_FACTOR;
    if (!Number.isFinite(bytes)) continue;

    estimate += bytes;
    if (bytes > heaviest.bytes) {
      heaviest = { label: probe.fileName || probe.clipId, bytes };
    }
  }

  if (estimate <= MEMORY_BUDGET_BYTES) return;

  const reported = formatSize(Math.min(estimate, MEMORY_BUDGET_BYTES));
  const source = heaviest.label
    ? ` Largest contributor: ${safeDetail(heaviest.label) ?? "an input clip"}.`
    : "";

  throw new RenderError(
    "MEMORY_LIMIT",
    `This export needs more than ${reported} of browser memory and is likely to fail. ` +
      "Split the project into shorter segments, or lower the export resolution and frame rate.",
    `Estimated ${reported}+ across ${probes.length} media item(s) ` +
      `(~${DECODE_BUFFER_FACTOR}× decode buffers).${source}`,
  );
}
