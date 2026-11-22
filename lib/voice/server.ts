import type { ServerTTSProviderId } from "@/lib/types";
import { defaultVoiceFor, serverTtsAvailable, ttsKeyFor } from "./providers";
import type { CharAlignment } from "./captions";

export interface SpeechRequest {
  provider: ServerTTSProviderId;
  text: string;
  voice?: string;
  style?: string;
  stability?: number;
  similarity?: number;
  speed?: number;
  captions?: boolean;
}

export interface SpeechResult {
  audio: string;
  mime: string;
  alignment: CharAlignment | null;
  voice: string;
  model: string;
}

const env = (name: string) => (process.env[name] || "").trim();

function clamp(value: unknown, min: number, max: number, fallback: number) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

async function errorDetail(res: Response, fallback: string) {
  const raw = await res.text();
  try {
    const data = JSON.parse(raw);
    return data?.error?.message || data?.detail?.[0]?.msg || data?.message || fallback;
  } catch {
    return raw.slice(0, 240) || fallback;
  }
}

async function elevenLabs(req: SpeechRequest): Promise<SpeechResult> {
  const key = ttsKeyFor("elevenlabs");
  if (!key) throw new Error("Add an ElevenLabs key in Settings or .env.local to use ElevenLabs.");
  const voice = req.voice || defaultVoiceFor("elevenlabs");
  const model = env("ELEVENLABS_MODEL") || "eleven_multilingual_v2";
  const withTiming = Boolean(req.captions);
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}${withTiming ? "/with-timestamps" : ""}?output_format=mp3_44100_128`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "xi-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      text: req.text,
      model_id: model,
      voice_settings: {
        stability: clamp(req.stability, 0, 1, 0.5),
        similarity_boost: clamp(req.similarity, 0, 1, 0.75),
        speed: clamp(req.speed, 0.7, 1.2, 1),
      },
    }),
  });
  if (!res.ok) throw new Error(await errorDetail(res, "ElevenLabs could not generate speech."));

  let audio: string;
  let alignment: CharAlignment | null = null;
  if (withTiming) {
    const data = (await res.json()) as {
      audio_base64?: string;
      alignment?: CharAlignment;
      normalized_alignment?: CharAlignment;
    };
    if (!data.audio_base64) throw new Error("ElevenLabs returned no audio.");
    audio = data.audio_base64;
    alignment = data.alignment ?? data.normalized_alignment ?? null;
  } else {
    audio = Buffer.from(await res.arrayBuffer()).toString("base64");
  }
  return { audio, mime: "audio/mpeg", alignment, voice, model };
}

async function openAi(req: SpeechRequest): Promise<SpeechResult> {
  const key = ttsKeyFor("openai");
  if (!key) throw new Error("Add an OpenAI key in Settings or .env.local to use OpenAI speech.");
  const model = env("OPENAI_TTS_MODEL") || "gpt-4o-mini-tts";
  const voice = req.voice || defaultVoiceFor("openai");
  const style = (req.style || "").trim();

  const res = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      input: req.text,
      voice,
      response_format: "mp3",
      ...(style && !model.startsWith("tts-1") ? { instructions: style } : {}),
    }),
  });
  if (!res.ok) throw new Error(await errorDetail(res, "OpenAI could not generate speech."));

  return {
    audio: Buffer.from(await res.arrayBuffer()).toString("base64"),
    mime: "audio/mpeg",
    alignment: null,
    voice,
    model,
  };
}

async function gemini(req: SpeechRequest): Promise<SpeechResult> {
  const key = ttsKeyFor("gemini");
  if (!key) throw new Error("Add a Gemini key in Settings or .env.local to use Gemini speech.");
  const model = env("GEMINI_TTS_MODEL") || "gemini-3.8-flash-tts";
  const voice = req.voice || defaultVoiceFor("gemini");
  const style = (req.style || "").trim();

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: {
        "x-goog-api-key": key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              {
                text: req.text,
                ...(style ? { speech_metadata: { style } } : {}),
              },
            ],
          },
        ],
        generationConfig: {
          responseModalities: ["AUDIO"],
          responseFormat: { audio: { mimeType: "AUDIO_WAV", sampleRate: 24000 } },
          speechConfig: { voiceConfig: { voice } },
        },
      }),
    },
  );
  if (!res.ok) throw new Error(await errorDetail(res, "Gemini could not generate speech."));

  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { inlineData?: { data?: string } }[] } }[];
  };
  const audio = data.candidates
    ?.flatMap((candidate) => candidate.content?.parts ?? [])
    .map((part) => part.inlineData?.data)
    .find((value): value is string => typeof value === "string" && value.length > 0);
  if (!audio) throw new Error("Gemini returned no audio. Check the TTS model in .env.local.");

  return { audio, mime: "audio/wav", alignment: null, voice, model };
}

export async function generateSpeech(req: SpeechRequest): Promise<SpeechResult> {
  const text = req.text.replace(/\s+/g, " ").trim().slice(0, 4000);
  if (!text) throw new Error("Write a script first.");
  if (!serverTtsAvailable().includes(req.provider)) {
    throw new Error("That speech provider is not configured on this server.");
  }
  if (req.provider === "elevenlabs") return elevenLabs({ ...req, text });
  if (req.provider === "openai") return openAi({ ...req, text });
  return gemini({ ...req, text });
}
