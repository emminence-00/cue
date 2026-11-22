import { readSavedAIConfig } from "@/lib/ai-config";
import type { ServerTTSProviderId } from "@/lib/types";
import { ELEVENLABS_VOICES } from "./catalog";

const env = (name: string, source: NodeJS.ProcessEnv = process.env) =>
  (source[name] || "").trim();

/** Saved Settings keys win over env vars, matching the chat providers. */
export function ttsKeyFor(
  provider: ServerTTSProviderId,
  source: NodeJS.ProcessEnv = process.env,
): string {
  const saved = readSavedAIConfig().ttsKeys?.[provider];
  if (saved) return saved;
  if (provider === "elevenlabs") return env("ELEVENLABS_API_KEY", source);
  if (provider === "openai") return env("OPENAI_API_KEY", source);
  return env("GEMINI_API_KEY", source) || env("GOOGLE_API_KEY", source);
}

export function serverTtsAvailable(
  source: NodeJS.ProcessEnv = process.env,
): ServerTTSProviderId[] {
  const available: ServerTTSProviderId[] = [];
  if (ttsKeyFor("elevenlabs", source)) available.push("elevenlabs");
  if (ttsKeyFor("openai", source)) available.push("openai");
  if (ttsKeyFor("gemini", source)) available.push("gemini");
  return available;
}

export function defaultVoiceFor(provider: ServerTTSProviderId): string {
  if (provider === "elevenlabs") return env("ELEVENLABS_VOICE_ID") || ELEVENLABS_VOICES[0].id;
  if (provider === "openai") return "coral";
  return "Kore";
}
