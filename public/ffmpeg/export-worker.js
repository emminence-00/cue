/* eslint-env worker */
/**
 * Minimal FFmpeg.wasm worker for Cue's MP4 export.
 *
 * We intentionally use a classic worker plus the UMD core here. The bundled
 * @ffmpeg/ffmpeg wrapper builds its worker with a dynamic blob import that
 * webpack cannot resolve, which made every export fail before it started.
 * This worker keeps the transcode off the UI thread and uses only local files
 * from /public, so no media ever leaves the browser.
 */
const CORE_JS = "/ffmpeg/ffmpeg-core.umd.js";
const WASM_JS = "/ffmpeg/ffmpeg-core.wasm";

let corePromise = null;

function coreUrl() {
  const config = btoa(JSON.stringify({ wasmURL: WASM_JS, workerURL: "" }));
  return `${CORE_JS}#${config}`;
}

function getCore() {
  if (!corePromise) {
    corePromise = new Promise((resolve, reject) => {
      try {
        importScripts(CORE_JS);
      } catch (error) {
        reject(error);
        return;
      }
      const factory = self.createFFmpegCore;
      if (typeof factory !== "function") {
        reject(new Error("FFmpeg core did not define createFFmpegCore."));
        return;
      }
      Promise.resolve(factory({ mainScriptUrlOrBlob: coreUrl() })).then(resolve, reject);
    });
  }
  return corePromise;
}

self.onmessage = async ({ data }) => {
  const id = data && data.id;
  try {
    if (!data || data.type !== "convert") {
      throw new Error(`Unsupported worker job: ${data && data.type}`);
    }

    const core = await getCore();
    const logTail = [];
    core.setLogger((entry) => {
      if (entry && entry.type === "stderr" && typeof entry.message === "string") {
        logTail.push(entry.message.trimEnd());
        if (logTail.length > 24) logTail.shift();
      }
    });
    core.setProgress((event) => {
      const fraction = Number(event && event.progress);
      if (Number.isFinite(fraction)) {
        self.postMessage({
          id,
          type: "progress",
          percent: Math.min(100, Math.max(0, fraction * 100)),
        });
      }
    });

    const { args, input, outputPath } = data;
    core.FS.writeFile(input.path, input.data);
    try {
      core.exec(...args);
      const code = core.ret;
      core.reset();
      if (code !== 0) {
        const detail = logTail.slice(-3).join(" ");
        throw new Error(`FFmpeg exited with ${code}${detail ? `: ${detail}` : "."}`);
      }
      const bytes = core.FS.readFile(outputPath);
      self.postMessage({ id, type: "done", bytes }, [bytes.buffer]);
    } finally {
      try { core.FS.unlink(input.path); } catch { /* already gone */ }
      try { core.FS.unlink(outputPath); } catch { /* already gone */ }
    }
  } catch (error) {
    self.postMessage({
      id,
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
