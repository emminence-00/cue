"use client";

import { useEffect, useState } from "react";
import {
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Mic2,
  Music2,
  Trash2,
  WandSparkles,
} from "lucide-react";

const TTS_KEY_PROVIDERS: { id: ServerTTSProviderId; name: string }[] = [
  { id: "elevenlabs", name: "ElevenLabs" },
  { id: "openai", name: "OpenAI" },
  { id: "gemini", name: "Gemini" },
];
import type { Provider, ProviderStatus, ServerTTSProviderId } from "@/lib/types";
import { ASSET_SOURCES, type AssetSourceInfo } from "@/lib/assets";
import { TTS_PROVIDERS } from "@/lib/voice/catalog";

const PROVIDERS: {
  id: Provider;
  name: string;
  envs: string[];
  hint: string;
  url: string;
  defaultModel: string;
}[] = [
  {
    id: "openrouter",
    name: "OpenRouter",
    envs: ["OPENROUTER_API_KEY", "OPENROUTER_MODEL"],
    hint: "One key for nearly every model. Recommended.",
    url: "https://openrouter.ai/keys",
    defaultModel: "openai/gpt-4o-mini",
  },
  {
    id: "openai",
    name: "OpenAI",
    envs: ["OPENAI_API_KEY", "OPENAI_MODEL"],
    hint: "Direct access to GPT models.",
    url: "https://platform.openai.com/api-keys",
    defaultModel: "gpt-4o-mini",
  },
  {
    id: "gemini",
    name: "Google Gemini",
    envs: ["GEMINI_API_KEY", "GEMINI_MODEL"],
    hint: "Direct access with a generous free tier.",
    url: "https://aistudio.google.com/apikey",
    defaultModel: "gemini-2.5-flash",
  },
  {
    id: "nim",
    name: "NVIDIA NIM",
    envs: ["NVIDIA_API_KEY", "NVIDIA_NIM_API_KEY", "NVIDIA_MODEL"],
    hint: "NVIDIA-hosted open models.",
    url: "https://build.nvidia.com/",
    defaultModel: "nvidia/nemotron-3.5-lightning-30b-a3b",
  },
];

interface SavedConfigInfo {
  provider: Provider | null;
  keys: Partial<Record<Provider, boolean>>;
  models: Partial<Record<Provider, string>>;
  ttsKeys?: Partial<Record<ServerTTSProviderId, boolean>>;
}

type AssetSourceWithStatus = AssetSourceInfo & { active: boolean };

