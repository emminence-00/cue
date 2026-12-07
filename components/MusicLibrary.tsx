"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ExternalLink,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Loader2,
  LockKeyhole,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  SearchX,
  WandSparkles,
  X,
} from "lucide-react";
import { assetFileName, formatDuration } from "@/lib/assets";
import { buildTimeline, clipMap } from "@/lib/quick";
import type { EditorCore } from "@/lib/editor/types";
import { detectMusicFromClip, type DetectedMusic } from "@/lib/music/detect";
import { SFX_PRESETS, sfxPreset, searchSfx } from "@/lib/music/sfx";
import {
  MUSIC_COLLECTIONS,
  type MusicFeedResponse,
  type MusicPlatform,
  type MusicTrack,
  type MusicView,
  type ViralSound,
} from "@/lib/music/types";
import type { AssetCandidate } from "@/lib/assistant/types";

/** Panel tabs: the three server views plus the client-side effects shelf. */
type PanelView = MusicView | "sfx";

interface MusicLibraryProps {
  core: EditorCore;
  /** Licensed tracks are decoded and added to A1 at the playhead. */
  onAddAudio: (files: File[]) => void | Promise<void>;
  /** Effects are placed on their own lane, optionally one per cut. */
  onAddSfx: (files: File[], times: number[]) => void | Promise<void>;
  /** Local fallback: put the selected clip's sound on an audio lane. */
  onExtractAudio: (clipId: string) => void;
}

const REGIONS = ["US", "GB", "CA", "AU", "DE", "FR", "ES", "IT", "JP", "KR", "IN", "BR", "MX"];

function compact(value: number | null): string | null {
  if (value == null) return null;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(value);
}

/** A platform row previews the vendor's own sample URL, never a Cue proxy. */
function previewUrl(track: MusicTrack): string | null {
  return track.source === "spotify" ? track.previewUrl ?? null : track.url;
}

function platformOwned(track: MusicTrack): boolean {
  return track.source === "spotify";
}

/** "1:23–1:58" — the peak window the vendor's duration implies. */
function peakLabel(track: MusicTrack): string | null {
  if (track.peakFrom == null || track.peakTo == null) return null;
  const from = formatDuration(track.peakFrom);
  const to = formatDuration(track.peakTo);
  return from && to ? `${from}–${to}` : null;
}

