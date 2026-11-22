/**
 * Cue render orchestration (browser-only, local-first).
 *
 * Pipeline overview
 * -----------------
 *   settings -> file entries -> probe (0-15%) -> execution policy + memory guard
 *   -> workspace + MEMFS inputs -> filter graph (15-25%)
 *   -> FFmpeg run (25-95%) -> output blob (finalize/done, 100%).
 *
 * The FFmpeg client is supplied by the caller and is never terminated here:
 * this module only owns (and always disposes) the per-job MEMFS workspace.
 */

import {
  DEFAULT_EXPORT_SETTINGS,
  RenderError,
  type ExportSettings,
  type FFmpegClient,
  type FilterGraphPlan,
  type JobWorkspace,
  type MediaProbe,
  type RenderProgress,
  type RenderRequest,
  type RenderResult,
} from "@/lib/ffmpeg/types";

import { errorFromFFmpeg, formatRenderError, guardMemory } from "./errors";
import { selectExecutionMode } from "./execution";
import { compileFilterGraph } from "./filterGraph";
import { probeFiles } from "./probe";
import { createWorkspace } from "./workspace";

/** A single (clip id, source file) pair passed to the probing layer. */
interface FileEntry {
  clipId: string;
  file: File;
}

// ---------------------------------------------------------------------------
// Small local helpers
// ---------------------------------------------------------------------------

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function validateSettings(settings: ExportSettings): void {
  const check = (
    field: "width" | "height" | "fps" | "crf",
    value: number,
    min: number,
    max: number,
    integer: boolean,
  ): void => {
    const valid =
      Number.isFinite(value) &&
      value >= min &&
      value <= max &&
      (!integer || Number.isInteger(value));
    if (!valid) {
      throw new RenderError(
        "INVALID_PROJECT",
        `Invalid export ${field}.`,
        `${field} must be ${integer ? "an integer " : ""}between ${min} and ${max}; received ${String(value)}.`,
      );
    }
  };

  check("width", settings.width, 64, 7680, true);
  check("height", settings.height, 64, 7680, true);
  check("fps", settings.fps, 1, 120, false);
  check("crf", settings.crf, 0, 51, false);
}

/** Accept either the Map or plain-object form allowed by RenderRequest. */
function resolveEntries(files: RenderRequest["files"]): FileEntry[] {
  if (files instanceof Map) {
    return Array.from(files.entries()).map(([clipId, file]) => ({ clipId, file }));
  }
  return Object.keys(files).map((clipId) => ({ clipId, file: files[clipId] }));
}

/** Stable MEMFS extensions derived from the probed media kind. */
function extensionForKind(kind: MediaProbe["kind"] | undefined): string {
  switch (kind) {
    case "video":
      return "mp4";
    case "audio":
      return "mp3";
    case "image":
      return "png";
    default:
      return "bin";
  }
}

function mimeForContainer(container: ExportSettings["container"]): string {
  return container === "webm" ? "video/webm" : "video/mp4";
}

/** Deterministic, filesystem-safe name; no timestamps in the core pipeline. */
function outputFilename(
  projectName: string | undefined,
  container: ExportSettings["container"],
): string {
  const base = (projectName ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 80);
  return `${base || "cue-export"}.${container}`;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new RenderError("CANCELLED", "Render cancelled.");
  }
}

