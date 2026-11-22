/**
 * Browser-only FFmpeg.wasm adapter for Cue.
 *
 * The @ffmpeg packages are imported dynamically on purpose: importing this
 * module from a client component (or even from a server component) must never
 * evaluate WASM/worker code during SSR. Nothing happens until `load()` (or a
 * filesystem method) is actually called in the browser.
 *
 * Version assumptions: the structural `FFmpegLike` interface below matches
 * @ffmpeg/ffmpeg 0.12.x. Optional members (`listFiles`, `deleteDir`) are
 * probed at runtime because they differ between 0.12.x patch releases.
 */

import {
  RenderError,
  type FFmpegClient,
  type RenderProgress,
} from "@/lib/ffmpeg/types";

/** Core defaults; override with NEXT_PUBLIC_FFMPEG_CORE_BASE / ..._MT_BASE. */
const DEFAULT_CORE_BASE = "/ffmpeg";
const DEFAULT_MT_CORE_BASE = "/ffmpeg-mt";

/** Keep stderr diagnostics bounded - logs are for error details, not the UI. */
const LOG_TAIL_LIMIT = 24;

type LoadOptions = Parameters<FFmpegClient["load"]>[0];

type LogEvent = { type: string; message: string };
type ProgressEvent = { progress: number; time: number };

/**
 * Minimal structural view of FFmpeg (0.12.x) so this file compiles against
 * patch releases that add/remove helper methods. The dynamic import is cast to
 * this shape once, at construction time.
 */
interface FFmpegLike {
  loaded: boolean;
  on(event: "log", callback: (event: LogEvent) => void): void;
  on(event: "progress", callback: (event: ProgressEvent) => void): void;
  off(event: "log", callback: (event: LogEvent) => void): void;
  off(event: "progress", callback: (event: ProgressEvent) => void): void;
  load(config: {
    coreURL?: string;
    wasmURL?: string;
    workerURL?: string;
    classWorkerURL?: string;
  }): Promise<unknown>;
  exec(args: string[]): Promise<number>;
  writeFile(path: string, data: Uint8Array | string): Promise<unknown>;
  readFile(path: string, encoding?: string): Promise<Uint8Array | string>;
  deleteFile(path: string): Promise<unknown>;
  createDir(path: string): Promise<unknown>;
  terminate(): void | Promise<void>;
  /** Present in newer 0.12.x builds; older builds only have deleteFile. */
  listFiles?(path?: string): Promise<string[]>;
  listDir?(path: string): Promise<{ name: string; isDir: boolean }[]>;
  deleteDir?(path: string): Promise<unknown>;
}

/** Resolved core locations for one load() call. */
interface ResolvedConfig {
  multithread: boolean;
  coreURL: string;
  wasmURL: string;
  workerURL?: string;
  classWorkerURL: string;
}

interface PreparedURLs {
  coreURL: string;
  wasmURL: string;
  workerURL?: string;
  classWorkerURL: string;
}

type ToBlobURL = (url: string, mimeType: string) => Promise<string>;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function joinBase(base: string, file: string): string {
  return `${base.replace(/\/+$/, "")}/${file}`;
}

function isObjectURL(url: string): boolean {
  return /^(blob|data):/i.test(url);
}

function cancelled(): RenderError {
  return new RenderError("CANCELLED", "Render was cancelled.", "The FFmpeg process was terminated by an AbortSignal.");
}

function ffmpegFailure(operation: string, error: unknown, tail: string[]): RenderError {
  const message = messageOf(error);
  const details = tail.length > 0
    ? `FFmpeg log (last ${tail.length} lines):\n${tail.join("\n")}\n\n${message}`
    : message;
  return new RenderError("FFMPEG_FAILED", `${operation}: ${message}`, details);
}

function missingCore(url: string, reason: string): RenderError {
  return new RenderError(
    "MISSING_CORE",
    "FFmpeg core files could not be loaded.",
    `${url} -> ${reason}. Copy ffmpeg-core.js, ffmpeg-core.wasm and (for multithreading) ffmpeg-core.worker.js into public/ffmpeg (single-thread) or public/ffmpeg-mt (multithread), or point NEXT_PUBLIC_FFMPEG_CORE_BASE / NEXT_PUBLIC_FFMPEG_CORE_MT_BASE at a directory that serves them.`,
  );
}

/** A core that exists but fails to import usually reports one of these. */
function looksLikeMissingCore(error: unknown): boolean {
  return /(^|\s)(404|403)(\s|$)|not found|failed to import ffmpeg-core|failed to fetch|ffmpeg-core\.(js|wasm|worker\.js)/i.test(
    messageOf(error),
  );
}