export default function SettingsPage() {
  const [status, setStatus] = useState<ProviderStatus | null>(null);
  const [saved, setSaved] = useState<SavedConfigInfo | null>(null);
  const [assetSources, setAssetSources] = useState<AssetSourceWithStatus[]>([]);
  const [selected, setSelected] = useState<Provider | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [ttsProvider, setTtsProvider] = useState<ServerTTSProviderId>("elevenlabs");
  const [ttsKey, setTtsKey] = useState("");
  const [showTtsKey, setShowTtsKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  const active = selected ?? status?.provider ?? "openrouter";
  const providerInfo = PROVIDERS.find((p) => p.id === active) ?? PROVIDERS[0];

  async function refresh() {
    const [statusRes, configRes] = await Promise.all([
      fetch("/api/status"),
      fetch("/api/settings/ai"),
    ]);
    if (statusRes.ok) setStatus((await statusRes.json()) as ProviderStatus);
    else setStatus(null);
    if (configRes.ok) setSaved((await configRes.json()) as SavedConfigInfo);
    else setSaved(null);
  }

  useEffect(() => {
    void refresh();
    fetch("/api/assets/sources")
      .then((r) => r.json())
      .then((data: { sources?: AssetSourceWithStatus[] }) => setAssetSources(data.sources ?? []))
      .catch(() => setAssetSources([]));
  }, []);

  useEffect(() => {
    setModel(saved?.models?.[active] ?? providerInfo.defaultModel);
    setApiKey("");
  }, [active, saved?.models?.[active], providerInfo.defaultModel]);

  async function postConfig(body: Record<string, unknown>, success: string) {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/settings/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as ProviderStatus & { error?: string };
      if (!res.ok) throw new Error(data.error || "Could not save the provider.");
      setStatus(data);
      await refresh();
      setMessage({ text: success });
    } catch (error) {
      setMessage({
        text: error instanceof Error ? error.message : "Could not save the provider.",
        error: true,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-[900px] px-5 pb-24 pt-7 sm:px-8 lg:px-10 lg:pt-9">
      <header>
        <p className="label !mb-2">Workspace / Settings</p>
        <h1 className="text-[26px] font-semibold tracking-[-0.045em]">
          Bring your own model
        </h1>
        <p className="mt-1.5 max-w-xl text-[13px] leading-relaxed text-mute">
          Configure a provider here or through <code className="font-mono text-paper">.env.local</code>.
          Keys saved here live in <code className="font-mono text-paper">.cue/ai-config.json</code> on
          this machine, are never returned to the browser, and take effect without a restart.
        </p>
      </header>

      <section className="card mt-8 p-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound size={15} className="text-accent" />
            <h2 className="text-[14px] font-semibold">AI provider</h2>
          </div>
          <span
            className={`chip ${status?.configured ? "!border-accent/40 !text-accent" : "!border-warm/40 !text-warm"}`}
          >
            {status === null ? "checking" : status.configured ? "connected" : "not configured"}
          </span>
        </div>

        {status?.configured && (
          <div className="mt-4 rounded-lg border border-line bg-subtle p-3 font-mono text-[11px] text-mute">
            active: <span className="text-paper">{status.provider}</span> · model:{" "}
            <span className="text-paper">{status.model}</span> · engine:{" "}
            <span className="text-paper">{status.engine ?? "langgraph"}</span>
            {status.source && (
              <>
                {" "}· source: <span className="text-paper">{status.source}</span>
              </>
            )}
          </div>
        )}

        <div className="mt-5 space-y-3">
          {PROVIDERS.map((p) => {
            const isActive = status?.provider === p.id && status.configured;
            const available = Boolean(status?.available.includes(p.id));
            const hasSavedKey = Boolean(saved?.keys?.[p.id]);
            return (
              <div
                key={p.id}
                className={`rounded-[10px] border p-4 ${
                  isActive ? "border-accent/40 bg-accent/[0.05]" : "border-line bg-subtle"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="text-[13px] font-semibold">{p.name}</h3>
                    {isActive && <Check size={13} className="text-accent" />}
                    <span
                      className={`chip !text-[9px] ${
                        hasSavedKey
                          ? "!border-accent/40 !text-accent"
                          : available
                            ? "!border-line !text-mute"
                            : "!border-warm/40 !text-warm"
                      }`}
                    >
                      {hasSavedKey ? "saved key" : available ? "env key" : "no key"}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setSelected(p.id);
                        setMessage(null);
                      }}
                      className="focus-ring text-[10px] font-semibold text-accent hover:underline"
                    >
                      Configure
                    </button>
                    <a
                      href={p.url}
                      target="_blank"
                      rel="noreferrer"
                      className="focus-ring flex items-center gap-1 text-[10px] text-mute hover:text-paper"
                    >
                      Get a key <ExternalLink size={10} />
                    </a>
                  </div>
                </div>
                <p className="mt-1 text-[11px] text-mute">{p.hint}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {p.envs.map((env) => (
                    <code
                      key={env}
                      className="rounded border border-line bg-panel px-2 py-1 font-mono text-[10px] text-mute"
                    >
                      {env}
                    </code>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-5 rounded-lg border border-line bg-subtle p-4">
          <p className="label !mb-2">Setup</p>
          <ol className="space-y-2 text-[12px] leading-relaxed text-mute">
            <li>
              <span className="font-mono text-accent">1.</span> Copy{" "}
              <code className="font-mono text-paper">.env.example</code> to{" "}
              <code className="font-mono text-paper">.env.local</code>.
            </li>
            <li>
              <span className="font-mono text-accent">2.</span> Paste one key into the matching line.
              Never commit that file.
            </li>
            <li>
              <span className="font-mono text-accent">3.</span> Or configure a provider above — saved
              keys apply immediately. With env vars only, Cue picks the first configured provider (or
              the one named by <code className="font-mono text-paper">AI_PROVIDER</code>) when the
              server starts.
            </li>
          </ol>
        </div>
      </section>

      <section className="card mt-4 p-6" id="ai-provider-form">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyRound size={15} className="text-accent" />
            <h2 className="text-[14px] font-semibold">Configure provider</h2>
          </div>
          {status?.configured && status.provider === active && (
            <span className="chip !border-accent/40 !text-accent">in use</span>
          )}
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-mute">
          Save a key to use a provider immediately. Leave the key blank to keep the one already saved.
          Nothing is sent back to this page except connection status.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="label">Provider</span>
            <select
              className="field"
              value={active}
              onChange={(event) => {
                setSelected(event.target.value as Provider);
                setMessage(null);
              }}
            >
              {PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">Model</span>
            <input
              className="field font-mono"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder={providerInfo.defaultModel}
              aria-label="Model name"
            />
          </label>
        </div>

        <label className="mt-3 block">
          <span className="label">API key</span>
          <div className="flex gap-2">
            <input
              className="field flex-1 font-mono"
              type={showKey ? "text" : "password"}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={saved?.keys?.[active] ? "Saved locally — leave blank to keep" : "Paste your key"}
              autoComplete="off"
              aria-label={`${providerInfo.name} API key`}
            />
            <button
              type="button"
              className="btn btn-outline focus-ring !px-2.5"
              onClick={() => setShowKey((value) => !value)}
              aria-label={showKey ? "Hide key" : "Show key"}
            >
              {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
        </label>

        <p className="mt-2 font-mono text-[10px] text-mute/80">
          {saved?.keys?.[active]
            ? `.cue/ai-config.json · key saved on this device`
            : status?.available.includes(active)
              ? "key available from .env.local"
              : "no key saved for this provider yet"}
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn btn-primary focus-ring"
            disabled={saving || (!apiKey.trim() && !model.trim())}
            onClick={() =>
              void postConfig(
                { provider: active, apiKey: apiKey.trim(), model: model.trim() },
                `${providerInfo.name} saved. Cue is using it now.`,
              )
            }
          >
            {saving ? <Loader2 size={14} className="spin" /> : <KeyRound size={14} />}
            Save &amp; use
          </button>
          {status?.available.includes(active) && (
            <button
              type="button"
              className="btn btn-outline focus-ring"
              disabled={saving}
              onClick={() =>
                void postConfig({ provider: active, action: "activate" }, `Switched to ${providerInfo.name}.`)
              }
            >
              Use this provider
            </button>
          )}
          {saved?.keys?.[active] && (
            <button
              type="button"
              className="btn btn-quiet focus-ring !text-warm"
              disabled={saving}
              onClick={() =>
                void postConfig(
                  { provider: active, action: "clear" },
                  `Cleared the saved ${providerInfo.name} key.`,
                )
              }
            >
              <Trash2 size={13} /> Clear saved key
            </button>
          )}
        </div>

        {message && (
          <p
            role="status"
            className={`mt-3 border px-3 py-2 text-[11px] ${
              message.error
                ? "border-danger/30 bg-danger/5 text-danger"
                : "border-accent/30 bg-accent/5 text-accent"
            }`}
          >
            {message.text}
          </p>
        )}
      </section>

      <section className="card mt-4 p-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Mic2 size={15} className="text-accent" />
            <h2 className="text-[14px] font-semibold">Voice / text-to-speech</h2>
          </div>
          <span
            className={`chip ${status?.tts.configured ? "!border-accent/40 !text-accent" : "!border-warm/40 !text-warm"}`}
          >
            {status === null
              ? "checking"
              : status.tts.configured
                ? "providers ready"
                : "browser only"}
          </span>
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-mute">
          Open the <span className="text-paper">Voice</span> tool in the editor to write a script,
          generate speech, and place it as a real audio clip with editable captions. Server keys are
          used only for the script text you send; project media is never uploaded.
        </p>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {TTS_PROVIDERS.map((p) => {
            const ready =
              p.id === "browser"
                ? Boolean(status?.tts.browser)
                : (status?.tts.available ?? []).includes(p.id as ServerTTSProviderId);
            return (
              <div
                key={p.id}
                className={`rounded-[10px] border p-3 ${
                  ready ? "border-accent/40 bg-accent/[0.05]" : "border-line bg-subtle"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[12px] font-semibold">{p.name}</h3>
                  <span className="flex items-center gap-1">
                    {ready && <Check size={12} className="text-accent" />}
                    {p.url && (
                      <a
                        href={p.url}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Get a ${p.name} key`}
                        className="focus-ring text-mute hover:text-paper"
                      >
                        <ExternalLink size={11} />
                      </a>
                    )}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-mute">{p.hint}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(p.envs.length ? p.envs : ["no key required"]).map((env) => (
                    <code
                      key={env}
                      className="rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-[9px] text-mute"
                    >
                      {env}
                    </code>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <div className="mt-4 border-t border-line pt-4">
          <div className="flex items-center gap-2">
            <WandSparkles size={13} className="text-accent" />
            <h3 className="text-[12px] font-semibold">Save a speech key</h3>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-mute">
            Keys saved here stay on this device in <code className="font-mono text-paper">.cue/ai-config.json</code>{" "}
            and are read only by the server. Only the script text is sent to the speech provider — never project
            media. Settings keys take precedence over <code className="font-mono text-paper">.env.local</code>.
          </p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <select
              className="field font-mono text-[11px]"
              value={ttsProvider}
              onChange={(event) => {
                setTtsProvider(event.target.value as ServerTTSProviderId);
                setTtsKey("");
              }}
              aria-label="Speech provider"
            >
              {TTS_KEY_PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <div className="relative flex-1">
              <input
                className="field w-full !pr-9 font-mono text-[11px]"
                type={showTtsKey ? "text" : "password"}
                value={ttsKey}
                onChange={(event) => setTtsKey(event.target.value)}
                placeholder={
                  saved?.ttsKeys?.[ttsProvider]
                    ? "Saved locally — leave blank to keep"
                    : "Paste a speech key"
                }
                autoComplete="off"
                aria-label={`${TTS_KEY_PROVIDERS.find((p) => p.id === ttsProvider)?.name} speech key`}
              />
              <button
                type="button"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-mute hover:text-paper"
                onClick={() => setShowTtsKey((value) => !value)}
                aria-label={showTtsKey ? "Hide speech key" : "Show speech key"}
              >
                {showTtsKey ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
            </div>
            <button
              type="button"
              className="btn btn-primary focus-ring"
              disabled={saving || !ttsKey.trim()}
              onClick={async () => {
                await postConfig(
                  {
                    provider: ttsProvider,
                    apiKey: ttsKey.trim(),
                    action: "saveTtsKey",
                  },
                  `${TTS_KEY_PROVIDERS.find((p) => p.id === ttsProvider)?.name} speech key saved.`,
                );
                setTtsKey("");
              }}
            >
              <KeyRound size={13} /> Save
            </button>
            <button
              type="button"
              className="btn btn-outline focus-ring"
              disabled={saving || !saved?.ttsKeys?.[ttsProvider]}
              onClick={() =>
                void postConfig(
                  { provider: ttsProvider, action: "clear" },
                  `${TTS_KEY_PROVIDERS.find((p) => p.id === ttsProvider)?.name} speech key cleared.`,
                )
              }
            >
              <Trash2 size={13} /> Clear
            </button>
          </div>
          <p className="mt-2 font-mono text-[10px] text-mute/80">
            {saved?.ttsKeys?.[ttsProvider]
              ? "saved on this device"
              : "no speech key saved for this provider yet"}
          </p>
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-mute/80">
          Browser voice needs no key, but Chrome/Edge records this tab&apos;s audio because the speech
          API has no direct capture stream. ElevenLabs provides word-level caption timing; the other
          providers estimate caption timing from the script.
        </p>
      </section>

      <section className="card mt-4 p-6">
        <div className="flex items-center gap-2">
          <ImageIcon size={15} className="text-warm" />
          <h2 className="text-[14px] font-semibold">Free media providers</h2>
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-mute">
          The <span className="text-paper">Find</span> tool searches these providers. Openverse and
          Wikimedia Commons need no key; add a free key to any of the others to raise result quality
          and unlock animated stickers. Restart the dev server after changing{" "}
          <code className="font-mono text-paper">.env.local</code>.
        </p>
        <div className="mt-4 space-y-2">
          {(assetSources.length ? assetSources : ASSET_SOURCES).map((source) => {
            const current = assetSources.find((s) => s.id === source.id) ?? source;
            const active = "active" in current ? current.active : !current.env;
            return (
              <div
                key={source.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-line bg-subtle p-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="text-[12px] font-semibold text-paper">{source.label}</h3>
                    <span
                      className={`chip ${active ? "!border-accent/40 !text-accent" : "!border-warm/40 !text-warm"}`}
                    >
                      {active ? "active" : "optional"}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-mute">{source.note}</p>
                  {source.env && (
                    <code className="mt-1.5 inline-block font-mono text-[10px] text-paper/80">
                      {source.env}=
                    </code>
                  )}
                </div>
                {source.signup && (
                  <a
                    href={source.signup}
                    target="_blank"
                    rel="noreferrer"
                    className="focus-ring flex items-center gap-1 text-[10px] text-mute hover:text-paper"
                  >
                    {source.env ? "Get a key" : "Learn more"} <ExternalLink size={10} />
                  </a>
                )}
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-mute/80">
          Media is downloaded to your device through Cue — nothing you import is uploaded. Licence
          and author details appear on every result; check them before publishing.
        </p>
      </section>

      <section className="card mt-4 p-6">
        <div className="flex items-center gap-2">
          <Music2 size={15} className="text-warm" />
          <h2 className="text-[14px] font-semibold">Music search</h2>
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-mute">
          Open the <span className="text-paper">Find</span> tool and choose the{" "}
          <span className="text-paper">Music</span> tab to search Creative Commons tracks. Preview a
          result, then click it to add it to an audio lane. No YouTube account or cookies are needed.
        </p>
      </section>
    </div>
  );
}
