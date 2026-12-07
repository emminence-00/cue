import type { Provider, ProviderStatus, ServerTTSProviderId } from "./types";
import { AI_PROVIDERS, readSavedAIConfig, type SavedAIConfig } from "./ai-config";
import { serverTtsAvailable } from "./voice/providers";

const PROVIDER_ORDER: Provider[] = AI_PROVIDERS;

const PROVIDER_ENV: Record<
  Provider,
  { keys: string[]; model: string; defaultModel: string }
> = {
  openrouter: {
    keys: ["OPENROUTER_API_KEY"],
    model: "OPENROUTER_MODEL",
    defaultModel: "openai/gpt-4o-mini",
  },
  openai: {
    keys: ["OPENAI_API_KEY"],
    model: "OPENAI_MODEL",
    defaultModel: "gpt-4o-mini",
  },
  gemini: {
    keys: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    model: "GEMINI_MODEL",
    defaultModel: "gemini-2.5-flash",
  },
  nim: {
    keys: ["NVIDIA_NIM_API_KEY"],
    model: "NVIDIA_MODEL",
    defaultModel: "nvidia/nemotron-3.5-lightning-30b-a3b",
  },
};

function env(name: string) {
  return (process.env[name] || "").trim();
}

/**
 * How long a model may take before Cue gives up on it. Some hosted models hold
 * a request for minutes; waiting that long with a spinner on screen is worse
 * than failing fast, because `callJson`'s callers fall back to the local
 * planner. Override with AI_TIMEOUT_MS.
 */
const MODEL_TIMEOUT_MS = Number(env("AI_TIMEOUT_MS")) > 0 ? Number(env("AI_TIMEOUT_MS")) : 40_000;

function timeoutSignal(): AbortSignal | undefined {
  if (typeof AbortSignal?.timeout !== "function") return undefined;
  return AbortSignal.timeout(MODEL_TIMEOUT_MS);
}

/** Saved keys win over env vars; both are server-side only. */
function keyFor(provider: Provider, saved: SavedAIConfig): string {
  const savedKey = saved.keys?.[provider];
  if (savedKey) return savedKey;
  for (const name of PROVIDER_ENV[provider].keys) {
    const value = env(name);
    if (value) return value;
  }
  return "";
}

function modelFor(provider: Provider, saved: SavedAIConfig): string {
  const meta = PROVIDER_ENV[provider];
  return saved.models?.[provider] || env(meta.model) || meta.defaultModel;
}

export function getProviderStatus(): ProviderStatus {
  const saved = readSavedAIConfig();
  const available = PROVIDER_ORDER.filter((provider) => Boolean(keyFor(provider, saved)));
  const forced = (saved.provider || env("AI_PROVIDER")) as Provider;
  const provider = PROVIDER_ORDER.includes(forced) ? forced : (available[0] ?? null);
  const configured = Boolean(provider && keyFor(provider, saved));

  const savedKeys: Partial<Record<Provider, boolean>> = {};
  for (const item of PROVIDER_ORDER) savedKeys[item] = Boolean(saved.keys?.[item]);

  return {
    provider,
    available,
    model: configured && provider ? modelFor(provider, saved) : null,
    configured,
    engine: "langgraph",
    tts: {
      available: serverTtsAvailable(),
      configured: serverTtsAvailable().length > 0,
      browser: true,
    },
    source: saved.provider ? "saved" : env("AI_PROVIDER") ? "environment" : null,
    savedKeys,
    savedModels: saved.models ?? {},
  };
}

export function hasServerTts(provider: ServerTTSProviderId): boolean {
  return (serverTtsAvailable() as string[]).includes(provider);
}

function cleanJson(text: string) {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = (fenced ? fenced[1] : trimmed).trim();
  const start = body.search(/[\[{]/);
  const end = Math.max(body.lastIndexOf("}"), body.lastIndexOf("]"));
  if (start < 0 || end < start) throw new Error("No JSON found in response");
  return body.slice(start, end + 1);
}

export async function callJson<T>(
  system: string,
  user: string,
  requestedProvider?: Provider | null,
  /**
   * Creative calls stay at 0.7; planning calls (edit commands, asset intent)
   * pass a low value — a chatty temperature invents clip numbers and times.
   */
  temperature = 0.7,
): Promise<T> {
  const saved = readSavedAIConfig();
  const status = getProviderStatus();
  const provider = requestedProvider && status.available.includes(requestedProvider)
    ? requestedProvider
    : status.provider;

  const key = provider ? keyFor(provider, saved) : "";
  if (!provider || !key) {
    throw new Error("No AI provider configured. Open /settings to add a key, or set one in .env.local.");
  }
  const model = modelFor(provider, saved);

  let raw: string;

  if (provider === "gemini") {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        signal: timeoutSignal(),
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": key,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: `${system}\n\n${user}` }] }],
          generationConfig: { responseMimeType: "application/json", temperature },
        }),
      },
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || `Gemini returned ${res.status}`);
    raw = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || "";
  } else {
    // OpenAI, OpenRouter and NIM all speak the chat-completions API.
    const isOr = provider === "openrouter";
    const url =
      provider === "openai"
        ? "https://api.openai.com/v1/chat/completions"
        : isOr
          ? "https://openrouter.ai/api/v1/chat/completions"
          : "https://integrate.api.nvidia.com/v1/chat/completions";
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    };
    if (isOr) {
      headers["HTTP-Referer"] = env("APP_URL") || "http://localhost:3200";
      headers["X-Title"] = "Cue";
    }
    const res = await fetch(url, {
      method: "POST",
      signal: timeoutSignal(),
      headers,
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        temperature,
        response_format: { type: "json_object" },
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || `Provider returned ${res.status}`);
    raw = data?.choices?.[0]?.message?.content || "";
  }

  return JSON.parse(cleanJson(raw)) as T;
}
