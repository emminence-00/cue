import { getProviderStatus } from "@/lib/ai";
import {
  AI_PROVIDERS,
  clearAllAIConfig,
  clearProviderConfig,
  clearTtsKey,
  readSavedAIConfig,
  SAVED_TTS_PROVIDERS,
  saveProviderConfig,
  saveTtsKey,
} from "@/lib/ai-config";
import type { Provider, ServerTTSProviderId } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function providerFrom(value: unknown): Provider | null {
  return typeof value === "string" && (AI_PROVIDERS as string[]).includes(value)
    ? (value as Provider)
    : null;
}

function ttsProviderFrom(value: unknown): ServerTTSProviderId | null {
  return typeof value === "string" && (SAVED_TTS_PROVIDERS as string[]).includes(value)
    ? (value as ServerTTSProviderId)
    : null;
}

function status() {
  return Response.json(getProviderStatus());
}

/** Sanitized config for the Settings form. Keys are reported by presence only. */
export async function GET() {
  const saved = readSavedAIConfig();
  const keys: Partial<Record<Provider, boolean>> = {};
  for (const provider of AI_PROVIDERS) keys[provider] = Boolean(saved.keys?.[provider]);
  const ttsKeys: Partial<Record<ServerTTSProviderId, boolean>> = {};
  for (const provider of SAVED_TTS_PROVIDERS) ttsKeys[provider] = Boolean(saved.ttsKeys?.[provider]);
  return Response.json({
    provider: saved.provider ?? null,
    keys,
    models: saved.models ?? {},
    ttsKeys,
  });
}

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  if (body.action === "clearAll") {
    clearAllAIConfig();
    return status();
  }

  const ttsProvider = ttsProviderFrom(body.provider);
  if (ttsProvider) {
    if (body.action === "clear") {
      clearTtsKey(ttsProvider);
      return status();
    }
    const ttsKey = typeof body.apiKey === "string" ? body.apiKey.trim().slice(0, 500) : "";
    if (body.action === "saveTtsKey") {
      if (!ttsKey) return Response.json({ error: "Enter a key first." }, { status: 400 });
      saveTtsKey(ttsProvider, ttsKey);
      return status();
    }
  }

  const provider = providerFrom(body.provider);
  if (!provider) return Response.json({ error: "Choose a supported provider." }, { status: 400 });

  if (body.action === "clear") {
    clearProviderConfig(provider);
    return status();
  }

  const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim().slice(0, 500) : "";
  const model = typeof body.model === "string" ? body.model.trim().slice(0, 200) : "";

  if (body.action !== "activate" && !apiKey && !model) {
    return Response.json({ error: "Enter an API key or model first." }, { status: 400 });
  }

  saveProviderConfig(provider, { apiKey, model });
  return status();
}

export async function DELETE() {
  clearAllAIConfig();
  return status();
}
