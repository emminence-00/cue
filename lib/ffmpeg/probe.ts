/**
 * Browser-only, best-effort media probing for Cue.
 *
 * This is intentionally NOT a ffprobe replacement. HTMLMediaElement exposes
 * only a subset of container metadata, so codecs are inferred from MIME types
 * and file extensions, pixel format and rotation cannot be read at all, and
 * frame rate is sampled from presented frames rather than demuxed packets.
 * Every failure path resolves with a MediaProbe + warnings, so the exporter's
 * guardrails can decide what to do with a damaged or unusual file.
 */

import type { MediaProbe } from "@/lib/ffmpeg/types";

/** Overall budget for one file. Individual element waits share this deadline. */
const PROBE_TIMEOUT_MS = 8000;
/** Never decode more than ~8 MB through AudioContext (truncated files may fail). */
const MAX_AUDIO_DECODE_BYTES = 8 * 1024 * 1024;
/** Enough presented frames to average out jitter without delaying placement. */
const FRAME_SAMPLE_LIMIT = 12;
/** Relative frame-interval spread above which a stream is treated as VFR. */
const VFR_COEFFICIENT_OF_VARIATION = 0.15;
const VFR_MAX_MIN_RATIO = 1.5;

type MediaKind = MediaProbe["kind"];

interface CodecGuess {
  codec: string | null;
  audioCodec: string | null;
  guessed: boolean;
}

interface WaitResult {
  ready: boolean;
  timedOut: boolean;
  error: boolean;
}

interface FrameSample {
  fps: number;
  vfr: boolean;
  note: string | null;
}

interface CodecEntry {
  video: string | null;
  audio: string | null;
}

/** Codecs the local WASM core is expected to decode/decode-and-encode. */
const SUPPORTED_CODECS: ReadonlySet<string> = new Set([
  "h264", "hevc", "vp8", "vp9", "av1", "mpeg4", "mpeg2video", "theora",
  "mjpeg", "png", "webp", "gif", "bmp", "avif",
  "aac", "mp3", "mp2", "opus", "vorbis", "flac", "pcm_s16le",
]);

/** Best guesses by normalized MIME type. These are containers, not streams. */
const MIME_CODECS: Record<string, CodecEntry> = {
  "video/mp4": { video: "h264", audio: "aac" },
  "video/x-m4v": { video: "h264", audio: "aac" },
  "video/quicktime": { video: "h264", audio: "aac" },
  "video/webm": { video: "vp9", audio: "opus" },
  "video/ogg": { video: "theora", audio: "vorbis" },
  "video/x-matroska": { video: "h264", audio: "aac" },
  "video/x-msvideo": { video: "mpeg4", audio: "mp3" },
  "video/mpeg": { video: "mpeg2video", audio: "mp2" },
  "audio/mpeg": { video: null, audio: "mp3" },
  "audio/mp4": { video: null, audio: "aac" },
  "audio/x-m4a": { video: null, audio: "aac" },
  "audio/aac": { video: null, audio: "aac" },
  "audio/ogg": { video: null, audio: "vorbis" },
  "audio/webm": { video: null, audio: "opus" },
  "audio/wav": { video: null, audio: "pcm_s16le" },
  "audio/x-wav": { video: null, audio: "pcm_s16le" },
  "audio/flac": { video: null, audio: "flac" },
  "audio/x-flac": { video: null, audio: "flac" },
  "image/jpeg": { video: "mjpeg", audio: null },
  "image/png": { video: "png", audio: null },
  "image/webp": { video: "webp", audio: null },
  "image/gif": { video: "gif", audio: null },
  "image/bmp": { video: "bmp", audio: null },
  "image/avif": { video: "avif", audio: null },
};

