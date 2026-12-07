/**
 * Optional browser-direct music identification for the Music tool.
 *
 * A short WAV sample is cut from the selected clip locally and sent straight
 * to Gemini with a key held only in the panel's React state. Cue's server never
 * sees the key or the sample. If anything fails — no key, undecodable media,
 * provider error or a low-confidence answer — the caller extracts the clip's
 * audio locally instead.
 */

import { blobToDataUrl } from "@/lib/cloudMedia";

export interface DetectedMusic {
  title: string | null;
  artist: string | null;
  genre: string | null;
  mood: string | null;
  bpm: number | null;
  confidence: number;
  identified: boolean;
  note: string | null;
}

export interface DetectArgs {
  url: string;
  kind: "video" | "audio";
  start: number;
  apiKey: string;
  model?: string;
  seconds?: number;
  signal?: AbortSignal;
}

const SAMPLE_SECONDS = 12;
const SAMPLE_RATE = 16_000;
const DEFAULT_MODEL = "gemini-2.5-flash";

function getAudioContext(): AudioContext {
  const scope = window as unknown as WebkitWindow;
  const Ctor = scope.AudioContext ?? scope.webkitAudioContext;
  if (!Ctor) throw new Error("Web Audio is unavailable in this browser.");
  return new Ctor();
}

interface WebkitWindow {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

async function decodeBytes(context: BaseAudioContext, bytes: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    try {
      // decodeAudioData detaches its input, so give it a private copy.
      context.decodeAudioData(bytes.slice(0), resolve, reject);
    } catch (error) {
      reject(error);
    }
  });
}

/** Real-time capture for video containers Web Audio cannot decode directly. */
function captureFromVideo(url: string, start: number, seconds: number, signal?: AbortSignal): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    if (typeof MediaRecorder === "undefined") {
      reject(new Error("This browser cannot capture audio from video."));
      return;
    }

    const video = document.createElement("video");
    video.src = url;
    video.preload = "auto";
    video.muted = false;
    let context: AudioContext | null = null;
    let recorder: MediaRecorder | null = null;
    let timer: number | undefined;
    let settled = false;

    const cleanup = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      video.pause();
      video.removeAttribute("src");
      video.load();
      if (recorder && recorder.state !== "inactive") recorder.stop();
      if (context) void context.close().catch(() => undefined);
    };

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const succeed = (buffer: AudioBuffer) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(buffer);
    };

    function onAbort() {
      fail(new Error("Identification cancelled."));
    }

    try {
      context = getAudioContext();
      const destination = context.createMediaStreamDestination();
      context.createMediaElementSource(video).connect(destination);
      recorder = new MediaRecorder(destination.stream);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onerror = () => fail(new Error("Audio capture failed."));
      recorder.onstop = () => {
        if (settled || chunks.length === 0) {
          fail(new Error("No audio was captured from that clip."));
          return;
        }
        const recorded = new Blob(chunks, { type: recorder?.mimeType || "audio/webm" });
        void recorded
          .arrayBuffer()
          .then((bytes) => {
            const decodeContext = getAudioContext();
            return decodeBytes(decodeContext, bytes).finally(() => void decodeContext.close().catch(() => undefined));
          })
          .then(succeed)
          .catch(() => fail(new Error("Captured audio could not be decoded.")));
      };

      video.onerror = () => fail(new Error("The clip could not be played for audio capture."));
      video.onloadedmetadata = () => {
        const available = Number.isFinite(video.duration) ? video.duration : seconds;
        video.currentTime = Math.min(Math.max(0, start), Math.max(0, available - 0.5));
        void video.play().then(
          () => recorder?.start(),
          () => fail(new Error("Playback was blocked; click Identify again.")),
        );
        timer = window.setTimeout(() => {
          if (recorder && recorder.state !== "inactive") recorder.stop();
        }, seconds * 1000);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    } catch (cause) {
      fail(cause instanceof Error ? cause : new Error("Audio capture is unavailable."));
    }
  });
}

