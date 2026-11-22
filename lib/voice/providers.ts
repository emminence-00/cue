import type { ServerTTSProviderId } from "@/lib/types";
import { ELEVENLABS_VOICES } from "./catalog";

const env = (name: string, source: NodeJS.ProcessEnv = process.env) =>
  (source[name] || "").trim();

export function serverTtsAvailable(
  source: NodeJS.ProcessEnv = process.env,
): ServerTTSProviderId[] {
  const available: ServerTTSProviderId[] = [];
  if (env("ELEVENLABS_API_KEY", source)) available.push("elevenlabs");
  if (env("OPENAI_API_KEY", source)) available.push("openai");
  if (env("GEMINI_API_KEY", source) || env("GOOGLE_API_KEY", source)) {
    available.push("gemini");
  }
  return available;
}

export function defaultVoiceFor(provider: ServerTTSProviderId): string {
  if (provider === "elevenlabs") return env("ELEVENLABS_VOICE_ID") || ELEVENLABS_VOICES[0].id;
  if (provider === "openai") return "coral";
  return "Kore";
}