function sameConfig(a: ResolvedConfig, b: ResolvedConfig): boolean {
  return a.multithread === b.multithread
    && a.coreURL === b.coreURL
    && a.wasmURL === b.wasmURL
    && a.workerURL === b.workerURL
    && a.classWorkerURL === b.classWorkerURL;
}

/** Static property access is required so Next.js can inline public env vars. */
function resolveConfig(options?: LoadOptions): ResolvedConfig {
  const multithread = options?.multithread === true;
  const base = multithread
    ? process.env.NEXT_PUBLIC_FFMPEG_CORE_MT_BASE || DEFAULT_MT_CORE_BASE
    : process.env.NEXT_PUBLIC_FFMPEG_CORE_BASE || DEFAULT_CORE_BASE;

  return {
    multithread,
    coreURL: options?.coreURL || joinBase(base, "ffmpeg-core.js"),
    wasmURL: options?.wasmURL || joinBase(base, "ffmpeg-core.wasm"),
    workerURL: multithread
      ? options?.workerURL || joinBase(base, "ffmpeg-core.worker.js")
      : undefined,
    // Webpack rewrites dynamic imports inside its bundled worker, so it cannot
    // import the blob URL of ffmpeg-core.js. Serving @ffmpeg/ffmpeg's worker as
    // a plain same-origin module keeps that import native and leaves Webpack
    // out of the worker's module graph.
    classWorkerURL: joinBase(base, "worker.js"),
  };
}

/**
 * toBlobURL() uses plain fetch() and does not check response.ok, so a 404 HTML
 * page would otherwise be imported as "core JS" and fail cryptically. Probe
 * first, then hand the real URL to toBlobURL as required for same-origin workers.
 */
async function assertCoreFileAvailable(url: string): Promise<void> {
  if (isObjectURL(url)) return;

  try {
    const head = await fetch(url, { method: "HEAD" });
    if (head.ok) return;

    // Some static hosts reject HEAD; retry with GET but discard the body.
    if (head.status === 405 || head.status === 501) {
      const probe = await fetch(url, { method: "GET" });
      if (probe.body) void probe.body.cancel().catch(() => undefined);
      if (probe.ok) return;
      throw missingCore(url, `HTTP ${probe.status}`);
    }
    throw missingCore(url, `HTTP ${head.status}`);
  } catch (error) {
    if (error instanceof RenderError) throw error;
    throw new RenderError(
      "FFMPEG_FAILED",
      `Could not reach FFmpeg core file at ${url}.`,
      messageOf(error),
    );
  }
}

function joinPath(dir: string, name: string): string {
  if (name.startsWith("/")) return name;
  const prefix = dir === "/" ? "" : dir.replace(/\/+$/, "");
  return `${prefix}/${name}`;
}

async function ensureParentDirs(ffmpeg: FFmpegLike, path: string, known: Set<string>): Promise<void> {
  const segments = path.split("/").filter(Boolean);
  segments.pop(); // last segment is the file name
  let current = "";

  // MEMFS mkdir is not recursive, so create ancestors one at a time. EEXIST is
  // expected on repeat writes and is intentionally swallowed.
  for (const segment of segments) {
    current += `/${segment}`;
    if (known.has(current)) continue;
    known.add(current);
    try {
      await ffmpeg.createDir(current);
    } catch {
      // Directory already exists (or an outer dir failed); writeFile reports it.
    }
  }
}

/** Lazily load the browser-only packages. Never called at module scope. */
async function loadRuntime(): Promise<{
  FFmpeg: new () => unknown;
  toBlobURL: ToBlobURL;
}> {
  const [ffmpegModule, utilModule] = await Promise.all([
    import("@ffmpeg/ffmpeg"),
    import("@ffmpeg/util"),
  ]);
  return {
    FFmpeg: ffmpegModule.FFmpeg,
    toBlobURL: utilModule.toBlobURL,
  };
}

/**
 * Create an independent FFmpeg client. Each instance owns one worker and one
 * MEMFS; use getDefaultClient() when a single shared instance is enough.
 */
