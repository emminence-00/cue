import { getProviderStatus } from "@/lib/ai";
import {
  AI_PROVIDERS,
  clearAllAIConfig,
  clearProviderConfig,
  readSavedAIConfig,
  saveProviderConfig,
} from "@/lib/ai-config";
import type { Provider } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function providerFrom(value: unknown): Provider | null {
  return typeof value === "string" && (AI_PROVIDERS as string[]).includes(value)
    ? (value as Provider)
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
  return Response.json({
    provider: saved.provider ?? null,
    keys,
    models: saved.models ?? {},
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