/** Extension fallbacks for files whose MIME type is empty or generic. */
const EXT_CODECS: Record<string, CodecEntry> = {
  mp4: { video: "h264", audio: "aac" },
  m4v: { video: "h264", audio: "aac" },
  mov: { video: "h264", audio: "aac" },
  webm: { video: "vp9", audio: "opus" },
  mkv: { video: "h264", audio: "aac" },
  avi: { video: "mpeg4", audio: "mp3" },
  ogv: { video: "theora", audio: "vorbis" },
  mpg: { video: "mpeg2video", audio: "mp2" },
  mpeg: { video: "mpeg2video", audio: "mp2" },
  m4a: { video: null, audio: "aac" },
  aac: { video: null, audio: "aac" },
  mp3: { video: null, audio: "mp3" },
  wav: { video: null, audio: "pcm_s16le" },
  ogg: { video: null, audio: "vorbis" },
  oga: { video: null, audio: "vorbis" },
  opus: { video: null, audio: "opus" },
  flac: { video: null, audio: "flac" },
  jpg: { video: "mjpeg", audio: null },
  jpeg: { video: "mjpeg", audio: null },
  png: { video: "png", audio: null },
  webp: { video: "webp", audio: null },
  gif: { video: "gif", audio: null },
  bmp: { video: "bmp", audio: null },
  avif: { video: "avif", audio: null },
  heic: { video: "avif", audio: null },
};

const EXT_KIND: Record<string, MediaKind> = {
  mp4: "video", m4v: "video", mov: "video", webm: "video", mkv: "video",
  avi: "video", ogv: "video", mpg: "video", mpeg: "video",
  m4a: "audio", aac: "audio", mp3: "audio", wav: "audio",
  ogg: "audio", oga: "audio", opus: "audio", flac: "audio",
  jpg: "image", jpeg: "image", png: "image", webp: "image",
  gif: "image", bmp: "image", avif: "image", heic: "image",
};

const MIME_BY_EXT: Record<string, string> = {
  mp4: "video/mp4", m4v: "video/x-m4v", mov: "video/quicktime",
  webm: "video/webm", mkv: "video/x-matroska", avi: "video/x-msvideo",
  ogv: "video/ogg", mpg: "video/mpeg", mpeg: "video/mpeg",
  m4a: "audio/mp4", aac: "audio/aac", mp3: "audio/mpeg", wav: "audio/wav",
  ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/webm", flac: "audio/flac",
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
  gif: "image/gif", bmp: "image/bmp", avif: "image/avif", heic: "image/avif",
};

/** Safari still exposes the prefixed constructor in some versions. */
interface WebkitWindow {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

function warnOnce(probe: MediaProbe, message: string): void {
  if (!probe.warnings.includes(message)) probe.warnings.push(message);
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return "unknown error";
}

function finitePositive(value: number): number | null {
  return Number.isFinite(value) && value > 0 ? value : null;
}

function remaining(deadline: number): number {
  return Math.max(0, deadline - Date.now());
}

function normalizeMime(mime: string): string {
  return mime.split(";")[0].trim().toLowerCase();
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot < 0 || dot === name.length - 1) return "";
  return name.slice(dot + 1).toLowerCase();
}

function guessKind(mime: string, ext: string): MediaKind | null {
  const normalized = normalizeMime(mime);
  if (normalized.startsWith("video/")) return "video";
  if (normalized.startsWith("audio/")) return "audio";
  if (normalized.startsWith("image/")) return "image";
  return EXT_KIND[ext] ?? null;
}

function guessCodecs(kind: MediaKind, mime: string, ext: string): CodecGuess {
  const entry = MIME_CODECS[normalizeMime(mime)] ?? (ext ? EXT_CODECS[ext] : undefined);
  if (!entry) return { codec: null, audioCodec: null, guessed: false };
  return {
    codec: kind === "audio" ? null : entry.video,
    audioCodec: kind === "image" ? null : entry.audio,
    guessed: true,
  };
}

function isSupportedCodec(codec: string | null): boolean {
  return codec !== null && SUPPORTED_CODECS.has(codec.toLowerCase());
}

function createObjectUrl(file: File): string | null {
  try {
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;
    return URL.createObjectURL(file);
  } catch {
    return null;
  }
}

function revokeObjectUrl(url: string): void {
  try {
    if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(url);
    }
  } catch {
    // Object URL cleanup is best-effort; a leaked URL is not fatal to a probe.
  }
}

