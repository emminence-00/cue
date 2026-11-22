import type { TTSProviderId, TTSVoice } from "@/lib/types";

/** Client-safe catalogue of speech providers and their preset voices. */
export const TTS_PROVIDERS: {
  id: TTSProviderId;
  name: string;
  hint: string;
  envs: string[];
  url: string | null;
}[] = [
  {
    id: "elevenlabs",
    name: "ElevenLabs",
    hint: "Studio voices with word-level timing for captions.",
    envs: ["ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID"],
    url: "https://elevenlabs.io/app/settings/api-keys",
  },
  {
    id: "openai",
    name: "OpenAI",
    hint: "Natural English voices with a tone instruction.",
    envs: ["OPENAI_API_KEY", "OPENAI_TTS_MODEL"],
    url: "https://platform.openai.com/api-keys",
  },
  {
    id: "gemini",
    name: "Gemini TTS",
    hint: "Expressive Google voices. Reuses GEMINI_API_KEY.",
    envs: ["GEMINI_API_KEY", "GEMINI_TTS_MODEL"],
    url: "https://aistudio.google.com/apikey",
  },
  {
    id: "browser",
    name: "Browser voice",
    hint: "No key. Uses your device voices; records this tab's audio.",
    envs: [],
    url: null,
  },
];

export const ELEVENLABS_VOICES: TTSVoice[] = [
  { id: "21m00Tcm4TlvDq8ikWAM", label: "Rachel", hint: "Calm" },
  { id: "pNInz6obpgDQGcFmaJgB", label: "Adam", hint: "Deep" },
  { id: "EXAVITQu4vr4xnSDxMaL", label: "Bella", hint: "Warm" },
  { id: "ErXwobaYiN019PkySvjV", label: "Antoni", hint: "Well-rounded" },
  { id: "XB0fDUnXU5powFXDhCwa", label: "Charlotte", hint: "Expressive" },
  { id: "Xb7hH8MSUJpSbSDYk0k2", label: "Alice", hint: "Confident" },
];

export const OPENAI_VOICES: TTSVoice[] = [
  { id: "coral", label: "Coral", hint: "Bright" },
  { id: "marin", label: "Marin", hint: "Clear" },
  { id: "cedar", label: "Cedar", hint: "Warm" },
  { id: "ash", label: "Ash", hint: "Low" },
  { id: "ballad", label: "Ballad", hint: "Warm" },
  { id: "sage", label: "Sage", hint: "Calm" },
  { id: "verse", label: "Verse", hint: "Narration" },
  { id: "alloy", label: "Alloy", hint: "Neutral" },
  { id: "nova", label: "Nova", hint: "Friendly" },
  { id: "onyx", label: "Onyx", hint: "Deep" },
  { id: "echo", label: "Echo", hint: "Male" },
  { id: "fable", label: "Fable", hint: "Expressive" },
  { id: "shimmer", label: "Shimmer", hint: "Soft" },
];

export const GEMINI_VOICES: TTSVoice[] = [
  { id: "Kore", label: "Kore", hint: "Firm" },
  { id: "Zephyr", label: "Zephyr", hint: "Bright" },
  { id: "Puck", label: "Puck", hint: "Upbeat" },
  { id: "Aoede", label: "Aoede", hint: "Breezy" },
  { id: "Fenrir", label: "Fenrir", hint: "Excitable" },
  { id: "Charon", label: "Charon", hint: "Informative" },
  { id: "Leda", label: "Leda", hint: "Youthful" },
  { id: "Sulafat", label: "Sulafat", hint: "Warm" },
];

export const TONE_PRESETS = [
  "neutral",
  "conversational",
  "confident",
  "energetic",
  "calm",
  "cinematic",
] as const;

export function staticVoicesFor(provider: TTSProviderId): TTSVoice[] {
  if (provider === "elevenlabs") return ELEVENLABS_VOICES;
  if (provider === "openai") return OPENAI_VOICES;
  if (provider === "gemini") return GEMINI_VOICES;
  return [];
}