export function createFFmpegClient(): FFmpegClient {
  let instance: FFmpegLike | null = null;
  let loaded = false;
  let loading: Promise<void> | null = null;
  let config: ResolvedConfig | null = null;
  let logTail: string[] = [];
  let lastPercent = 0;
  const knownDirs = new Set<string>();
  const progressListeners = new Set<(progress: RenderProgress) => void>();

  const onLog = (event: LogEvent): void => {
    const line = typeof event?.message === "string" ? event.message.trimEnd() : "";
    if (!line) return;
    logTail.push(line);
    if (logTail.length > LOG_TAIL_LIMIT) logTail.shift();
    // Diagnostics only - forwarding every ffmpeg line would spam listeners.
  };

  const onProgress = (event: ProgressEvent): void => {
    if (progressListeners.size === 0) return;
    const fraction = Number.isFinite(event?.progress) ? event.progress : 0;
    const percent = Math.max(lastPercent, Math.min(100, Math.max(0, fraction * 100)));
    lastPercent = percent;
    const update: RenderProgress = {
      phase: "encode",
      status: "running",
      percent,
      timeSeconds: Number.isFinite(event?.time) ? event.time / 1000000 : undefined,
    };
    for (const listener of Array.from(progressListeners)) {
      try {
        listener(update);
      } catch {
        // A broken UI listener must never interrupt the encode.
      }
    }
  };

  function attachHandlers(ffmpeg: FFmpegLike): void {
    ffmpeg.on("log", onLog);
    ffmpeg.on("progress", onProgress);
  }

  function detachHandlers(ffmpeg: FFmpegLike): void {
    try {
      ffmpeg.off("log", onLog);
      ffmpeg.off("progress", onProgress);
    } catch {
      // Already-terminated workers may reject nothing, but stay defensive.
    }
  }

  function ready(): FFmpegLike {
    if (!instance || !loaded) {
      throw new RenderError(
        "FFMPEG_FAILED",
        "FFmpeg is not loaded.",
        "Call await client.load() before using the filesystem or running a command.",
      );
    }
    return instance;
  }

  async function withFfmpeg<T>(operation: string, action: (ffmpeg: FFmpegLike) => Promise<T>): Promise<T> {
    try {
      return await action(ready());
    } catch (error) {
      if (error instanceof RenderError) throw error;
      throw ffmpegFailure(operation, error, [...logTail]);
    }
  }

  /** Tear down the current worker; safe before load and after failure/abort. */
  async function reset(): Promise<void> {
    const previous = instance;
    instance = null;
    loaded = false;
    loading = null;
    config = null;
    lastPercent = 0;
    knownDirs.clear();
    if (!previous) return;
    detachHandlers(previous);
    try {
      await Promise.resolve(previous.terminate());
    } catch {
      // terminate() rejects in-flight calls; nothing useful to report here.
    }
  }

  async function prepareURLs(resolved: ResolvedConfig, toBlobURL: ToBlobURL): Promise<PreparedURLs> {
    const sources: { key: "coreURL" | "wasmURL" | "workerURL"; mime: string }[] = [
      { key: "coreURL", mime: "text/javascript" },
      { key: "wasmURL", mime: "application/wasm" },
    ];
    if (resolved.multithread) {
      sources.push({ key: "workerURL", mime: "text/javascript" });
    }

    const prepared: PreparedURLs = {
      coreURL: "",
      wasmURL: "",
      classWorkerURL: resolved.classWorkerURL,
    };
    for (const { key, mime } of sources) {
      const source = resolved[key];
      if (!source) continue;
      await assertCoreFileAvailable(source);
      // Caller-supplied blob:/data: URLs are already same-origin.
      prepared[key] = isObjectURL(source) ? source : await toBlobURL(source, mime);
    }
    await assertCoreFileAvailable(resolved.classWorkerURL);
    return prepared;
  }

  async function load(options?: LoadOptions): Promise<void> {
    const next = resolveConfig(options);
    if (loaded && config && sameConfig(config, next)) return;
    if (loading) {
      await loading;
      if (loaded && config && sameConfig(config, next)) return;
    }
    // Multithread / core path changed: rebuild the worker from scratch.
    if (instance) await reset();

    config = next;
    loading = (async () => {
      const runtime = await loadRuntime();
      const ffmpeg = new runtime.FFmpeg() as unknown as FFmpegLike;
      attachHandlers(ffmpeg);
      instance = ffmpeg;

      try {
        const urls = await prepareURLs(next, runtime.toBlobURL);
        await ffmpeg.load({
          coreURL: urls.coreURL,
          wasmURL: urls.wasmURL,
          classWorkerURL: urls.classWorkerURL,
          ...(urls.workerURL ? { workerURL: urls.workerURL } : {}),
        });
        loaded = true;
      } catch (error) {
        detachHandlers(ffmpeg);
        try {
          await Promise.resolve(ffmpeg.terminate());
        } catch {
          // Ignore secondary failures while cleaning up a bad load.
        }
        instance = null;
        loaded = false;
        if (error instanceof RenderError) throw error;
        if (looksLikeMissingCore(error)) {
          throw missingCore(next.coreURL, messageOf(error));
        }
        throw ffmpegFailure("Failed to load FFmpeg core", error, [...logTail]);
      }
    })();

    try {
      await loading;
    } finally {
      loading = null;
    }
  }

  async function run(args: string[], signal?: AbortSignal): Promise<number> {
    const ffmpeg = ready();
    if (signal?.aborted) throw cancelled();

    lastPercent = 0;
    let rejectOnAbort: ((error: RenderError) => void) | undefined;
    const aborted = new Promise<never>((_resolve, reject) => {
      rejectOnAbort = reject;
    });
    const handleAbort = (): void => {
      rejectOnAbort?.(cancelled());
      // Killing the worker also deallocates its MEMFS; load() can rebuild it.
      loaded = false;
      instance = null;
      try {
        void Promise.resolve(ffmpeg.terminate()).catch(() => undefined);
      } catch {
        // terminate() has already been called or failed; nothing else to do.
      }
    };
    signal?.addEventListener("abort", handleAbort, { once: true });

    try {
      // Newer 0.12.x releases accept { signal }; older ones ignore the third
      // argument, so the race below still guarantees cancellation.
      const execWithSignal = ffmpeg.exec as unknown as (
        args: string[],
        timeout: number,
        options?: { signal: AbortSignal },
      ) => Promise<number>;
      const execution = signal
        ? execWithSignal.call(ffmpeg, args, -1, { signal })
        : ffmpeg.exec(args);
      const exitCode = await Promise.race([execution, aborted]);
      if (signal?.aborted) throw cancelled();
      return exitCode;
    } catch (error) {
      if (signal?.aborted || (error instanceof RenderError && error.code === "CANCELLED")) {
        throw cancelled();
      }
      if (looksLikeMissingCore(error)) throw missingCore(config?.coreURL || "", messageOf(error));
      throw ffmpegFailure("FFmpeg command failed", error, [...logTail]);
    } finally {
      signal?.removeEventListener("abort", handleAbort);
      rejectOnAbort = undefined;
    }
  }

  // The returned object is a superset of FFmpegClient: workspace.dispose()
  // duck-types deleteDir() when the installed FFmpeg build provides it.
  const client: FFmpegClient & {
    deleteDir?: (path: string) => Promise<void>;
  } = {
    load,
    isLoaded: () => loaded && instance !== null,
    createDir: (path) => withFfmpeg("createDir", (ffmpeg) => ffmpeg.createDir(path)).then(() => undefined),

    writeFile: (path, data) => withFfmpeg("writeFile", async (ffmpeg) => {
      await ensureParentDirs(ffmpeg, path, knownDirs);
      await ffmpeg.writeFile(path, data);
    }),

    readFile: (path) => withFfmpeg("readFile", async (ffmpeg) => {
      const data = await ffmpeg.readFile(path);
      return data instanceof Uint8Array ? data : new TextEncoder().encode(String(data));
    }),

    deleteFile: (path) => withFfmpeg("deleteFile", (ffmpeg) => ffmpeg.deleteFile(path)).then(() => undefined),

    listFiles: (dir) => withFfmpeg("listFiles", async (ffmpeg) => {
      const target = dir || "/";
      if (typeof ffmpeg.listFiles === "function") {
        const entries = await ffmpeg.listFiles(target);
        return entries.map((entry) => joinPath(target, entry));
      }
      if (typeof ffmpeg.listDir === "function") {
        const nodes = await ffmpeg.listDir(target);
        return nodes.filter((node) => !node.isDir).map((node) => joinPath(target, node.name));
      }
      return [];
    }),

    deleteDir: (path) => withFfmpeg("deleteDir", async (ffmpeg) => {
      if (typeof ffmpeg.deleteDir === "function") {
        await ffmpeg.deleteDir(path);
        return;
      }
      // Older builds can only unlink; swallow so dispose() can continue.
      try {
        await ffmpeg.deleteFile(path);
      } catch {
        // A directory cannot be removed with this core build.
      }
    }),

    getLogTail: () => [...logTail].join("\n"),
    run,
    onProgress: (listener) => {
      progressListeners.add(listener);
      return () => {
        progressListeners.delete(listener);
      };
    },
    terminate: async () => {
      await reset();
      logTail = [];
    },
  };

  return client;
}

let defaultClient: FFmpegClient | null = null;

/** One shared client for the common single-render case. */
export function getDefaultClient(): FFmpegClient {
  if (!defaultClient) defaultClient = createFFmpegClient();
  return defaultClient;
}