/**
 * Wait for a media element to reach a usable state. `readyEvents` may include
 * `loadedmetadata` plus `loadeddata`/`canplay` for elements that need frame
 * data before their intrinsic dimensions are known.
 */
function waitForMedia(
  element: HTMLMediaElement | HTMLImageElement,
  readyEvents: readonly string[],
  timeoutMs: number,
  isReady: () => boolean,
): Promise<WaitResult> {
  return new Promise<WaitResult>((resolve) => {
    let settled = false;
    let timer: number | undefined;

    const cleanup = (): void => {
      for (const name of readyEvents) element.removeEventListener(name, onReady);
      element.removeEventListener("error", onError);
      if (timer !== undefined) window.clearTimeout(timer);
    };

    const finish = (result: WaitResult): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const onReady = (): void => {
      if (isReady()) finish({ ready: true, timedOut: false, error: false });
    };
    const onError = (): void => {
      finish({ ready: false, timedOut: false, error: true });
    };

    for (const name of readyEvents) element.addEventListener(name, onReady);
    element.addEventListener("error", onError);

    if (isReady()) {
      finish({ ready: true, timedOut: false, error: false });
      return;
    }
    if (timeoutMs <= 0) {
      finish({ ready: false, timedOut: true, error: false });
      return;
    }
    timer = window.setTimeout(
      () => finish({ ready: false, timedOut: true, error: false }),
      timeoutMs,
    );
  });
}

function applyMediaError(
  probe: MediaProbe,
  element: HTMLMediaElement,
  result: WaitResult,
  label: string,
): void {
  if (result.timedOut) warnOnce(probe, `Timed out waiting for ${label.toLowerCase()} metadata.`);
  if (result.error) {
    const error = element.error;
    const detail = error
      ? ` code ${error.code}${error.message ? `: ${error.message}` : ""}`
      : "";
    warnOnce(probe, `${label} element reported an error${detail}.`);
  }
}

/** Prefer decoded intrinsic dimensions; fall back to the element attributes. */
function captureVideoDimensions(video: HTMLVideoElement, probe: MediaProbe): void {
  const intrinsicWidth = finitePositive(video.videoWidth);
  const intrinsicHeight = finitePositive(video.videoHeight);
  const attributeWidth = finitePositive(video.width);
  const attributeHeight = finitePositive(video.height);
  probe.width = intrinsicWidth ?? attributeWidth ?? probe.width;
  probe.height = intrinsicHeight ?? attributeHeight ?? probe.height;
}

function teardownMedia(element: HTMLMediaElement, url: string): void {
  try {
    element.pause();
  } catch {
    // Already paused or not seekable; ignore.
  }
  element.removeAttribute("src");
  try {
    element.load();
  } catch {
    // Some browsers throw when load() follows a failed src; ignore.
  }
  revokeObjectUrl(url);
}

function teardownVideo(
  video: HTMLVideoElement,
  handle: { current: number | null },
  url: string,
): void {
  if (handle.current !== null && typeof video.cancelVideoFrameCallback === "function") {
    try {
      video.cancelVideoFrameCallback(handle.current);
    } catch {
      // Ignore stale callback handles.
    }
    handle.current = null;
  }
  teardownMedia(video, url);
}

