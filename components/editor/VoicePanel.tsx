"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AudioLines,
  Check,
  Loader2,
  Mic2,
  Play,
  Plus,
  Sparkles,
  Type,
  WandSparkles,
} from "lucide-react";
import type {
  ProviderStatus,
  ServerTTSProviderId,
  TTSProviderId,
  TTSVoice,
} from "@/lib/types";
import type { EditorCore } from "@/lib/editor/types";
import { TONE_PRESETS, TTS_PROVIDERS, staticVoicesFor } from "@/lib/voice/catalog";
import type { CharAlignment } from "@/lib/voice/captions";
import {
  browserSpeechSupported,
  browserVoices,
  recordBrowserSpeech,
  speakPreview,
} from "@/lib/voice/browser";
import { base64ToBlob, extensionForMime, speechFileName } from "@/lib/voice/files";
import { fmtTime } from "@/lib/quick";
import { Section, Segmented, SliderRow } from "./ui";

export type SpeechPlacement = "audio" | "timeline" | "library";

export interface SpeechImport {
  blob: Blob;
  mime: string;
  extension: string;
  text: string;
  alignment: CharAlignment | null;
  captions: boolean;
  placement: SpeechPlacement;
  providerLabel: string;
  voiceLabel: string;
  /** Only needed for formats whose duration is not in the container (browser recordings). */
  duration?: number;
}

type Tone = (typeof TONE_PRESETS)[number];

const TONE_PROMPTS: Record<Tone, string> = {
  neutral: "",
  conversational: "casual, friendly, conversational",
  confident: "confident and assured",
  energetic: "energetic and upbeat",
  calm: "calm and measured",
  cinematic: "slow, cinematic and dramatic",
};

const TONE_PITCH: Record<Tone, number> = {
  neutral: 1,
  conversational: 1.05,
  confident: 0.95,
  energetic: 1.2,
  calm: 0.9,
  cinematic: 0.85,
};

interface VoiceApiResponse {
  audio?: string;
  mime?: string;
  alignment?: CharAlignment | null;
  voice?: string;
  error?: string;
}

interface ScriptApiResponse {
  script?: string;
  titles?: string[];
  error?: string;
}