export default function MusicLibrary({ core, onAddAudio, onAddSfx, onExtractAudio }: MusicLibraryProps) {
  const [view, setView] = useState<PanelView>("licensed");
  const [collection, setCollection] = useState("for-you");
  const [platform, setPlatform] = useState<MusicPlatform>("tiktok");
  const [region, setRegion] = useState("US");
  const [geminiKey, setGeminiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [clipId, setClipId] = useState("");
  const [detection, setDetection] = useState<DetectedMusic | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<MusicFeedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  // Effects shelf state (client-side, no feed).
  const [sfxChoice, setSfxChoice] = useState("whoosh");
  const [sfxResults, setSfxResults] = useState<AssetCandidate[]>([]);
  const [sfxLoading, setSfxLoading] = useState(false);
  const [sfxError, setSfxError] = useState("");
  const [sfxBusy, setSfxBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef<AbortController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.trim()), 400);
    return () => window.clearTimeout(timer);
  }, [input]);

  useEffect(() => {
    if (view === "clip" || view === "sfx") {
      setLoading(false);
      setData(null);
      setError("");
      return;
    }
    const controller = new AbortController();
    requestRef.current?.abort();
    requestRef.current = controller;
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ view, collection, platform, region, q: query });
    if (refreshKey > 0) params.set("refresh", "1");

    void (async () => {
      try {
        const res = await fetch(`/api/music/trending?${params}`, { signal: controller.signal });
        const payload = await res.json();
        if (!res.ok) throw new Error(payload.error ?? "Could not load music.");
        if (!controller.signal.aborted) setData(payload as MusicFeedResponse);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "Could not load music.");
        setData(null);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();

    return () => controller.abort();
  }, [view, collection, platform, region, query, refreshKey]);

  useEffect(
    () => () => {
      requestRef.current?.abort();
      audioRef.current?.pause();
    },
    [],
  );

  const togglePreview = useCallback(
    (id: string, url: string | null) => {
      if (!url) return;
      if (playingId === id) {
        audioRef.current?.pause();
        audioRef.current = null;
        setPlayingId(null);
        return;
      }
      audioRef.current?.pause();
      const audio = new Audio(url);
      audio.preload = "none";
      audio.onended = () => setPlayingId((current) => (current === id ? null : current));
      audio.onerror = () => setPlayingId((current) => (current === id ? null : current));
      void audio
        .play()
        .then(() => {
          audioRef.current = audio;
          setPlayingId(id);
        })
        .catch(() => setPlayingId(null));
    },
    [playingId],
  );

  /**
   * One row → one file on A1, in a single undoable batch either way. Licensed
   * tracks come through the asset proxy; a platform-owned row is extracted
   * server-side (Spotify metadata → YouTube audio → ffmpeg mp3) and streamed
   * back, which takes a few seconds, so the row keeps a spinner.
   */
  const addTrack = useCallback(
    async (track: MusicTrack) => {
      if (addingId) return;
      setAddingId(track.id);
      setError("");
      setNotice("");
      const name = `${track.title} - ${track.artist}`;
      try {
        if (track.source === "spotify") {
          if (!track.spotifyUri) throw new Error("That track cannot be extracted.");
          setNotice(`Extracting “${track.title}” — finding the audio on YouTube…`);
          const res = await fetch("/api/music/extract", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ uri: track.spotifyUri }),
          });
          if (!res.ok) {
            const payload = await res.json().catch(() => ({}));
            throw new Error(payload.error ?? "Could not extract that track.");
          }
          const blob = await res.blob();
          const file = new File([blob], assetFileName({ title: name, mime: blob.type || "audio/mpeg" }), {
            type: blob.type || "audio/mpeg",
          });
          await onAddAudio([file]);
          setNotice(`${track.title} extracted and added to A1`);
          return;
        }
        const params = new URLSearchParams({ url: track.url, name, mime: track.mime });
        const res = await fetch(`/api/assets/download?${params}`);
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          throw new Error(payload.error ?? "Could not download that track.");
        }
        const blob = await res.blob();
        const mime = blob.type || track.mime;
        const file = new File([blob], assetFileName({ title: name, mime }), { type: mime });
        await onAddAudio([file]);
        setNotice(`${track.title} added to A1`);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not add that track.");
      } finally {
        setAddingId(null);
      }
    },
    [addingId, onAddAudio],
  );

  const searchFor = (term: string) => {
    const value = term.trim().slice(0, 80);
    if (!value) return;
    setInput(value);
    setQuery(value);
    setView("licensed");
    setNotice(`Showing creator-safe matches for “${value}”`);
  };

  const findMatch = (sound: ViralSound) => {
    searchFor(sound.title.replace(/\s*\([^)]*\)\s*/g, " ").trim());
  };

  /* ---------------- effects shelf ---------------- */

  const loadSfx = useCallback(async (query: string) => {
    setSfxLoading(true);
    setSfxError("");
    try {
      setSfxResults(await searchSfx(query));
    } catch (cause) {
      setSfxResults([]);
      setSfxError(cause instanceof Error ? cause.message : "Could not search sound effects.");
    } finally {
      setSfxLoading(false);
    }
  }, []);

  useEffect(() => {
    if (view !== "sfx") return;
    void loadSfx(sfxPreset(sfxChoice).query);
  }, [view, sfxChoice, loadSfx]);

  /** Download one effect and add it at the playhead. */
  const addSfxAtPlayhead = useCallback(
    async (asset: AssetCandidate) => {
      if (sfxBusy) return;
      setSfxBusy(true);
      setSfxError("");
      try {
        const params = new URLSearchParams({ url: asset.url, name: asset.title, mime: asset.mime });
        const res = await fetch(`/api/assets/download?${params}`);
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          throw new Error(payload.error ?? "Could not download that effect.");
        }
        const blob = await res.blob();
        const file = new File([blob], assetFileName({ title: asset.title, mime: blob.type || asset.mime }), {
          type: blob.type || asset.mime,
        });
        await onAddAudio([file]);
        setNotice(`${asset.title} added at the playhead`);
      } catch (cause) {
        setSfxError(cause instanceof Error ? cause.message : "Could not add that effect.");
      } finally {
        setSfxBusy(false);
      }
    },
    [onAddAudio, sfxBusy],
  );

  /**
   * One effect per cut boundary — the "banger" pass. Cuts are the timeline
   * starts of every segment except the first, so transitions and dissolves
   * get the same punctuating hit.
   */
  const addSfxOnEveryCut = useCallback(
    async (asset: AssetCandidate) => {
      if (sfxBusy) return;
      const items = buildTimeline(core.segments, clipMap(core.clips));
      const cuts = items.slice(1).map((item) => item.start);
      if (cuts.length === 0) {
        setSfxError("This cut has no boundaries yet — add at least two clips.");
        return;
      }
      setSfxBusy(true);
      setSfxError("");
      try {
        const params = new URLSearchParams({ url: asset.url, name: asset.title, mime: asset.mime });
        const res = await fetch(`/api/assets/download?${params}`);
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          throw new Error(payload.error ?? "Could not download that effect.");
        }
        const blob = await res.blob();
        const file = new File([blob], assetFileName({ title: asset.title, mime: blob.type || asset.mime }), {
          type: blob.type || asset.mime,
        });
        await onAddSfx([file], cuts);
        setNotice(`${asset.title} placed on ${cuts.length} cut${cuts.length === 1 ? "" : "s"}`);
      } catch (cause) {
        setSfxError(cause instanceof Error ? cause.message : "Could not place that effect.");
      } finally {
        setSfxBusy(false);
      }
    },
    [core.clips, core.segments, onAddSfx, sfxBusy],
  );

  const clearSearch = () => {
    setInput("");
    setQuery("");
    inputRef.current?.focus();
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setQuery(input.trim());
  };

  const availableClips = core.clips.filter((clip) => clip.kind !== "image");
  const selectedSegment = core.segments.find((segment) => segment.id === core.selectedId);
  const selectedClip =
    availableClips.find((clip) => clip.id === clipId) ??
    availableClips.find((clip) => clip.id === selectedSegment?.clipId) ??
    availableClips[0] ??
    null;
  const sampleStart = selectedClip && selectedSegment?.clipId === selectedClip.id ? selectedSegment.in : 0;

  const extractSelected = useCallback(() => {
    if (!selectedClip) return;
    onExtractAudio(selectedClip.id);
    setNotice(`Extracted audio from “${selectedClip.name}” onto A1.`);
  }, [onExtractAudio, selectedClip]);

  const identify = useCallback(async () => {
    if (!selectedClip || detecting) return;
    setDetecting(true);
    setError("");
    setNotice("");
    setDetection(null);
    try {
      const result = await detectMusicFromClip({
        url: selectedClip.url,
        kind: selectedClip.kind === "video" ? "video" : "audio",
        start: sampleStart,
        apiKey: geminiKey,
      });
      setDetection(result);
      if (result.identified && result.title) {
        setNotice(`Identified “${result.title}” — search for a licensed match below.`);
      } else {
        extractSelected();
        setNotice("AI had no confident match, so the clip's audio was extracted to A1 instead.");
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "AI detection failed.";
      extractSelected();
      setNotice(`AI detection unavailable (${message}). The clip's audio was extracted to A1 instead.`);
    } finally {
      setDetecting(false);
    }
  }, [detecting, extractSelected, geminiKey, sampleStart, selectedClip]);

  const tracks = data?.view === "licensed" && data.collection === collection ? data.tracks : [];
  const sounds = data?.view === "viral" && data.platform === platform ? data.sounds : [];
  // Platform-owned rows say so once, at the foot of the panel, rather than on
  // every row.
  const ownedRows = tracks.some(platformOwned);
  const source = data?.view === view ? data.source : "";
  const warnings = data?.view === view ? data.warnings : [];
  const missingYouTube = warnings.some((warning) => warning.includes("YOUTUBE_API_KEY"));

  return (
    <div className="flex h-full min-h-0 flex-col bg-panel">
      <div className="shrink-0 border-b border-line px-3 pb-3 pt-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-ink text-onactive">
            <Music2 size={14} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold">Music library</p>
            <p className="truncate text-[10px] text-secondary" title={source}>
              {view === "clip"
                ? "AI identify + local extraction"
                : loading
                  ? "Loading charts…"
                  : source || "Trending sounds + licensed tracks"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setRefreshKey((value) => value + 1)}
            disabled={loading || view === "clip"}
            aria-label="Refresh music charts"
            title="Refresh charts"
            className="flex h-7 w-7 items-center justify-center text-secondary hover:bg-subtle hover:text-ink disabled:opacity-50"
          >
            <RefreshCw size={13} className={loading ? "spin" : ""} />
          </button>
        </div>

        <div className="segmented mt-2.5 flex w-full" role="tablist" aria-label="Music library view">
          <button
            type="button"
            role="tab"
            aria-selected={view === "licensed"}
            data-active={view === "licensed"}
            onClick={() => {
              setView("licensed");
              setNotice("");
            }}
            className="flex-1"
          >
            Trending
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "viral"}
            data-active={view === "viral"}
            onClick={() => {
              setView("viral");
              setNotice("");
            }}
            className="flex-1"
          >
            Viral
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "sfx"}
            data-active={view === "sfx"}
            onClick={() => {
              setView("sfx");
              setNotice("");
              setError("");
            }}
            className="flex-1"
          >
            Effects
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "clip"}
            data-active={view === "clip"}
            onClick={() => {
              setView("clip");
              setNotice("");
              setError("");
            }}
            className="flex-1"
          >
            From clip
          </button>
        </div>

        {view === "licensed" ? (
          <>
            <form onSubmit={onSubmit} className="relative mt-2.5">
              <Search
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-secondary"
              />
              <input
                ref={inputRef}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="Find a licensed track or soundalike…"
                aria-label="Search music"
                className="field !h-9 !pl-8 !pr-8"
              />
              {input && (
                <button
                  type="button"
                  onClick={clearSearch}
                  aria-label="Clear music search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-secondary hover:text-ink"
                >
                  <X size={13} />
                </button>
              )}
            </form>
            {!query && (
              <div className="editor-scroll mt-2.5 flex gap-1.5 overflow-x-auto pb-0.5">
                {MUSIC_COLLECTIONS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    title={item.description}
                    onClick={() => setCollection(item.id)}
                    aria-pressed={collection === item.id}
                    className={`chip shrink-0 ${collection === item.id ? "!border-ink !text-ink" : "hover:border-ink hover:text-ink"}`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </>
        ) : view === "clip" ? null : (
          <>
            <div className="segmented mt-2.5 flex w-full" role="tablist" aria-label="Viral source">
              {(
                [
                  ["tiktok", "TikTok"],
                  ["youtube", "YouTube"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={platform === id}
                  data-active={platform === id}
                  onClick={() => setPlatform(id)}
                  className="flex-1"
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-2 flex items-center gap-2">
              <label htmlFor="music-region" className="text-[10px] text-secondary">
                Region
              </label>
              <select
                id="music-region"
                value={region}
                onChange={(event) => setRegion(event.target.value)}
                className="field !h-7 !w-auto flex-1 !py-0 !text-[10px]"
              >
                {REGIONS.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </div>
          </>
        )}
      </div>

      <div className="editor-scroll min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {view === "sfx" && (
          <div className="space-y-3">
            <div className="flex items-start gap-2 border border-line bg-surface px-2.5 py-2 text-[10px] leading-relaxed text-secondary">
              <Info size={12} className="mt-px shrink-0" />
              <span>
                Free, licensed sound effects for cuts and hits. Everything here downloads through
                Cue&apos;s proxy and is safe to use in an exported video — unlike platform sounds,
                whose audio is discovery-only.
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1">
              {SFX_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`chip !justify-start !text-[10px] ${sfxChoice === preset.id ? "!border-ink !text-ink" : ""}`}
                  title={preset.hint}
                  onClick={() => setSfxChoice(preset.id)}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {sfxError && (
              <p className="flex items-center gap-1.5 text-[10px]" style={{ color: "var(--color-danger, #f66)" }}>
                <AlertCircle size={12} /> {sfxError}
              </p>
            )}
            {sfxLoading && (
              <p className="flex items-center gap-1.5 text-[10px] text-secondary">
                <Loader2 size={12} className="animate-spin" /> Searching free effects…
              </p>
            )}

            {sfxResults.map((asset) => (
              <div key={asset.url} className="flex items-center gap-2 border border-line px-2 py-1.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] text-ink" title={asset.title}>{asset.title}</p>
                  <p className="text-[10px] text-secondary">
                    {asset.duration ? `${asset.duration.toFixed(1)}s · ` : ""}{asset.license} · {asset.sourceLabel}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-xs !px-1.5 !text-[10px]"
                  disabled={sfxBusy}
                  title="Add at the playhead"
                  onClick={() => void addSfxAtPlayhead(asset)}
                >
                  <Plus size={11} />
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-xs !px-1.5 !text-[10px]"
                  disabled={sfxBusy}
                  title="Place one on every cut boundary"
                  onClick={() => void addSfxOnEveryCut(asset)}
                >
                  On cuts
                </button>
              </div>
            ))}

            {!sfxLoading && sfxResults.length === 0 && !sfxError && (
              <p className="text-[10px] text-secondary">No free effects matched that search.</p>
            )}
          </div>
        )}

        {view === "viral" && (
          <div className="mb-3 flex items-start gap-2 border border-line bg-surface px-2.5 py-2 text-[10px] leading-relaxed text-secondary">
            <Info size={12} className="mt-px shrink-0" />
            <span>
              Sounds trending on {platform === "tiktok" ? "TikTok" : "YouTube"}. Preview or open the
              source, then use <span className="text-ink">Find licensed match</span> to add
              creator-safe music to your edit.
            </span>
          </div>
        )}

        {view === "clip" && (
          <div className="space-y-3">
            <div className="flex items-start gap-2 border border-line bg-surface px-2.5 py-2 text-[10px] leading-relaxed text-secondary">
              <LockKeyhole size={12} className="mt-px shrink-0" />
              <span>
                A short sample and your key go straight from this browser to Gemini. Cue never
                receives either, and nothing is saved. If identification fails, the clip&apos;s audio
                is extracted locally to A1.
              </span>
            </div>

            <label className="block">
              <span className="mb-1 flex items-center justify-between text-[10px]">
                <span className="flex items-center gap-1.5 text-secondary">
                  <KeyRound size={11} /> Gemini key
                </span>
                <button
                  type="button"
                  className="text-[10px] text-secondary hover:text-ink"
                  onClick={() => setShowKey((current) => !current)}
                  aria-label={showKey ? "Hide Gemini key" : "Show Gemini key"}
                >
                  {showKey ? <EyeOff size={12} /> : <Eye size={12} />}
                </button>
              </span>
              <input
                type={showKey ? "text" : "password"}
                value={geminiKey}
                onChange={(event) => setGeminiKey(event.target.value)}
                placeholder="Paste key"
                autoComplete="off"
                spellCheck={false}
                aria-label="Gemini API key for music detection"
                className="field !h-9 !w-full !px-2 font-mono text-[10px]"
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-[10px] text-secondary">Clip to analyse</span>
              <select
                value={selectedClip?.id ?? ""}
                onChange={(event) => {
                  setClipId(event.target.value);
                  setDetection(null);
                }}
                disabled={availableClips.length === 0}
                aria-label="Clip to analyse for music"
                className="field !h-9 !w-full !text-[11px]"
              >
                {availableClips.length === 0 ? (
                  <option value="">No video or audio clips imported</option>
                ) : (
                  availableClips.map((clip) => (
                    <option key={clip.id} value={clip.id}>
                      {clip.name} · {clip.kind}
                    </option>
                  ))
                )}
              </select>
            </label>

            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => void identify()}
                disabled={!selectedClip || !geminiKey.trim() || detecting}
                className="btn btn-outline btn-xs flex-1"
              >
                {detecting ? <Loader2 size={12} className="spin" /> : <WandSparkles size={12} />}
                {detecting ? "Identifying…" : "Identify with AI"}
              </button>
              <button
                type="button"
                onClick={extractSelected}
                disabled={!selectedClip || detecting}
                className="btn btn-outline btn-xs"
                title="Add this clip's sound to an audio lane without AI"
              >
                Extract audio
              </button>
            </div>
            {!geminiKey.trim() && (
              <p className="text-[9px] leading-relaxed text-mute">
                No key? Extraction runs locally and works offline.
              </p>
            )}

            {detection && (
              <div className="border border-line bg-surface p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-[11px] font-semibold">
                    {detection.identified ? detection.title : "No confident match"}
                  </p>
                  <span className="shrink-0 font-mono text-[9px] text-mute">
                    {Math.round(detection.confidence * 100)}%
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[10px] text-secondary">
                  {detection.artist ?? detection.genre ?? detection.mood ?? "Audio sample analysed"}
                </p>
                {(detection.genre || detection.mood || detection.bpm) && (
                  <p className="mt-1 truncate text-[9px] text-mute">
                    {[detection.genre, detection.mood, detection.bpm ? `${detection.bpm} BPM` : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
                {detection.note && (
                  <p className="mt-1.5 text-[10px] leading-relaxed text-secondary">{detection.note}</p>
                )}
                {detection.identified && detection.title && (
                  <button
                    type="button"
                    onClick={() => searchFor(`${detection.title ?? ""} ${detection.artist ?? ""}`)}
                    className="btn btn-outline btn-xs mt-2 w-full"
                  >
                    Find licensed match
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {notice && (
          <div className="mb-3 border border-line bg-surface px-2.5 py-2 text-[10px] text-ink">
            {notice}
          </div>
        )}
        {error && (
          <div className="mb-3 flex items-start gap-2 border border-danger/30 bg-danger/[0.06] px-2.5 py-2 text-[11px] text-danger">
            <AlertCircle size={13} className="mt-px shrink-0" />
            <span className="min-w-0 flex-1">{error}</span>
          </div>
        )}

        {loading && (tracks.length === 0 && sounds.length === 0) && (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="flex animate-pulse items-center gap-2">
                <div className="h-10 w-10 shrink-0 bg-subtle" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="h-2 w-4/5 bg-subtle" />
                  <div className="h-2 w-1/2 bg-subtle" />
                </div>
              </div>
            ))}
          </div>
        )}

        {view === "licensed" && !loading && tracks.length === 0 && !error && (
          <div className="py-12 text-center">
            <SearchX size={20} className="mx-auto mb-2 text-secondary" />
            <p className="text-[12px] font-semibold">No tracks right now</p>
            <p className="mt-1 text-[11px] text-secondary">
              Try another collection, a broader search, or refresh.
            </p>
          </div>
        )}

        {view === "viral" && !loading && sounds.length === 0 && !error && (
          <div className="py-10 text-center">
            <SearchX size={20} className="mx-auto mb-2 text-secondary" />
            <p className="text-[12px] font-semibold">
              {missingYouTube ? "YouTube chart needs a key" : "Feed unavailable"}
            </p>
            {missingYouTube ? (
              <p className="mx-auto mt-1 max-w-[220px] text-[11px] leading-relaxed text-secondary">
                Add a free <span className="font-mono text-ink">YOUTUBE_API_KEY</span> in{" "}
                <Link href="/settings" className="underline hover:text-ink">
                  Settings
                </Link>{" "}
                to load trending music videos.
              </p>
            ) : (
              <p className="mt-1 text-[11px] text-secondary">
                The public feed did not respond. Try Refresh or another region.
              </p>
            )}
          </div>
        )}

        {view === "licensed" && tracks.length > 0 && (
          <>
            {query && (
              <p className="mb-2 truncate text-[9px] text-secondary" title={query}>
                Results for “{query}”
              </p>
            )}
            {warnings.length > 0 && (
              <div className="mb-2 space-y-0.5">
                {warnings.map((warning) => (
                  <p key={warning} className="truncate text-[9px] text-mute" title={warning}>
                    · {warning}
                  </p>
                ))}
              </div>
            )}
            <div>
              {tracks.map((track) => {
                const preview = previewUrl(track);
                const owned = platformOwned(track);
                const peak = peakLabel(track);
                const meta = [
                  track.license,
                  formatDuration(track.duration) ?? "—",
                  track.popularity != null ? `PEAK ${track.popularity}` : null,
                  track.badge,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                <div key={track.id} className="group flex gap-2 border-b border-line/60 py-2 last:border-0">
                  <span className="w-4 shrink-0 pt-3 text-center font-mono text-[9px] text-mute">
                    {track.rank}
                  </span>
                  <button
                    type="button"
                    onClick={() => togglePreview(track.id, preview)}
                    disabled={!preview}
                    aria-label={
                      !preview
                        ? `Preview unavailable for ${track.title}`
                        : playingId === track.id
                          ? `Stop ${track.title}`
                          : `Preview ${track.title}`
                    }
                    title={preview ? "Preview track" : "Preview unavailable from this source"}
                    className="relative mt-0.5 h-10 w-10 shrink-0 overflow-hidden border border-line bg-subtle disabled:cursor-default"
                  >
                    {track.thumb ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={track.thumb} alt="" loading="lazy" className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-secondary">
                        <Music2 size={14} />
                      </span>
                    )}
                    {preview && (
                      <span className="absolute inset-0 flex items-center justify-center bg-black/60 opacity-0 transition-opacity group-hover:opacity-100">
                        {playingId === track.id ? <Pause size={12} /> : <Play size={12} />}
                      </span>
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-medium" title={track.title}>
                      {track.title}
                    </p>
                    <p className="truncate text-[10px] text-secondary" title={track.artist}>
                      {track.artist}
                    </p>
                    <p
                      className="mt-0.5 truncate text-[9px] text-mute"
                      title={`${track.license} · ${track.sourceLabel} · ${track.mood}${peak ? ` · peak ${peak}` : ""}`}
                    >
                      {meta}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end justify-center gap-1">
                    <button
                      type="button"
                      onClick={() => void addTrack(track)}
                      disabled={addingId !== null}
                      aria-label={`${owned ? "Extract" : "Add"} ${track.title} to audio lane`}
                      title={owned ? "Extract to A1 at the playhead" : "Add to A1 at the playhead"}
                      className="flex h-6 w-6 items-center justify-center border border-line bg-surface text-ink hover:bg-subtle disabled:opacity-50"
                    >
                      {addingId === track.id ? <Loader2 size={12} className="spin" /> : <Plus size={12} />}
                    </button>
                    <a
                      href={track.page}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={owned ? `Open ${track.title} on ${track.sourceLabel}` : `View license for ${track.title}`}
                      className="flex h-5 w-6 items-center justify-center text-mute hover:text-ink"
                    >
                      <ExternalLink size={10} />
                    </a>
                  </div>
                </div>
                );
              })}
            </div>
          </>
        )}

        {view === "viral" && sounds.length > 0 && (
          <>
            {warnings.length > 0 && (
              <div className="mb-2 space-y-0.5">
                {warnings.map((warning) => (
                  <p key={warning} className="truncate text-[9px] text-mute" title={warning}>
                    · {warning}
                  </p>
                ))}
              </div>
            )}
            <div>
              {sounds.map((sound) => {
                const plays = compact(sound.contextPlays);
                return (
                  <div key={sound.id} className="group border-b border-line/60 py-2 last:border-0">
                    <div className="flex gap-2">
                      <span className="w-4 shrink-0 pt-3 text-center font-mono text-[9px] text-mute">
                        {sound.rank}
                      </span>
                      <button
                        type="button"
                        onClick={() => togglePreview(sound.id, sound.previewUrl)}
                        disabled={!sound.previewUrl}
                        aria-label={
                          !sound.previewUrl
                            ? `Preview unavailable for ${sound.title}`
                            : playingId === sound.id
                              ? `Stop ${sound.title}`
                              : `Preview ${sound.title}`
                        }
                        title={sound.previewUrl ? "Preview sound" : "Preview unavailable from this source"}
                        className="relative mt-0.5 h-10 w-10 shrink-0 overflow-hidden border border-line bg-subtle disabled:cursor-default"
                      >
                        {sound.thumb ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={sound.thumb} alt="" loading="lazy" className="h-full w-full object-cover" />
                        ) : (
                          <span className="flex h-full w-full items-center justify-center text-secondary">
                            <Music2 size={14} />
                          </span>
                        )}
                        {sound.previewUrl && (
                          <span className="absolute inset-0 flex items-center justify-center bg-black/60 opacity-0 transition-opacity group-hover:opacity-100">
                            {playingId === sound.id ? <Pause size={12} /> : <Play size={12} />}
                          </span>
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11px] font-medium" title={sound.title}>
                          {sound.title}
                        </p>
                        <p className="truncate text-[10px] text-secondary" title={sound.artist}>
                          {sound.artist}
                        </p>
                        <p className="mt-0.5 truncate text-[9px] text-mute">
                          {platform === "tiktok" ? "TikTok" : "YouTube"}
                          {formatDuration(sound.duration) ? ` · ${formatDuration(sound.duration)}` : ""}
                          {plays ? ` · ${plays} video plays` : ""}
                        </p>
                      </div>
                      <a
                        href={sound.page}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open ${sound.title} on ${platform === "tiktok" ? "TikTok" : "YouTube"}`}
                        title="Open source"
                        className="flex h-6 w-6 shrink-0 items-center justify-center text-mute hover:text-ink"
                      >
                        <ExternalLink size={11} />
                      </a>
                    </div>
                    <div className="mt-1.5 pl-6">
                      <button
                        type="button"
                        onClick={() => findMatch(sound)}
                        className="btn btn-outline btn-xs w-full"
                        title="Search creator-safe music with a similar name"
                      >
                        Find licensed match
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      <div className="shrink-0 border-t border-line px-3 py-2 text-[9px] leading-relaxed text-secondary">
        {view === "licensed"
          ? ownedRows
            ? "Spotify tracks are platform-owned: extracting one takes a few seconds and using it is your responsibility — check each record before publishing."
            : "Tracks download to your device before editing. Check each license before publishing."
          : view === "viral"
            ? "Viral sounds are shown for discovery only. Their audio is licensed to the platform and is never imported into your project."
            : "Keys never touch Cue's server. Audio extraction is local; identified tracks are only suggestions."}
      </div>
    </div>
  );
}