/** Turn a sequence of mediaTime samples into an fps estimate + VFR flag. */
function computeFrameSample(times: number[], timedOut: boolean): FrameSample {
  if (times.length < 2) {
    return {
      fps: 0,
      vfr: false,
      note: timedOut
        ? "Frame rate sampling timed out before two frames were presented."
        : "Not enough presented frames to estimate frame rate.",
    };
  }

  const intervals: number[] = [];
  for (let i = 1; i < times.length; i += 1) {
    const delta = times[i] - times[i - 1];
    if (Number.isFinite(delta) && delta > 0) intervals.push(delta);
  }
  if (intervals.length === 0) {
    return { fps: 0, vfr: false, note: "Frame timestamps did not advance; frame rate unavailable." };
  }

  const mean = intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
  const fps = Math.round((1 / mean) * 1000) / 1000;
  if (intervals.length < 2) return { fps, vfr: false, note: null };

  const variance = intervals.reduce((sum, value) => sum + (value - mean) ** 2, 0) / intervals.length;
  const coefficientOfVariation = mean > 0 ? Math.sqrt(variance) / mean : 0;
  const min = Math.min(...intervals);
  const max = Math.max(...intervals);
  const vfr =
    coefficientOfVariation > VFR_COEFFICIENT_OF_VARIATION ||
    (min > 0 && max / min > VFR_MAX_MIN_RATIO);

  const notes: string[] = [];
  if (vfr) {
    notes.push(`Variable frame rate detected (interval variance ${(coefficientOfVariation * 100).toFixed(1)}%).`);
  }
  if (timedOut && times.length < FRAME_SAMPLE_LIMIT) {
    notes.push(`Frame rate estimated from ${times.length} frames before timeout.`);
  }
  return { fps, vfr, note: notes.length > 0 ? notes.join(" ") : null };
}

/**
 * Sample a handful of presented frames via requestVideoFrameCallback. Playback
 * is muted/inline so it normally starts without a user gesture; if autoplay is
 * blocked we simply report that fps could not be estimated.
 */
function sampleFrameRate(
  video: HTMLVideoElement,
  timeoutMs: number,
  handle: { current: number | null },
): Promise<FrameSample> {
  return new Promise<FrameSample>((resolve) => {
    if (timeoutMs <= 0 || typeof video.requestVideoFrameCallback !== "function") {
      resolve({
        fps: 0,
        vfr: false,
        note: "Frame rate sampling unavailable (requestVideoFrameCallback unsupported or no time left).",
      });
      return;
    }

    const times: number[] = [];
    let settled = false;
    let timer: number | undefined;

    const finish = (sample: FrameSample): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      if (handle.current !== null && typeof video.cancelVideoFrameCallback === "function") {
        try {
          video.cancelVideoFrameCallback(handle.current);
        } catch {
          // Ignore stale handles.
        }
        handle.current = null;
      }
      resolve(sample);
    };

    const onFrame: VideoFrameRequestCallback = (_now, metadata) => {
      const mediaTime = metadata.mediaTime;
      if (Number.isFinite(mediaTime) && (times.length === 0 || mediaTime > times[times.length - 1])) {
        times.push(mediaTime);
      }
      if (times.length >= FRAME_SAMPLE_LIMIT) {
        finish(computeFrameSample(times, false));
        return;
      }
      try {
        handle.current = video.requestVideoFrameCallback(onFrame);
      } catch {
        finish(computeFrameSample(times, true));
      }
    };

    timer = window.setTimeout(() => finish(computeFrameSample(times, true)), timeoutMs);

    try {
      const playback = video.play();
      if (playback && typeof playback.catch === "function") {
        playback.catch(() => {
          // Autoplay may be blocked; the timeout will report the missing fps.
        });
      }
      handle.current = video.requestVideoFrameCallback(onFrame);
    } catch {
      finish(computeFrameSample(times, true));
    }
  });
}

