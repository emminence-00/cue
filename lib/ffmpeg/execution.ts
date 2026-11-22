/**
 * Execution policy for Cue's FFmpeg layer.
 *
 * Execution Mode Split: FFmpeg always runs in the browser (`client-wasm`).
 * We deliberately never select `server-worker`, because Cue's local-first
 * privacy promise means media must not be uploaded just to render it. A future
 * opt-in server worker would only be preferable past the documented client
 * thresholds below (1.5 GB of input or 10 minutes of timeline) — until such a
 * route exists with explicit consent, this module keeps every render local.
 *
 * No editor/React imports live here; this is pure policy that can be read from
 * a worker, a test, or a client component.
 */

import type { RenderPolicy } from "@/lib/ffmpeg/types";

/** Input size beyond which a server worker would be worth considering. */
const CLIENT_MAX_BYTES = 1_500_000_000;

/** Timeline length beyond which a server worker would be worth considering. */
const CLIENT_MAX_DURATION_SECONDS = 600;

/**
 * Conservative static default for SSR-safe reads. `multithread` is `false`
 * here on purpose: evaluating a browser-only global at module scope could
 * differ between server and client and cause a hydration mismatch. Call
 * {@link selectExecutionMode} or {@link isMultithreadAvailable} at render time
 * for the live cross-origin-isolation result.
 */
export const DEFAULT_RENDER_POLICY: RenderPolicy = {
  mode: "client-wasm",
  reason:
    "Cue renders locally in your browser; your media never leaves this device. " +
    "A server worker would only be preferable above 1.5 GB of input or " +
    "10 minutes of timeline, and is intentionally unavailable in this local-first build.",
  maxClientBytes: CLIENT_MAX_BYTES,
  maxClientDurationSeconds: CLIENT_MAX_DURATION_SECONDS,
  multithread: false,
};

/** True only when the multi-threaded WASM core can run (COOP/COEP isolation). */
export function isMultithreadAvailable(): boolean {
  // `typeof` keeps this safe during SSR where the global does not exist.
  return typeof crossOriginIsolated !== "undefined" && crossOriginIsolated;
}

interface ExecutionModeInput {
  bytes: number;
  duration: number;
  probeCount?: number;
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

function formatDuration(seconds: number): string {
  if (seconds < 60) {
    return `${Math.round(seconds)} s`;
  }
  const minutes = (seconds / 60).toFixed(1).replace(/\.0$/, "");
  return `${minutes} min`;
}

/**
 * Choose the policy for a render job. Over-budget projects still render in the
 * browser — there is no server fallback — but the reason warns clearly about
 * WASM memory/time limits and recommends splitting the project.
 */
export function selectExecutionMode(input: ExecutionModeInput): RenderPolicy {
  const bytes = finitePositive(input.bytes);
  const duration = finitePositive(input.duration);
  const probeCount =
    input.probeCount === undefined
      ? 0
      : Math.max(0, Math.floor(finitePositive(input.probeCount)));
  const multithread = isMultithreadAvailable();

  const scope =
    probeCount > 0
      ? ` across ${probeCount} media item${probeCount === 1 ? "" : "s"}`
      : "";

  const overBytes = bytes > CLIENT_MAX_BYTES;
  const overDuration = duration > CLIENT_MAX_DURATION_SECONDS;

  let reason: string;
  if (overBytes || overDuration) {
    const warnings: string[] = [];
    if (overBytes) {
      warnings.push(
        `input size (${formatSize(bytes)}) exceeds the ${formatSize(CLIENT_MAX_BYTES)} client budget`,
      );
    }
    if (overDuration) {
      warnings.push(
        `timeline length (${formatDuration(duration)}) exceeds the ` +
          `${formatDuration(CLIENT_MAX_DURATION_SECONDS)} client budget`,
      );
    }

    reason =
      `Warning: this project's ${warnings.join(" and ")}${scope}. ` +
      "Browser WASM has a ~2 GB address-space limit and may hit memory or " +
      "time limits, so split the project into shorter segments or lower the " +
      "resolution/frame rate before exporting. Cue still renders locally in " +
      "the browser; no server worker exists in this local-first build.";
  } else {
    reason =
      `Rendering ${formatSize(bytes)}${scope} locally keeps your media on this device. ` +
      "Within the client budget (1.5 GB / 10 min); " +
      (multithread
        ? "multi-threading is enabled by cross-origin isolation."
        : "running single-threaded WASM; cross-origin isolation would enable multi-threading.");
  }

  return {
    // Intentionally constant: see the file-level Execution Mode Split note.
    mode: "client-wasm",
    reason,
    maxClientBytes: CLIENT_MAX_BYTES,
    maxClientDurationSeconds: CLIENT_MAX_DURATION_SECONDS,
    multithread,
  };
}
