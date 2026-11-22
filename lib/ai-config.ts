import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Provider } from "./types";

/**
 * Local-only runtime config for the AI provider. Env vars still work; this file
 * lets the Settings page change the active provider and key without restarting
 * the dev server. The key is read only on the server and never sent to the UI.
 */
export const AI_PROVIDERS: Provider[] = ["openrouter", "openai", "gemini", "nim"];

export interface SavedAIConfig {
  provider?: Provider;
  keys?: Partial<Record<Provider, string>>;
  models?: Partial<Record<Provider, string>>;
}

const CONFIG_PATH = join(process.cwd(), ".cue", "ai-config.json");

function isProvider(value: unknown): value is Provider {
  return typeof value === "string" && (AI_PROVIDERS as string[]).includes(value);
}

function stringMap(value: unknown): Partial<Record<Provider, string>> {
  if (!value || typeof value !== "object") return {};
  const result: Partial<Record<Provider, string>> = {};
  for (const provider of AI_PROVIDERS) {
    const entry = (value as Record<string, unknown>)[provider];
    if (typeof entry === "string" && entry.trim()) result[provider] = entry.trim();
  }
  return result;
}

export function readSavedAIConfig(): SavedAIConfig {
  try {
    const parsed = JSON.parse(readFileSync(CONFIG_PATH, "utf8")) as Record<string, unknown>;
    return {
      provider: isProvider(parsed.provider) ? parsed.provider : undefined,
      keys: stringMap(parsed.keys),
      models: stringMap(parsed.models),
    };
  } catch {
    return {};
  }
}

function writeSavedAIConfig(config: SavedAIConfig) {
  mkdirSync(dirname(CONFIG_PATH), { recursive: true, mode: 0o700 });
  writeFileSync(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

/** Save or update one provider. An empty key/model leaves the stored value untouched. */
export function saveProviderConfig(
  provider: Provider,
  patch: { apiKey?: string; model?: string },
): SavedAIConfig {
  const current = readSavedAIConfig();
  const keys = { ...current.keys };
  const models = { ...current.models };

  if (patch.apiKey) keys[provider] = patch.apiKey;
  if (patch.model) models[provider] = patch.model;

  const next: SavedAIConfig = { provider, keys, models };
  writeSavedAIConfig(next);
  return next;
}

/** Forget a provider's saved key/model, falling back to env vars for that provider. */
export function clearProviderConfig(provider: Provider): SavedAIConfig {
  const current = readSavedAIConfig();
  const keys = { ...current.keys };
  const models = { ...current.models };
  delete keys[provider];
  delete models[provider];

  const next: SavedAIConfig = {
    provider: current.provider === provider ? undefined : current.provider,
    keys,
    models,
  };
  writeSavedAIConfig(next);
  return next;
}

export function clearAllAIConfig() {
  rmSync(CONFIG_PATH, { force: true });
}