async function probeVideo(file: File, probe: MediaProbe, deadline: number): Promise<void> {
  if (typeof document === "undefined") return;
  const url = createObjectUrl(file);
  if (!url) {
    warnOnce(probe, "Unable to create an object URL; video probing skipped.");
    return;
  }

  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  const frameHandle: { current: number | null } = { current: null };

  try {
    video.src = url;
    const metadata = await waitForMedia(
      video,
      ["loadedmetadata", "loadeddata", "canplay"],
      remaining(deadline),
      () =>
        (finitePositive(video.videoWidth) !== null && finitePositive(video.videoHeight) !== null) ||
        finitePositive(video.duration) !== null,
    );
    applyMediaError(probe, video, metadata, "Video");

    const duration = finitePositive(video.duration);
    if (duration !== null) probe.duration = duration;
    else if (!metadata.timedOut && !metadata.error) {
      warnOnce(probe, "Video duration is unavailable (streaming or malformed container).");
    }
    captureVideoDimensions(video, probe);

    // Some browsers report 0x0 at loadedmetadata; wait for actual frame data.
    if ((probe.width === 0 || probe.height === 0) && remaining(deadline) > 0) {
      const frameData = await waitForMedia(
        video,
        ["loadeddata", "canplay"],
        remaining(deadline),
        () => finitePositive(video.videoWidth) !== null && finitePositive(video.videoHeight) !== null,
      );
      applyMediaError(probe, video, frameData, "Video");
      captureVideoDimensions(video, probe);
      if (frameData.timedOut && (probe.width === 0 || probe.height === 0)) {
        warnOnce(probe, "Timed out waiting for video frame data; dimensions unavailable.");
      }
    }

    if (video.readyState < 1 && !metadata.timedOut) {
      warnOnce(probe, `Video metadata stalled at readyState ${video.readyState}.`);
    }

    if (remaining(deadline) > 0 && (probe.width > 0 || probe.duration > 0)) {
      const sample = await sampleFrameRate(video, remaining(deadline), frameHandle);
      if (sample.fps > 0) probe.fps = sample.fps;
      if (sample.vfr) probe.vfr = true;
      if (sample.note) warnOnce(probe, sample.note);
    }
  } catch (err) {
    warnOnce(probe, `Video probing failed: ${errorMessage(err)}`);
  } finally {
    teardownVideo(video, frameHandle, url);
  }
}

async function probeAudioElement(file: File, probe: MediaProbe, deadline: number): Promise<void> {
  if (typeof document === "undefined") return;
  const url = createObjectUrl(file);
  if (!url) {
    warnOnce(probe, "Unable to create an object URL; audio probing skipped.");
    return;
  }

  const audio = document.createElement("audio");
  audio.preload = "metadata";

  try {
    audio.src = url;
    const metadata = await waitForMedia(
      audio,
      ["loadedmetadata", "loadeddata"],
      remaining(deadline),
      () => finitePositive(audio.duration) !== null,
    );
    applyMediaError(probe, audio, metadata, "Audio");

    const duration = finitePositive(audio.duration);
    if (duration !== null) probe.duration = duration;
    else if (!metadata.timedOut && !metadata.error) {
      warnOnce(probe, "Audio duration unavailable.");
    }
    if (audio.readyState < 1 && !metadata.timedOut) {
      warnOnce(probe, `Audio metadata stalled at readyState ${audio.readyState}.`);
    }
  } catch (err) {
    warnOnce(probe, `Audio probing failed: ${errorMessage(err)}`);
  } finally {
    teardownMedia(audio, url);
  }
}

async function probeImage(file: File, probe: MediaProbe, deadline: number): Promise<void> {
  if (typeof document === "undefined") return;
  const url = createObjectUrl(file);
  if (!url) {
    warnOnce(probe, "Unable to create an object URL; image probing skipped.");
    return;
  }

  const image = new Image();
  try {
    image.src = url;
    const metadata = await waitForMedia(
      image,
      ["load"],
      remaining(deadline),
      () => image.complete && finitePositive(image.naturalWidth) !== null,
    );
    if (metadata.timedOut) warnOnce(probe, "Timed out waiting for image metadata.");
    if (metadata.error) warnOnce(probe, "Image element reported an error.");

    const width = finitePositive(image.naturalWidth);
    const height = finitePositive(image.naturalHeight);
    if (width !== null) probe.width = width;
    if (height !== null) probe.height = height;
    if (probe.width === 0 || probe.height === 0) {
      warnOnce(probe, "Image dimensions unavailable.");
    }
    warnOnce(probe, "Still images have no intrinsic duration; timeline default applies.");
  } catch (err) {
    warnOnce(probe, `Image probing failed: ${errorMessage(err)}`);
  } finally {
    image.removeAttribute("src");
    revokeObjectUrl(url);
  }
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as WebkitWindow;
  if (typeof scope.AudioContext === "function") return scope.AudioContext;
  if (typeof scope.webkitAudioContext === "function") return scope.webkitAudioContext;
  return null;
}