/** Downmix to 16 kHz mono PCM WAV — small enough to send as inline audio. */
async function encodeWav(source: AudioBuffer, seconds: number): Promise<Blob> {
  const frames = Math.min(Math.floor(seconds * SAMPLE_RATE), Math.max(1, Math.floor(source.duration * SAMPLE_RATE)));
  const offline = new OfflineAudioContext(1, frames, SAMPLE_RATE);
  const node = offline.createBufferSource();
  node.buffer = source;
  node.connect(offline.destination);
  node.start(0);
  const rendered = await offline.startRendering();
  const samples = rendered.getChannelData(0);

  const bytes = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(bytes);
  const ascii = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true);
  }
  return new Blob([bytes], { type: "audio/wav" });
}

async function clipSample(args: DetectArgs): Promise<Blob> {
  const seconds = Math.max(4, Math.min(20, args.seconds ?? SAMPLE_SECONDS));
  const response = await fetch(args.url);
  if (!response.ok) throw new Error("Could not read that clip.");
  const blob = await response.blob();

  let decoded: AudioBuffer | null = null;
  const decodeContext = getAudioContext();
  try {
    decoded = await decodeBytes(decodeContext, await blob.arrayBuffer());
  } catch {
    // Many MP4/MOV containers need a real-time capture instead.
  } finally {
    void decodeContext.close().catch(() => undefined);
  }

  if (!decoded) {
    if (args.kind !== "video") throw new Error("That audio file could not be decoded.");
    decoded = await captureFromVideo(args.url, args.start, seconds, args.signal);
  }
  return encodeWav(decoded, seconds);
}

function field(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  return text ? text.slice(0, 200) : null;
}

function plainText(raw: string): string {
  return raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
}

async function providerError(response: Response): Promise<Error> {
  const raw = (await response.text().catch(() => "")).slice(0, 400);
  let message = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string }; message?: string };
    message = parsed.error?.message ?? parsed.message ?? raw;
  } catch {
    /* Keep the trimmed raw text. */
  }
  return new Error(`Gemini: ${message || `request failed (${response.status})`}`);
}

async function identify(sample: Blob, apiKey: string, model: string, signal?: AbortSignal): Promise<DetectedMusic> {
  const dataUrl = await blobToDataUrl(sample);
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const prompt = [
    "Identify the music in this audio sample.",
    "Return JSON only with these keys:",
    '{"title": string|null, "artist": string|null, "genre": string|null, "mood": string|null, "bpm": number|null, "confidence": number, "note": string|null}',
    "confidence must be a number from 0 to 1. If you cannot reliably name the exact recording, set title and artist to null and describe the sound in note. Never guess a famous song to fill the fields.",
  ].join(" ");

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [{ text: prompt }, { inline_data: { mime_type: "audio/wav", data: base64 } }],
        },
      ],
      generationConfig: { responseMimeType: "application/json", temperature: 0 },
    }),
    signal,
  });
  if (!response.ok) throw await providerError(response);

  const json = (await response.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const text = json.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(plainText(text)) as Record<string, unknown>;
  } catch {
    throw new Error("Gemini returned an unreadable identification.");
  }

  const title = field(parsed.title);
  const artist = field(parsed.artist);
  const rawConfidence = Number(parsed.confidence);
  const confidence = Number.isFinite(rawConfidence)
    ? Math.max(0, Math.min(1, rawConfidence))
    : 0;
  const rawBpm = Number(parsed.bpm);
  return {
    title,
    artist,
    genre: field(parsed.genre),
    mood: field(parsed.mood),
    bpm: Number.isFinite(rawBpm) && rawBpm > 0 ? Math.round(rawBpm) : null,
    confidence,
    identified: Boolean(title && confidence >= 0.6),
    note: field(parsed.note),
  };
}

/** Cut a local sample, ask Gemini, and return a validated identification. */
export async function detectMusicFromClip(args: DetectArgs): Promise<DetectedMusic> {
  const key = args.apiKey.trim();
  if (!key) throw new Error("Add a Gemini key to identify music from a clip.");
  const sample = await clipSample(args);
  return identify(sample, key, (args.model ?? DEFAULT_MODEL).trim() || DEFAULT_MODEL, args.signal);
}
