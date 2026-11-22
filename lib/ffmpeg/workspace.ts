/**
 * Per-render MEMFS workspace.
 *
 * Every path handed to FFmpeg by a render job lives under a single, isolated
 * directory (`/job_<id>`). All user-provided components are flattened to
 * [A-Za-z0-9._-] so clip ids, names and extensions can never introduce `..`
 * segments or escape the workspace root.
 *
 * This module is dependency-free and safe to import from any component.
 */

import type { FFmpegClient, JobWorkspace } from "@/lib/ffmpeg/types";

/** Longest allowed sanitised component; keeps MEMFS paths predictable. */
const MAX_COMPONENT_LENGTH = 80;

/**
 * Flatten an arbitrary string into one safe path component.
 * Slashes and traversal dots become separators-free text, never path syntax.
 */
function sanitizeComponent(raw: string, fallback: string): string {
  const cleaned = String(raw || "")
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/^\.+/, "") // no leading dots: cannot form "." / ".." / hidden names
    .replace(/\.{2,}/g, "_") // collapse any remaining dot runs
    .slice(0, MAX_COMPONENT_LENGTH)
    .replace(/_+$/, "");
  return cleaned || fallback;
}

/** Short, opaque suffix used only when the caller does not supply a job id. */
function randomSuffix(): string {
  const bytes = new Uint8Array(4);
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.getRandomValues === "function") {
    webCrypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

function sanitizeExtension(extension: string): string {
  return sanitizeComponent(extension, "bin").replace(/^\.+/, "") || "bin";
}

function isInside(root: string, path: string): boolean {
  return path.startsWith(`${root}/`) && path.length > root.length + 1;
}

/**
 * Create an isolated workspace descriptor. Creating the descriptor does not
 * touch MEMFS: call `await client.createDir(workspace.root)` before writing,
 * or use the client from `createFFmpegClient()`, which creates parents for you.
 */
export function createWorkspace(jobId?: string): JobWorkspace {
  const id = jobId && jobId.trim()
    ? sanitizeComponent(jobId, "job")
    : randomSuffix();
  const root = `/job_${id}`;

  /** Files this workspace has handed out (insertion order preserved). */
  const files = new Set<string>();
  let disposed = false;

  function register(path: string): string {
    if (!disposed) files.add(path);
    return path;
  }

  const input = (clipId: string, extension: string): string =>
    register(`${root}/in_${sanitizeComponent(clipId, "clip")}.${sanitizeExtension(extension)}`);

  const intermediate = (name: string): string =>
    register(`${root}/tmp_${sanitizeComponent(name, "step")}`);

  const output = (extension: string): string =>
    register(`${root}/output.${sanitizeExtension(extension)}`);

  /** Every file path created so far. The root itself is exposed as `.root`. */
  const paths = (): string[] => Array.from(files);

  /**
   * Delete all known files, then the directory itself. Idempotent and noisy-
   * failure-free: MEMFS paths may already be gone (or never have been created),
   * and not every FFmpeg core build can unlink directories.
   */
  async function dispose(client: FFmpegClient): Promise<void> {
    if (disposed) return;
    disposed = true;

    const candidates = new Set<string>(files);

    // Also remove files FFmpeg created that the compiler did not ask for
    // (concat lists, stats files, etc.). Ignore failures: no dir == no work.
    try {
      const entries = await client.listFiles(root);
      for (const entry of entries) {
        const path = entry.startsWith("/") ? entry : `${root}/${entry}`;
        if (isInside(root, path)) candidates.add(path);
      }
    } catch {
      // Directory missing or client not loaded; tracked files are enough.
    }

    // Deepest first so nested paths never block removal of their parents.
    const ordered = Array.from(candidates).sort((a, b) => b.length - a.length);
    for (const path of ordered) {
      try {
        await client.deleteFile(path);
      } catch {
        // Swallow ENOENT and everything else: cleanup is best-effort.
      }
    }
    files.clear();

    // The contract has no rmdir(); our own client exposes deleteDir() which
    // maps to FFmpeg.deleteDir() when the installed core provides it.
    const withDirs = client as FFmpegClient & {
      deleteDir?: (path: string) => Promise<void>;
    };
    try {
      if (typeof withDirs.deleteDir === "function") {
        await withDirs.deleteDir(root);
      } else {
        await client.deleteFile(root);
      }
    } catch {
      // Directory removal is optional; the worker teardown frees MEMFS anyway.
    }
  }

  return { jobId: id, root, input, intermediate, output, paths, dispose };
}
