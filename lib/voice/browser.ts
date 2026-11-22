import type { TTSVoice } from "@/lib/types";

/** The device's installed speech-synthesis voices, de-duplicated by URI. */
export function browserVoices(): TTSVoice[] {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  const seen = new Set<string>();
  const voices: TTSVoice[] = [];
  for (const voice of window.speechSynthesis.getVoices()) {
    if (!voice.voiceURI || seen.has(voice.voiceURI)) continue;
    seen.add(voice.voiceURI);
    voices.push({
      id: voice.voiceURI,
      label: voice.name,
      hint: `${voice.lang}${voice.localService ? " · local" : ""}`,
    });
  }
  return voices;
}

export function browserSpeechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function speakPreview(options: {
  text: string;
  voiceURI?: string;
  rate?: number;
  pitch?: number;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!browserSpeechSupported()) {
      reject(new Error("This browser does not support speech synthesis."));
      return;
    }
    const utterance = new SpeechSynthesisUtterance(options.text.slice(0, 1200));
    const voice = browserVoices().find((v) => v.id === options.voiceURI);
    if (voice) {
      const found = window.speechSynthesis.getVoices().find((v) => v.voiceURI === voice.id);
      if (found) utterance.voice = found;
    }
    utterance.rate = options.rate ?? 1;
    utterance.pitch = options.pitch ?? 1;
    utterance.onend = () => resolve();
    utterance.onerror = (event) =>
      reject(new Error(event.error || "The browser could not speak this text."));
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  });
}

interface DisplayMediaOptions extends MediaStreamConstraints {
  preferCurrentTab?: boolean;
  systemAudio?: "include" | "exclude";
  suppressLocalAudioPlayback?: boolean;
}

/**
 * Capture the browser's own speech output as an audio blob. The user must share
 * this tab *with audio* — speechSynthesis has no direct capture API.
 */
export async function recordBrowserSpeech(options: {
  text: string;
  voiceURI?: string;
  rate?: number;
  pitch?: number;
}): Promise<{ blob: Blob; voiceURI: string; duration: number }> {
  if (!browserSpeechSupported()) {
    throw new Error("This browser does not support speech synthesis.");
  }
  const devices = navigator.mediaDevices as MediaDevices & {
    getDisplayMedia?: (options?: DisplayMediaOptions) => Promise<MediaStream>;
  };
  if (!devices?.getDisplayMedia || typeof MediaRecorder === "undefined") {
    throw new Error("Recording a browser voice needs a recent Chrome or Edge browser.");
  }

  // Called synchronously from the click handler so the share prompt is allowed.
  const stream = await devices.getDisplayMedia({
    video: true,
    audio: true,
    preferCurrentTab: true,
    systemAudio: "include",
  } as DisplayMediaOptions);

  if (stream.getAudioTracks().length === 0) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error("Share this tab with the 'Share tab audio' box checked, then try again.");
  }

  const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) =>
    MediaRecorder.isTypeSupported(type),
  );
  const recorder = new MediaRecorder(new MediaStream(stream.getAudioTracks()), {
    ...(mime ? { mimeType: mime } : {}),
  });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });

  const finish = () => {
    if (recorder.state !== "inactive") recorder.stop();
  };

  let safety = 0;
  let speechEnd = 0;
  const started = performance.now();
  try {
    recorder.start(100);
    await new Promise<void>((resolve, reject) => {
      const utterance = new SpeechSynthesisUtterance(options.text.slice(0, 1200));
      const voice = window.speechSynthesis
        .getVoices()
        .find((v) => v.voiceURI === options.voiceURI);
      if (voice) utterance.voice = voice;
      utterance.rate = options.rate ?? 1;
      utterance.pitch = options.pitch ?? 1;
      utterance.onend = () => {
        speechEnd = performance.now();
        window.setTimeout(finish, 450);
        resolve();
      };
      utterance.onerror = (event) => {
        window.setTimeout(finish, 100);
        reject(new Error(event.error || "The browser could not speak this text."));
      };
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    });

    safety = window.setTimeout(finish, Math.max(9000, options.text.length * 260));
    await stopped;
    return {
      blob: new Blob(chunks, { type: recorder.mimeType || mime || "audio/webm" }),
      voiceURI: options.voiceURI || voiceURIForSpeech(),
      duration: Math.max(0.2, ((speechEnd || performance.now()) - started) / 1000),
    };
  } catch (error) {
    finish();
    throw error;
  } finally {
    window.clearTimeout(safety);
    if (recorder.state !== "inactive") {
      recorder.stop();
      await stopped;
    }
    window.speechSynthesis.cancel();
    stream.getTracks().forEach((track) => track.stop());
  }
}

function voiceURIForSpeech(): string {
  return browserVoices()[0]?.id ?? "";
}