export default function VoicePanel({
  status,
  core,
  onImport,
  onAddTitle,
}: {
  status: ProviderStatus | null;
  core: EditorCore;
  onImport: (speech: SpeechImport) => Promise<void>;
  onAddTitle: (title: string) => void;
}) {
  const [provider, setProvider] = useState<TTSProviderId>("browser");
  const [voices, setVoices] = useState<TTSVoice[]>([]);
  const [voice, setVoice] = useState("");
  const [script, setScript] = useState("");
  const [brief, setBrief] = useState("");
  const [tone, setTone] = useState<Tone>("confident");
  const [speed, setSpeed] = useState(1);
  const [stability, setStability] = useState(0.5);
  const [similarity, setSimilarity] = useState(0.75);
  const [captions, setCaptions] = useState(true);
  const [placement, setPlacement] = useState<SpeechPlacement>("audio");
  const [targetSeconds, setTargetSeconds] = useState(20);
  const [titles, setTitles] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [lastUrl, setLastUrl] = useState<string | null>(null);
  const lastUrlRef = useRef<string | null>(null);
  const browserSupported = typeof window !== "undefined" && browserSpeechSupported();

  const available = status?.tts.available ?? [];
  const providerMeta = TTS_PROVIDERS.find((p) => p.id === provider)!;
  const supported =
    provider === "browser" ? browserSupported : available.includes(provider as ServerTTSProviderId);

  const words = useMemo(() => {
    const clean = script.trim();
    return clean ? clean.split(/\s+/).length : 0;
  }, [script]);
  const estimate = Math.max(1, Math.round(words / 2.4));

  useEffect(() => {
    return () => {
      if (lastUrlRef.current) URL.revokeObjectURL(lastUrlRef.current);
    };
  }, []);

  useEffect(() => {
    // Prefer a configured studio provider when one is available; browser is the fallback.
    if (status && available.length > 0) setProvider(available[0]);
    else if (!browserSupported) setProvider("browser");
  }, [browserSupported, status, available.length]);

  useEffect(() => {
    let cancelled = false;

    if (provider === "browser") {
      const update = () => {
        if (!cancelled) setVoices(browserVoices());
      };
      update();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.addEventListener("voiceschanged", update);
        return () => {
          cancelled = true;
          window.speechSynthesis.removeEventListener("voiceschanged", update);
        };
      }
      return () => {
        cancelled = true;
      };
    }

    setVoices(staticVoicesFor(provider));
    void fetch(`/api/voice?provider=${provider}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((data: { voices?: TTSVoice[] }) => {
        if (cancelled || !Array.isArray(data.voices) || data.voices.length === 0) return;
        setVoices(data.voices);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [provider]);

  useEffect(() => {
    if (!voices.some((v) => v.id === voice)) setVoice(voices[0]?.id ?? "");
  }, [voices, voice]);

  function rememberTake(blob: Blob) {
    if (lastUrlRef.current) URL.revokeObjectURL(lastUrlRef.current);
    const url = URL.createObjectURL(blob);
    lastUrlRef.current = url;
    setLastUrl(url);
  }

  async function writeScript() {
    setError("");
    setMessage("");
    const prompt = brief.trim();
    if (!prompt) {
      setError("Describe the video you want to narrate first.");
      return;
    }
    if (!status?.configured) {
      setError("AI scripting needs a provider key in .env.local. You can write the script by hand.");
      return;
    }
    setWriting(true);
    try {
      const res = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "script",
          prompt,
          duration: targetSeconds,
          tone,
          aspect: core.aspect,
          projectName: core.projectName,
        }),
      });
      const data = (await res.json()) as ScriptApiResponse;
      if (!res.ok) throw new Error(data.error || "Could not write the script.");
      const nextScript = (data.script ?? "").trim();
      if (!nextScript) throw new Error("The model returned an empty script.");
      setScript(nextScript);
      setTitles(
        (data.titles ?? [])
          .map((t) => String(t).trim())
          .filter(Boolean)
          .slice(0, 4),
      );
      setMessage("Script written. Edit any line before generating speech.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not write the script.");
    } finally {
      setWriting(false);
    }
  }

  async function testVoice() {
    setError("");
    if (provider !== "browser") {
      if (!lastUrl) {
        setError("Generate a take first, then play it here.");
        return;
      }
      void new Audio(lastUrl).play().catch(() => setError("Playback was blocked by the browser."));
      return;
    }
    const preview = script.trim().slice(0, 240) || "This is how the voice will sound.";
    try {
      await speakPreview({
        text: preview,
        voiceURI: voice || undefined,
        rate: speed,
        pitch: TONE_PITCH[tone],
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Preview failed.");
    }
  }

  async function generate() {
    // The API normalises whitespace; keep the client copy identical so character
    // alignment from ElevenLabs maps onto the caption text exactly.
    const text = script.replace(/\s+/g, " ").trim();
    setError("");
    setMessage("");
    if (!text) {
      setError("Write or generate a script first.");
      return;
    }
    if (!supported) {
      setError(
        provider === "browser"
          ? "This browser cannot synthesize speech. Try Chrome or Edge."
          : `${providerMeta.name} has no key on this server. Add ${providerMeta.envs[0]} to .env.local.`,
      );
      return;
    }

    setBusy(true);
    try {
      let speech: SpeechImport;

      if (provider === "browser") {
        const recorded = await recordBrowserSpeech({
          text,
          voiceURI: voice || undefined,
          rate: speed,
          pitch: TONE_PITCH[tone],
        });
        const mime = recorded.blob.type || "audio/webm";
        rememberTake(recorded.blob);
        speech = {
          blob: recorded.blob,
          mime,
          extension: extensionForMime(mime),
          text,
          alignment: null,
          captions,
          placement,
          providerLabel: "Browser voice",
          voiceLabel: voices.find((v) => v.id === recorded.voiceURI)?.label ?? "Browser voice",
          duration: recorded.duration,
        };
      } else {
        const res = await fetch("/api/voice", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            provider,
            text,
            voice: voice || undefined,
            style: TONE_PROMPTS[tone] || undefined,
            stability,
            similarity,
            speed,
            captions,
          }),
        });
        const data = (await res.json()) as VoiceApiResponse;
        if (!res.ok) throw new Error(data.error || "Speech generation failed.");
        if (!data.audio) throw new Error("The provider returned no audio.");
        const mime = data.mime || "audio/mpeg";
        const blob = base64ToBlob(data.audio, mime);
        rememberTake(blob);
        speech = {
          blob,
          mime,
          extension: extensionForMime(mime),
          text,
          alignment: data.alignment ?? null,
          captions,
          placement,
          providerLabel: providerMeta.name,
          voiceLabel: voices.find((v) => v.id === data.voice)?.label || data.voice || voice,
        };
      }

      await onImport(speech);
      const where =
        placement === "audio"
          ? `A1 at ${fmtTime(core.playhead)}`
          : placement === "timeline"
            ? "the end of the timeline"
            : "your media library";
      setMessage(`Voiceover added to ${where}${captions && placement !== "library" ? " with synced captions" : ""}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not generate speech.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="editor-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="panel-heading sticky top-0 z-10 bg-panel">
        <span className="flex items-center gap-2">
          <Mic2 size={13} /> Voice studio
        </span>
        <span className="font-mono text-[10px] font-normal text-secondary">
          {words ? `${words} words · ~${estimate}s` : `${fmtTime(core.playhead)}`}
        </span>
      </div>

      <Section title="Script" defaultOpen>
        <textarea
          className="field !min-h-[112px] resize-y leading-relaxed"
          value={script}
          onChange={(e) => setScript(e.target.value)}
          placeholder="Type the words you want spoken, or describe the video and let AI write them…"
          aria-label="Voiceover script"
        />
        <div className="flex gap-1.5">
          <button
            type="button"
            className="btn btn-outline flex-1"
            disabled={writing || busy || !status?.configured || !brief.trim()}
            onClick={() => void writeScript()}
            title={status?.configured ? "Write a short script with AI" : "Add an AI provider key to use script writing"}
          >
            {writing ? <Loader2 size={13} className="spin" /> : <WandSparkles size={13} />}
            Write with AI
          </button>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => {
              setScript("");
              setTitles([]);
            }}
            disabled={busy || !script}
          >
            Clear
          </button>
        </div>
        <label className="block">
          <span className="label">Video brief</span>
          <input
            className="field"
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            placeholder="e.g. a 20 second launch teaser for a note-taking app"
            aria-label="Video brief for AI script"
          />
        </label>
        <label className="flex items-center justify-between gap-2 text-[11px]">
          <span className="text-secondary">Target length</span>
          <span className="flex items-center gap-1.5">
            <input
              type="number"
              min={5}
              max={180}
              value={targetSeconds}
              onChange={(e) => setTargetSeconds(Math.max(5, Math.min(180, Number(e.target.value) || 5)))}
              className="field !w-[64px] !px-1.5 text-right font-mono !text-[10px]"
              aria-label="Target script length in seconds"
            />
            <span className="font-mono text-[10px] text-secondary">sec</span>
          </span>
        </label>
      </Section>

      <Section title="Voice" defaultOpen>
        <div className="grid grid-cols-2 gap-1.5">
          {TTS_PROVIDERS.map((p) => {
            const ready = p.id === "browser" ? browserSupported : available.includes(p.id as ServerTTSProviderId);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setProvider(p.id);
                  setError("");
                }}
                aria-pressed={provider === p.id}
                className={`flex items-center justify-between gap-1 border px-2 py-1.5 text-left text-[10px] transition-colors ${
                  provider === p.id ? "border-ink bg-subtle" : "border-line bg-surface hover:border-ink/50"
                }`}
              >
                <span className="min-w-0 truncate">{p.name}</span>
                {ready && <Check size={11} className="shrink-0 text-secondary" />}
              </button>
            );
          })}
        </div>
        <p className="text-[10px] leading-relaxed text-secondary">{providerMeta.hint}</p>
        {!supported && (
          <p className="border border-warm/30 bg-warm/5 p-2 text-[10px] leading-relaxed text-warm">
            {provider === "browser"
              ? "Speech synthesis is not available in this browser."
              : `Not configured. Add ${providerMeta.envs.join(" and ")} to .env.local, then restart the server.`}
          </p>
        )}

        <label className="block">
          <span className="label">Voice</span>
          <select
            className="field !h-8 !text-[11px]"
            value={voice}
            onChange={(e) => setVoice(e.target.value)}
            disabled={voices.length === 0}
            aria-label="Speech voice"
          >
            {voices.length === 0 && <option value="">No voices available</option>}
            {voices.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}{v.hint ? ` · ${v.hint}` : ""}
              </option>
            ))}
          </select>
        </label>

        <div>
          <span className="label">Delivery</span>
          <div className="flex flex-wrap gap-1.5">
            {TONE_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`chip ${tone === preset ? "!border-ink !text-ink" : ""}`}
                aria-pressed={tone === preset}
                onClick={() => setTone(preset)}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3">
          <SliderRow
            label={provider === "browser" ? "Speaking rate" : "Speed"}
            value={speed}
            min={0.5}
            max={2}
            step={0.05}
            onChange={setSpeed}
            display={`${speed.toFixed(2)}×`}
          />
          {provider === "elevenlabs" && (
            <>
              <SliderRow label="Stability" value={stability} min={0} max={1} step={0.05} onChange={setStability} />
              <SliderRow label="Similarity" value={similarity} min={0} max={1} step={0.05} onChange={setSimilarity} />
            </>
          )}
        </div>
        <button type="button" className="btn btn-quiet w-full" onClick={() => void testVoice()} disabled={busy}>
          <Play size={12} /> {provider === "browser" ? "Test voice" : "Play last take"}
        </button>
      </Section>

      <Section title="Place in edit" defaultOpen>
        <Segmented<SpeechPlacement>
          label="Speech destination"
          value={placement}
          onChange={setPlacement}
          options={[
            { value: "audio", label: "A1 · playhead" },
            { value: "timeline", label: "Timeline" },
            { value: "library", label: "Library" },
          ]}
        />
        <label className="flex items-start gap-2 text-[11px] leading-relaxed">
          <input
            type="checkbox"
            checked={captions}
            onChange={(e) => setCaptions(e.target.checked)}
            className="mt-0.5"
            aria-label="Generate timed captions"
          />
          <span>
            Add timed captions as editable text elements
            {provider === "elevenlabs" ? " using word-level timing" : " estimated from the script"}.
          </span>
        </label>
        {provider === "browser" && (
          <p className="text-[10px] leading-relaxed text-secondary">
            Browser voices have no exportable audio stream, so generation records this tab. Choose{" "}
            <span className="text-ink">Share tab audio</span> when prompted.
          </p>
        )}
        <button
          type="button"
          className="btn btn-primary w-full"
          onClick={() => void generate()}
          disabled={busy || !supported || !script.trim()}
        >
          {busy ? <Loader2 size={13} className="spin" /> : <Mic2 size={13} />}
          {busy ? "Generating voiceover…" : "Generate voiceover"}
        </button>
        {error && <p className="text-[10px] leading-relaxed text-danger">{error}</p>}
        {message && <p className="text-[10px] leading-relaxed text-secondary">{message}</p>}
        <p className="text-[10px] leading-relaxed text-secondary">
          Speech becomes a real audio clip: trim it, move it, change its volume, and export it with the video.
        </p>
      </Section>

      {titles.length > 0 && (
        <Section title="AI titles" defaultOpen right={<Sparkles size={12} className="text-secondary" />}>
          <div className="space-y-1.5">
            {titles.map((title) => (
              <div key={title} className="flex items-center gap-1.5 border border-line bg-surface px-2 py-1.5">
                <Type size={12} className="shrink-0 text-secondary" />
                <span className="min-w-0 flex-1 truncate text-[11px]" title={title}>
                  {title}
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  title="Add title at playhead"
                  aria-label={`Add title ${title}`}
                  onClick={() => onAddTitle(title)}
                >
                  <Plus size={12} />
                </button>
              </div>
            ))}
          </div>
        </Section>
      )}

      <Section title="Media handling" defaultOpen={false}>
        <p className="flex items-start gap-2 text-[10px] leading-relaxed text-secondary">
          <AudioLines size={12} className="mt-0.5 shrink-0" />
          Server providers receive only the script text and voice settings. Media in your project is never uploaded.
        </p>
        <code className="block break-all font-mono text-[10px] text-secondary">
          {speechFileName(providerMeta.name, extensionForMime("audio/mpeg"))}
        </code>
      </Section>
    </div>
  );
}