function decodeAudio(context: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    try {
      context.decodeAudioData(data, resolve, reject);
    } catch (err) {
      reject(err);
    }
  });
}

async function withDeadline<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout: () => T,
): Promise<T> {
  if (typeof window === "undefined" || timeoutMs <= 0) {
    return timeoutMs <= 0 ? onTimeout() : promise;
  }
  let timer: number | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = window.setTimeout(() => resolve(onTimeout()), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
}

/**
 * Read sample rate / channel count from a bounded slice. Decoding a truncated
 * container often fails (e.g. MP4 moov at EOF), so failure is a warning, not a
 * rejection: the exporter falls back to 48 kHz stereo defaults.
 */
async function readAudioFormat(file: File, probe: MediaProbe, deadline: number): Promise<void> {
  if (probe.kind === "image") return;
  const Context = getAudioContextConstructor();
  if (!Context) {
    warnOnce(probe, "AudioContext unavailable; sample rate and channels unknown.");
    return;
  }

  const bytes = Math.min(file.size, MAX_AUDIO_DECODE_BYTES);
  if (bytes <= 0) {
    warnOnce(probe, "Empty file; audio parameters unavailable.");
    return;
  }
  if (file.size > MAX_AUDIO_DECODE_BYTES) {
    warnOnce(probe, `Audio decode limited to the first ${MAX_AUDIO_DECODE_BYTES} bytes of a ${file.size}-byte file.`);
  }

  let context: AudioContext | null = null;
  try {
    const slice = await file.slice(0, bytes).arrayBuffer();
    context = new Context();
    const decoded = await withDeadline(
      decodeAudio(context, slice),
      remaining(deadline),
      () => null,
    );
    if (!decoded) {
      warnOnce(probe, "Audio decode timed out; sample rate and channels unknown.");
      return;
    }
    probe.sampleRate = finitePositive(decoded.sampleRate);
    probe.channels = decoded.numberOfChannels > 0 ? decoded.numberOfChannels : null;
    if (probe.sampleRate === null || probe.channels === null) {
      warnOnce(probe, "Audio decode returned no sample rate/channel information.");
    }
  } catch (err) {
    warnOnce(probe, `AudioContext.decodeAudioData failed: ${errorMessage(err)}; sample rate and channels unknown.`);
  } finally {
    if (context && typeof context.close === "function") {
      try {
        void context.close().catch(() => undefined);
      } catch {
        // Ignore cleanup failures.
      }
    }
  }
}

function codecRequiresTranscode(probe: MediaProbe): boolean {
  if ((probe.kind === "video" || probe.kind === "image") && !isSupportedCodec(probe.codec)) {
    return true;
  }
  if (probe.kind === "audio" && !isSupportedCodec(probe.audioCodec)) return true;
  if (probe.kind === "video" && probe.audioCodec !== null && !isSupportedCodec(probe.audioCodec)) {
    return true;
  }
  return false;
}

/** Attach warnings and derive the single normalization flag from the fields. */
function finalizeProbe(probe: MediaProbe): MediaProbe {
  const frameMedia = probe.kind === "video" || probe.kind === "image";
  const fpsMissing = frameMedia && (!Number.isFinite(probe.fps) || probe.fps <= 0);
  const oddDimensions =
    frameMedia &&
    probe.width > 0 &&
    probe.height > 0 &&
    (probe.width % 2 !== 0 || probe.height % 2 !== 0);
  const codecUnknown = codecRequiresTranscode(probe);

  if (fpsMissing) warnOnce(probe, "Frame rate unavailable; exporter will normalize to the export FPS.");
  if (oddDimensions) {
    warnOnce(probe, `Odd dimensions (${probe.width}x${probe.height}) will be padded to even.`);
  }
  if (probe.vfr) warnOnce(probe, "Variable frame rate detected; exporter will convert to constant frame rate.");
  // getVideoPlaybackQuality() only reports dropped/total frames, not EXIF or
  // track rotation, so there is no reliable browser API for this field.
  if (frameMedia) {
    warnOnce(probe, "Rotation metadata is not exposed by browser APIs; assuming 0°.");
  }
  if (probe.rotation !== 0) {
    warnOnce(probe, `Rotation of ${probe.rotation}° requires transposing before placement.`);
  }
  if (codecUnknown) {
    warnOnce(probe, "Codec is unknown or unsupported by the WASM core; transcoding will be attempted.");
  }

  probe.needsNormalization =
    fpsMissing || oddDimensions || probe.vfr || probe.rotation !== 0 || codecUnknown;
  return probe;
}

/**
 * Best-effort ffprobe equivalent for files already held in the browser.
 * Never rejects: corrupt or unsupported input still resolves with a probe and
 * an explanatory warnings list.
 */
export async function probeFile(file: File, clipId: string): Promise<MediaProbe> {
  const deadline = Date.now() + PROBE_TIMEOUT_MS;
  const ext = extensionOf(file.name);
  const declaredMime = typeof file.type === "string" ? file.type : "";
  const mimeType = declaredMime || MIME_BY_EXT[ext] || "application/octet-stream";
  const detectedKind = guessKind(declaredMime, ext);
  const kind = detectedKind ?? "video";
  let codecs = guessCodecs(kind, mimeType, ext);

  const probe: MediaProbe = {
    clipId,
    fileName: file.name,
    kind,
    mimeType,
    bytes: typeof file.size === "number" ? file.size : 0,
    duration: 0,
    width: 0,
    height: 0,
    fps: 0,
    codec: codecs.codec,
    audioCodec: codecs.audioCodec,
    sampleRate: null,
    channels: null,
    pixelFormat: null,
    rotation: 0,
    vfr: false,
    needsNormalization: false,
    warnings: [],
  };

  try {
    if (!declaredMime) warnOnce(probe, "MIME type missing; media kind inferred from filename.");
    if (detectedKind === null) warnOnce(probe, "Media kind unknown; probing as video.");
    if (codecs.guessed) {
      warnOnce(probe, "Codec inferred from MIME type/extension; ffprobe would confirm exact values.");
    }

    if (typeof document === "undefined") {
      warnOnce(probe, "Browser document unavailable during probe; returning empty metadata.");
      return finalizeProbe(probe);
    }

    if (probe.kind === "image") {
      await probeImage(file, probe, deadline);
    } else if (probe.kind === "audio") {
      await probeAudioElement(file, probe, deadline);
    } else {
      await probeVideo(file, probe, deadline);
      // Mislabelled audio files often have a video MIME/extension. One cheap
      // retry recovers their duration without exceeding the shared deadline.
      if (probe.duration <= 0 && probe.width <= 0 && remaining(deadline) > 0) {
        warnOnce(probe, "Video probe produced no metadata; retrying as audio.");
        probe.kind = "audio";
        codecs = guessCodecs("audio", mimeType, ext);
        probe.codec = codecs.codec;
        probe.audioCodec = codecs.audioCodec;
        await probeAudioElement(file, probe, deadline);
      }
    }

    if (probe.kind !== "image") await readAudioFormat(file, probe, deadline);
  } catch (err) {
    warnOnce(probe, `Unexpected probe error: ${errorMessage(err)}`);
  }

  return finalizeProbe(probe);
}

/**
 * Parallel wrapper. Entry order is taken from Map iteration or Object.keys and
 * preserved in the result object so downstream graph compilation is stable.
 */
export async function probeFiles(
  files: Map<string, File> | Record<string, File>,
): Promise<Record<string, MediaProbe>> {
  const entries: [string, File][] = files instanceof Map
    ? Array.from(files.entries())
    : Object.keys(files).map((key): [string, File] => [key, files[key]]);

  const results = await Promise.all(entries.map(([clipId, file]) => probeFile(file, clipId)));
  const probes: Record<string, MediaProbe> = {};
  entries.forEach(([clipId], index) => {
    probes[clipId] = results[index];
  });
  return probes;
}