/** Preserve typed render errors (especially CANCELLED); map everything else. */
function normalizeRenderError(error: unknown, signal?: AbortSignal): RenderError {
  if (error instanceof RenderError) {
    return error;
  }
  if (signal?.aborted) {
    return new RenderError("CANCELLED", "Render cancelled.");
  }
  try {
    const formatted = formatRenderError(error);
    return new RenderError(formatted.code, formatted.title, formatted.detail);
  } catch {
    const detail = error instanceof Error ? error.message : String(error);
    return new RenderError("FFMPEG_FAILED", "Rendering failed.", detail);
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Render a timeline entirely in the browser and return an in-memory result.
 * Progress phases are emitted monotonically: probe 0-15, prepare 15-25,
 * encode 25-95, finalize/done 100.
 */
export async function renderProject(request: RenderRequest): Promise<RenderResult> {
  const settings: ExportSettings = {
    ...DEFAULT_EXPORT_SETTINGS,
    ...(request.settings ?? {}),
  };
  validateSettings(settings);

  // The client is app-owned; renderProject never calls terminate() on it.
  const client: FFmpegClient | undefined = request.client;
  if (!client) {
    throw new RenderError(
      "MISSING_CORE",
      "An FFmpeg client is required to render this project.",
    );
  }

  const signal = request.signal;
  const emit = (progress: RenderProgress): void => {
    request.onProgress?.(progress);
  };

  let workspace: JobWorkspace | null = null;
  let unsubscribe: (() => void) | null = null;

  try {
    throwIfAborted(signal);

    // Phase 1: probe -------------------------------------------------------
    const entries = resolveEntries(request.files);
    emit({
      phase: "probe",
      status: "running",
      percent: 0,
      message: `Probing ${entries.length} media file(s)`,
    });
    const probes = await probeFiles(request.files);
    throwIfAborted(signal);
    emit({ phase: "probe", status: "running", percent: 15, message: "Media ready" });

    const totalBytes = entries.reduce((sum, entry) => sum + (entry.file.size || 0), 0);
    const longest = Object.values(probes).reduce(
      (max, probe) => Math.max(max, probe.duration),
      0,
    );
    const policy = selectExecutionMode({
      bytes: totalBytes,
      duration: longest,
      probeCount: entries.length,
    });
    guardMemory(Object.values(probes), settings);
    throwIfAborted(signal);

    // Phase 2: prepare -----------------------------------------------------
    emit({ phase: "prepare", status: "running", percent: 15, message: "Preparing files" });
    const activeWorkspace = createWorkspace();
    workspace = activeWorkspace;

    // Remember the exact MEMFS path used for each clip so the compiler's
    // inputPathFor always points at bytes we actually wrote.
    const writtenPaths = new Map<string, string>();
    for (const entry of entries) {
      throwIfAborted(signal);
      const probe = probes[entry.clipId];
      const path = activeWorkspace.input(
        entry.clipId,
        extensionForKind(probe ? probe.kind : undefined),
      );
      const source = new Uint8Array(await entry.file.arrayBuffer());
      await client.writeFile(path, source);
      writtenPaths.set(entry.clipId, path);
    }

    if (!client.isLoaded()) {
      await client.load({ multithread: policy.multithread });
    }

    const outputPath = activeWorkspace.output(settings.container);
    const inputPathFor = (clipId: string, _extension: string): string =>
      writtenPaths.get(clipId) ??
      activeWorkspace.input(clipId, extensionForKind(probes[clipId]?.kind));

    let fontPath: string | undefined;
    if (request.font) {
      fontPath = activeWorkspace.intermediate("font.ttf");
      const bytes = request.font instanceof Uint8Array
        ? request.font
        : new Uint8Array(await request.font.arrayBuffer());
      await client.writeFile(fontPath, bytes);
    }

    const plan: FilterGraphPlan = compileFilterGraph({
      ...request.timeline,
      settings,
      probes,
      inputPathFor,
      outputPath,
      fontPath,
    });
    throwIfAborted(signal);
    emit({ phase: "prepare", status: "running", percent: 25, message: "Graph ready" });

    // Phase 3: encode ------------------------------------------------------
    let lastEncodePercent = 25;
    unsubscribe = client.onProgress((progress) => {
      const mapped = 25 + (clamp(progress.percent, 0, 100) / 100) * 70;
      const percent = Math.min(95, Math.max(lastEncodePercent, mapped));
      lastEncodePercent = percent;
      emit({
        ...progress,
        phase: "encode",
        percent,
        // The pipeline is still encoding until run() resolves.
        status: progress.status === "done" ? "running" : progress.status,
      });
    });
    emit({ phase: "encode", status: "running", percent: 25, message: "Encoding" });

    const exitCode = await client.run(plan.args, signal);
    if (exitCode !== 0) {
      throw errorFromFFmpeg(client.getLogTail?.() ?? "", exitCode);
    }
    throwIfAborted(signal);
    emit({ phase: "encode", status: "running", percent: 95, message: "Encode complete" });

    // Phase 4: finalize ----------------------------------------------------
    const output = await client.readFile(outputPath);
    const bytes = new Uint8Array(output.byteLength);
    bytes.set(output);
    const blob = new Blob([bytes], { type: mimeForContainer(settings.container) });

    emit({ phase: "finalize", status: "running", percent: 100, message: "Render ready" });
    emit({ phase: "done", status: "done", percent: 100, message: "Render complete" });
    throwIfAborted(signal);

    return {
      blob,
      filename: outputFilename(request.timeline.projectName, settings.container),
      plan,
      probes,
    };
  } catch (error) {
    throw normalizeRenderError(error, signal);
  } finally {
    unsubscribe?.();
    if (workspace) {
      try {
        await workspace.dispose(client);
      } catch {
        // Cleanup is best effort and must not mask the render outcome.
      }
    }
  }
}

/** Trigger a browser download for a completed render; nothing else is touched. */
export function downloadRender(result: RenderResult): void {
  const url = URL.createObjectURL(result.blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = result.filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
