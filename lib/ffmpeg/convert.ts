/**
 * Browser-side WebM -> MP4 conversion used by the editor's Export button.
 *
 * The conversion runs in a classic worker that imports the local UMD FFmpeg
 * core directly. It does not use @ffmpeg/ffmpeg's dynamic blob worker, which
 * cannot be bundled by Next.js 16's webpack build.
 */

const MP4_ARGS = [
  "-y",
  "-i", "@INPUT@",
  "-map", "0:v:0",
  "-map", "0:a?",
  "-c:v", "libx264",
  "-preset", "veryfast",
  "-crf", "23",
  "-pix_fmt", "yuv420p",
  "-r", "30",
  "-c:a", "aac",
  "-b:a", "160k",
  "-shortest",
  "-movflags", "+faststart",
  "@OUTPUT@",
];

interface PendingJob {
  resolve: (bytes: Uint8Array) => void;
  reject: (error: Error) => void;
  onProgress?: (percent: number) => void;
}

interface WorkerMessage {
  id: number;
  type: "progress" | "done" | "error";
  percent?: number;
  bytes?: Uint8Array;
  message?: string;
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, PendingJob>();

function failAll(error: Error): void {
  for (const job of pending.values()) job.reject(error);
  pending.clear();
}

function ensureWorker(): Worker {
  if (worker) return worker;

  worker = new Worker(
    /* webpackIgnore: true */ /* turbopackIgnore: true */ "/ffmpeg/export-worker.js",
  );
  worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
    const message = event.data;
    const job = pending.get(message.id);
    if (!job) return;
    if (message.type === "progress") {
      job.onProgress?.(message.percent ?? 0);
      return;
    }
    pending.delete(message.id);
    if (message.type === "done" && message.bytes) {
      job.resolve(message.bytes);
    } else {
      job.reject(new Error(message.message || "MP4 conversion failed."));
    }
  };
  worker.onerror = (event) => {
    const error = new Error(event.message || "FFmpeg worker failed.");
    failAll(error);
    worker?.terminate();
    worker = null;
  };
  return worker;
}

/** Transcode a browser-recorded WebM clip into a playable MP4 entirely on-device. */
export function convertWebmToMp4(
  source: Blob,
  onProgress?: (percent: number) => void,
): Promise<Uint8Array> {
  if (source.size === 0) {
    return Promise.reject(new Error("The browser recorder produced an empty video. Try exporting again."));
  }

  const id = nextId++;
  const inputPath = `/cue-export-${id}.webm`;
  const outputPath = `/cue-export-${id}.mp4`;
  const args = MP4_ARGS.map((arg) =>
    arg === "@INPUT@" ? inputPath : arg === "@OUTPUT@" ? outputPath : arg,
  );

  return source.arrayBuffer().then((buffer) => new Promise<Uint8Array>((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    try {
      const activeWorker = ensureWorker();
      activeWorker.postMessage(
        {
          id,
          type: "convert",
          args,
          input: { path: inputPath, data: new Uint8Array(buffer) },
          outputPath,
        },
        [buffer],
      );
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  }));
}
