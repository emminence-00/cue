"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Music2,
  Pause,
  Play,
  Search,
  SearchX,
  Video,
  X,
} from "lucide-react";
import {
  ASSET_TABS,
  assetFileName,
  formatDuration,
  type AssetKind,
  type AssetResult,
  type AssetSourceId,
} from "@/lib/assets";

interface AssetSearchProps {
  onAdd: (files: File[]) => void | Promise<void>;
  /** Music downloads go straight to an audio lane instead of the video timeline. */
  onAddAudio?: (files: File[]) => void | Promise<void>;
  initialKind?: AssetKind;
}

interface SourceInfo {
  id: AssetSourceId;
  label: string;
  active: boolean;
}

const IDEAS: Record<AssetKind, string[]> = {
  video: ["city timelapse", "ocean waves", "nature drone"],
  image: ["mountains", "vintage camera", "abstract background"],
  sticker: ["cat sticker", "emoji", "retro icon"],
  audio: ["lofi", "ambient", "cinematic"],
};

function KindIcon({ kind, size = 18 }: { kind: AssetKind; size?: number }) {
  if (kind === "video") return <Video size={size} />;
  if (kind === "audio") return <Music2 size={size} />;
  return <ImageIcon size={size} />;
}

export default function AssetSearch({
  onAdd,
  onAddAudio,
  initialKind = "video",
}: AssetSearchProps) {
  const [kind, setKind] = useState<AssetKind>(initialKind);
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AssetResult[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [sourceLabel, setSourceLabel] = useState("");
  const [loading, setLoading] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [sources, setSources] = useState<SourceInfo[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef<AbortController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setKind(initialKind);
  }, [initialKind]);

  useEffect(() => {
    let alive = true;
    fetch("/api/assets/sources")
      .then((res) => (res.ok ? res.json() : Promise.resolve({ sources: [] })))
      .then((data: { sources?: SourceInfo[] }) => {
        if (alive) setSources(data.sources ?? []);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [input]);

  const runSearch = useCallback(
    async (q: string, k: AssetKind, offset: number, append: boolean) => {
      requestRef.current?.abort();
      const controller = new AbortController();
      requestRef.current = controller;
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams({ q, kind: k, offset: String(offset) });
        const res = await fetch(`/api/assets/search?${params}`, { signal: controller.signal });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Search failed.");
        setResults((prev) => (append ? [...prev, ...data.results] : data.results));
        setNextOffset(data.nextOffset ?? null);
        setSourceLabel(data.source ?? "");
        if (Array.isArray(data.warnings) && data.warnings.length > 0) {
          setError(data.warnings.join(" "));
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Search failed.");
        if (!append) setResults([]);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (query.length < 2) {
      requestRef.current?.abort();
      setResults([]);
      setNextOffset(null);
      setSourceLabel("");
      setError("");
      setLoading(false);
      return;
    }
    void runSearch(query, kind, 0, false);
    return () => requestRef.current?.abort();
  }, [query, kind, runSearch]);

  useEffect(
    () => () => {
      requestRef.current?.abort();
      audioRef.current?.pause();
    },
    [],
  );

  const addAsset = async (asset: AssetResult) => {
    if (addingId) return;
    setAddingId(asset.id);
    setError("");
    try {
      const params = new URLSearchParams({
        url: asset.url,
        name: asset.title,
        mime: asset.mime,
      });
      const res = await fetch(`/api/assets/download?${params}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "Could not download that asset.");
      }
      const blob = await res.blob();
      // Use the bytes' real type for the extension — some CDNs transcode PNG
      // stickers to JPEG even when the source URL ends in .png.
      const actualMime = blob.type || asset.mime;
      const file = new File([blob], assetFileName({ ...asset, mime: actualMime }), {
        type: actualMime,
      });
      const handler = asset.kind === "audio" && onAddAudio ? onAddAudio : onAdd;
      await handler([file]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add that asset.");
    } finally {
      setAddingId(null);
    }
  };

  const togglePreview = (asset: AssetResult) => {
    if (playingId === asset.id) {
      audioRef.current?.pause();
      audioRef.current = null;
      setPlayingId(null);
      return;
    }
    audioRef.current?.pause();
    const audio = new Audio(asset.url);
    audio.preload = "none";
    audio.onended = () => setPlayingId(null);
    audio.onerror = () => setPlayingId(null);
    void audio
      .play()
      .then(() => {
        audioRef.current = audio;
        setPlayingId(asset.id);
      })
      .catch(() => setPlayingId(null));
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setQuery(input.trim());
  };

  const activeSources = sources.filter((source) => source.active).map((source) => source.label);

  return (
    <div className="flex h-full min-h-0 flex-col bg-panel">
      <div className="shrink-0 border-b border-line px-3 pb-3 pt-3">
        <div className="mb-3 flex items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-ink text-onactive">
            <Search size={14} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold">Find assets</p>
            <p className="truncate text-[10px] text-secondary" title={activeSources.join(", ")}>
              {activeSources.length ? activeSources.join(" · ") : "Loading sources…"}
            </p>
          </div>
        </div>

        <form onSubmit={onSubmit}>
          <div className="relative">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-secondary"
            />
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Search videos, images, stickers, music…"
              aria-label="Search assets"
              className="field !h-9 !pl-8 !pr-8"
            />
            {input && (
              <button
                type="button"
                onClick={() => {
                  setInput("");
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-secondary hover:text-ink"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </form>

        <div className="segmented mt-2.5 flex w-full">
          {ASSET_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              data-active={kind === tab.id}
              onClick={() => setKind(tab.id)}
              className="flex-1"
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="editor-scroll min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {error && (
          <div className="mb-3 flex items-start gap-2 border border-danger/30 bg-danger/[0.06] px-2.5 py-2 text-[11px] text-danger">
            <AlertCircle size={13} className="mt-px shrink-0" />
            <span className="min-w-0 flex-1">{error}</span>
          </div>
        )}

        {query.length < 2 && (
          <div className="flex flex-col items-center px-1 pt-8 text-center">
            <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-[2px] border border-line bg-surface text-secondary">
              <KindIcon kind={kind} />
            </span>
            <p className="text-[13px] font-semibold">
              {kind === "audio" ? "Find a soundtrack" : "Find something to add"}
            </p>
            <p className="mt-1.5 text-[11px] leading-relaxed text-secondary">
              {kind === "audio"
                ? "Search Creative Commons music and audio. Preview it, then add it to an audio lane."
                : "Search free photos, footage, and stickers. Results download straight into your project — nothing you import is uploaded."}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-1.5">
              {IDEAS[kind].map((idea) => (
                <button
                  key={idea}
                  type="button"
                  onClick={() => setInput(idea)}
                  className="chip hover:border-ink hover:text-ink"
                >
                  {idea}
                </button>
              ))}
            </div>
          </div>
        )}

        {loading && results.length === 0 && (
          <div className="grid grid-cols-2 gap-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="media-tile animate-pulse">
                <div className="aspect-video bg-subtle" />
                <div className="space-y-1.5 p-1.5">
                  <div className="h-2 w-4/5 rounded bg-subtle" />
                  <div className="h-2 w-1/2 rounded bg-subtle" />
                </div>
              </div>
            ))}
          </div>
        )}

        {!loading && query.length >= 2 && results.length === 0 && !error && (
          <div className="py-12 text-center">
            <SearchX size={20} className="mx-auto mb-2 text-secondary" />
            <p className="text-[12px] font-semibold">No matches</p>
            <p className="mt-1 text-[11px] text-secondary">Try a broader word or another tab.</p>
          </div>
        )}

        {results.length > 0 && (
          <>
            {sourceLabel && (
              <p className="mb-2 truncate text-[9px] text-secondary" title={sourceLabel}>
                Sources: {sourceLabel}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              {results.map((asset) => {
                const duration = formatDuration(asset.duration);
                return (
                  <div key={asset.id} className="media-tile group overflow-hidden">
                    <button
                      type="button"
                      onClick={() => void addAsset(asset)}
                      disabled={addingId !== null}
                      title={`Add ${asset.title} to the project`}
                      className="block w-full text-left disabled:opacity-60"
                    >
                      <span className="relative block aspect-video overflow-hidden bg-subtle">
                        {asset.thumb ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={asset.thumb}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                          />
                        ) : (
                          <span className="flex h-full w-full items-center justify-center text-secondary">
                            <KindIcon kind={asset.kind} />
                          </span>
                        )}
                        <span className="absolute bottom-1 left-1 chip !h-5 !bg-surface/90 !px-1.5 !text-[9px]">
                          {asset.kind === "video"
                            ? "Video"
                            : asset.kind === "sticker"
                              ? "Sticker"
                              : asset.kind === "audio"
                                ? "Music"
                                : "Image"}
                        </span>
                        {duration && (
                          <span className="absolute bottom-1 right-1 bg-black/75 px-1 font-mono text-[9px] text-white">
                            {duration}
                          </span>
                        )}
                        {addingId === asset.id && (
                          <span className="absolute inset-0 flex items-center justify-center bg-ink/40">
                            <Loader2 size={18} className="spin text-onactive" />
                          </span>
                        )}
                      </span>
                      <span className="block p-1.5">
                        <span className="block truncate text-[11px] font-medium" title={asset.title}>
                          {asset.title}
                        </span>
                        <span
                          className="block truncate text-[9px] text-secondary"
                          title={`${asset.credit} · ${asset.license}`}
                        >
                          {asset.license} · {asset.credit}
                        </span>
                      </span>
                    </button>
                    <div className="absolute right-1 top-1 flex items-center gap-1">
                      {asset.kind === "audio" && (
                        <button
                          type="button"
                          onClick={() => togglePreview(asset)}
                          aria-label={playingId === asset.id ? "Stop preview" : "Preview audio"}
                          title={playingId === asset.id ? "Stop preview" : "Preview audio"}
                          className="flex h-6 w-6 items-center justify-center bg-black/70 text-white hover:bg-black"
                        >
                          {playingId === asset.id ? <Pause size={11} /> : <Play size={11} />}
                        </button>
                      )}
                      <a
                        href={asset.page}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="View source and license"
                        title={`View source: ${asset.sourceLabel}`}
                        className="flex h-6 w-6 items-center justify-center bg-black/70 text-white hover:bg-black"
                      >
                        <ExternalLink size={11} />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {nextOffset !== null && (
          <button
            type="button"
            onClick={() => void runSearch(query, kind, nextOffset, true)}
            disabled={loading}
            className="btn btn-outline btn-xs mt-3 w-full"
          >
            {loading ? <Loader2 size={12} className="spin" /> : null}
            Load more
          </button>
        )}
      </div>

      {results.length > 0 && (
        <div className="shrink-0 border-t border-line px-3 py-2 text-[9px] leading-relaxed text-secondary">
          Media downloads to your device before editing. Check each license before publishing.
        </div>
      )}
    </div>
  );
}
