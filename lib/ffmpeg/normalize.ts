/**
 * Filter and memory helpers shared by the FFmpeg graph compiler and the
 * render guardrails. These are pure functions: no browser APIs, no I/O, and
 * no imports from editor/quick modules.
 *
 * Filters are returned as plain strings ("fps=30") rather than a assembled
 * filter_complex graph so the caller can attach them to the correct stream.
 */

import type { ExportSettings, MediaProbe } from "@/lib/ffmpeg/types";

/** Export default used when a probe could not decode the audio stream. */
const TARGET_SAMPLE_RATE = 48000;
const TARGET_CHANNELS = 2;
const BYTES_PER_PIXEL = 4;
/** Rough multiplier for decode/render/encode ping-pong buffers. */
const DECODE_BUFFER_COUNT = 6;
const FPS_EPSILON = 0.01;

function finitePositive(value: number): number | null {
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Clamp nonsensical settings without changing valid fractional rates. */
function safeFps(value: number): number | null {
  const positive = finitePositive(value);
  if (positive === null) return null;
  return Math.min(240, Math.max(1, positive));
}

function formatNumber(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(Math.round(value * 1000) / 1000);
}

function isOdd(value: number): boolean {
  return Number.isFinite(value) && value > 0 && value % 2 === 1;
}

function closeTo(left: number, right: number): boolean {
  return Math.abs(left - right) <= FPS_EPSILON;
}

/**
 * Browser probes always leave pixelFormat null, so video streams are converted
 * to yuv420p defensively. A real ffprobe result naming yuv420p needs no work.
 */
function needsPixelFormatConversion(probe: MediaProbe): boolean {
  if (probe.kind !== "video") return false;
  if (probe.pixelFormat === null) return true;
  return probe.pixelFormat.toLowerCase() !== "yuv420p";
}

/**
 * Filters required to make a source safe for timeline placement: constant
 * frame rate, even dimensions, yuv420p, 48 kHz stereo audio. The order is
 * fixed so repeated calls with the same inputs produce identical output.
 * Returns an empty array when every relevant property is already compatible.
 */
export function normalizationArgs(probe: MediaProbe, settings: ExportSettings): string[] {
  const args: string[] = [];
  const frameMedia = probe.kind === "video" || probe.kind === "image";
  const targetFps = safeFps(settings.fps);

  // Variable frame rate (or an unknown rate) must be resampled to the
  // timeline's CFR before any speed/fade filters are applied.
  if (probe.kind === "video") {
    const sourceFps = finitePositive(probe.fps);
    if (probe.vfr || sourceFps === null || targetFps === null || !closeTo(sourceFps, targetFps)) {
      if (targetFps !== null) args.push(`fps=${formatNumber(targetFps)}`);
    }
  }

  // Defensive only: probeFile cannot currently read EXIF/rotation metadata and
  // always reports 0, but a future probe may supply a real value.
  if (frameMedia && probe.rotation !== 0) {
    const turns = ((probe.rotation % 360) + 360) % 360;
    if (turns === 90) args.push("transpose=clock");
    else if (turns === 180) args.push("transpose=clock", "transpose=clock");
    else if (turns === 270) args.push("transpose=cclock");
  }

  // yuv420p chroma subsampling needs even width and height.
  if (frameMedia && (isOdd(probe.width) || isOdd(probe.height))) {
    args.push("scale=trunc(iw/2)*2:trunc(ih/2)*2");
  }

  if (needsPixelFormatConversion(probe)) args.push("format=yuv420p");

  // Audio-only files always have audio; video files only when a codec was
  // guessed (or supplied by a fuller probe). Unknown rates/layouts are
  // normalized to the export defaults.
  const hasAudio = probe.kind === "audio" || probe.audioCodec !== null;
  if (hasAudio) {
    if (probe.sampleRate === null || probe.sampleRate !== TARGET_SAMPLE_RATE) {
      args.push(`aresample=${TARGET_SAMPLE_RATE}`);
    }
    if (probe.channels === null || probe.channels !== TARGET_CHANNELS) {
      args.push("aformat=channel_layouts=stereo");
    }
  }

  return args;
}

/**
 * Deliberately conservative peak-RAM estimate: frames × pixels × 4 bytes ×
 * ~6 decode buffers, summed over all probes and clamped to MAX_SAFE_INTEGER.
 * Still images are charged for a single frame.
 */
export function estimateMemoryBytes(probes: MediaProbe[], settings: ExportSettings): number {
  const fallbackFps = safeFps(settings.fps) ?? 30;
  const fallbackWidth = finitePositive(settings.width) ?? 1280;
  const fallbackHeight = finitePositive(settings.height) ?? 720;

  let total = 0;
  for (const probe of probes) {
    const duration =
      probe.kind === "image"
        ? finitePositive(probe.duration) ?? 1 / fallbackFps
        : finitePositive(probe.duration) ?? 0;
    if (duration <= 0) continue;

    const fps = finitePositive(probe.fps) ?? fallbackFps;
    const width = finitePositive(probe.width) ?? fallbackWidth;
    const height = finitePositive(probe.height) ?? fallbackHeight;
    const bytes = duration * fps * width * height * BYTES_PER_PIXEL * DECODE_BUFFER_COUNT;
    if (!Number.isFinite(bytes) || bytes <= 0) continue;

    total = Math.min(Number.MAX_SAFE_INTEGER, total + bytes);
  }

  return Math.floor(total);
}
