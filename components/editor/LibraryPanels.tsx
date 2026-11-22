"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AudioLines,
  FileAudio,
  Film,
  Image as ImageIcon,
  Plus,
  Search,
  Trash2,
  Type,
  Upload,
} from "lucide-react";
import { fmtTime, uid, type QClip } from "@/lib/quick";
import { FILTERS, type FilterPreset } from "@/lib/editor/presets";
import { EFFECTS, TRANSITIONS, type ClipEffect, type EffectType, type TransitionType } from "@/lib/editor/effects";
import { makeStickerElement, makeTextElement } from "@/lib/editor/factories";
import type { EditorAction, EditorElement, EditorCore } from "@/lib/editor/types";
import type { ToolSection } from "./Sidebar";
import { Segmented, Section } from "./ui";

const STICKERS = ["★", "♥", "✦", "→", "●", "▲", "✕", "◆", "☺", "↗", "⌁", "✓"];

type ClipCategory = "all" | "video" | "image" | "audio";

export function MediaLibraryPanel({
  section,
  core,
  onOpenPicker,
  onFindMusic,
  onImport,
  onAddToTimeline,
  onAddAudioLayer,
  onAddOverlay,
  onRemoveClip,
  onPreviewClip,
  previewClipId,
}: {
  section: "media" | "audio";
  core: EditorCore;
  onOpenPicker: (accept: "all" | "audio") => void;
  onFindMusic: () => void;
  onImport: (files: FileList | File[]) => void;
  onAddToTimeline: (clipId: string) => void;
  onAddAudioLayer: (clipId: string) => void;
  onAddOverlay: (clipId: string) => void;
  onRemoveClip: (clipId: string) => void;
  onPreviewClip: (clipId: string) => void;
  previewClipId: string | null;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<ClipCategory>("all");
  const [dropActive, setDropActive] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const marqueeRef = useRef<{ x1: number; y1: number; additive: boolean } | null>(null);
  const anchorRef = useRef<string | null>(null);

  const audioOnly = section === "audio";
  const clips = useMemo(() => {
    const q = query.trim().toLowerCase();
    return core.clips.filter((clip) => {
      if (audioOnly && clip.kind !== "audio") return false;
      if (!audioOnly && category !== "all" && clip.kind !== category) return false;
      return !q || clip.name.toLowerCase().includes(q);
    });
  }, [core.clips, query, category, audioOnly]);

  const counts = {
    all: core.clips.length,
    video: core.clips.filter((c) => c.kind === "video").length,
    image: core.clips.filter((c) => c.kind === "image").length,
    audio: core.clips.filter((c) => c.kind === "audio").length,
  };

  const selectClip = (id: string, additive: boolean, range: boolean) => {
    if (range && anchorRef.current) {
      const anchor = clips.findIndex((clip) => clip.id === anchorRef.current);
      const target = clips.findIndex((clip) => clip.id === id);
      if (anchor >= 0 && target >= 0) {
        const [from, to] = anchor < target ? [anchor, target] : [target, anchor];
        setSelectedIds(clips.slice(from, to + 1).map((clip) => clip.id));
        return;
      }
    }
    if (!additive) {
      anchorRef.current = id;
      setSelectedIds([id]);
      return;
    }
    anchorRef.current = id;
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  };

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const active = marqueeRef.current;
      if (!active) return;
      setMarquee({ x1: active.x1, y1: active.y1, x2: e.clientX, y2: e.clientY });
    };
    const end = (e: PointerEvent) => {
      const active = marqueeRef.current;
      if (!active) return;
      marqueeRef.current = null;
      setMarquee(null);
      if (Math.abs(e.clientX - active.x1) < 4 && Math.abs(e.clientY - active.y1) < 4) return;
      const left = Math.min(active.x1, e.clientX);
      const right = Math.max(active.x1, e.clientX);
      const top = Math.min(active.y1, e.clientY);
      const bottom = Math.max(active.y1, e.clientY);
      const ids = clips
        .filter((clip) => {
          const node = gridRef.current?.querySelector<HTMLElement>(`[data-clip-id="${clip.id}"]`);
          const rect = node?.getBoundingClientRect();
          return Boolean(rect && rect.right >= left && rect.left <= right && rect.bottom >= top && rect.top <= bottom);
        })
        .map((clip) => clip.id);
      setSelectedIds((current) => (active.additive ? [...new Set([...current, ...ids])] : ids));
      anchorRef.current = ids[0] ?? null;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
    };
  }, [clips]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-line px-3">
        <span className="text-[11px] font-semibold">{audioOnly ? "Audio" : "Media"}</span>
        <span className="font-mono text-[10px] text-secondary">{clips.length}</span>
      </div>

      <div className="media-controls space-y-2 border-b border-line p-2">
        <div className="relative">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-secondary" />
          <input
            className="field !h-8 !pl-8"
            placeholder={audioOnly ? "Search audio…" : "Search media…"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search media"
          />
        </div>
        {!audioOnly && (
          <Segmented<ClipCategory>
            label="Media category"
            value={category}
            onChange={setCategory}
            options={[
              { value: "all", label: `All ${counts.all}` },
              { value: "video", label: "Video" },
              { value: "image", label: "Photos" },
              { value: "audio", label: "Audio" },
            ]}
          />
        )}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onOpenPicker(audioOnly ? "audio" : "all")}
            className="btn btn-outline !min-h-7 !px-2 !text-[11px]"
          >
            <Upload size={12} />
            Import
          </button>
          <button
            type="button"
            onClick={onFindMusic}
            className="btn btn-outline !min-h-7 !px-2 !text-[11px]"
            title="Search free Creative Commons music and add it to an audio lane"
          >
            <Search size={12} />
            Find
          </button>
        </div>
        {!audioOnly && (
          <p className="media-tip text-[10px] leading-relaxed text-secondary">
            Click to select, Shift-click for a range, or drag across tiles to select several.
            Drop them on a lane together.
          </p>
        )}
      </div>

      <div
        className={`editor-scroll min-h-0 flex-1 overflow-y-auto p-2 ${dropActive ? "bg-subtle" : ""}`}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
            setDropActive(true);
          }
        }}
        onDragLeave={() => setDropActive(false)}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          setDropActive(false);
          onImport(e.dataTransfer.files);
        }}
      >
        {clips.length === 0 ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center px-4 text-center">
            <span className="mb-3 flex h-10 w-10 items-center justify-center border border-line bg-surface text-secondary">
              {audioOnly ? <AudioLines size={18} /> : <Film size={18} />}
            </span>
            <p className="text-[12px] font-semibold">
              {query ? "No matching media" : audioOnly ? "No audio yet" : "Your library is empty"}
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-secondary">
              {query
                ? "Try a different search."
                : "Drop files here, or use the import button above. Everything stays on this device."}
            </p>
          </div>
        ) : (
          <div
            ref={gridRef}
            className="grid grid-cols-2 gap-1.5"
            onPointerDown={(e) => {
              if (e.button !== 0 || e.target !== e.currentTarget) return;
              // Starting on a gap between tiles begins a drag-select rectangle.
              marqueeRef.current = {
                x1: e.clientX,
                y1: e.clientY,
                additive: e.shiftKey || e.metaKey || e.ctrlKey,
              };
              setMarquee({ x1: e.clientX, y1: e.clientY, x2: e.clientX, y2: e.clientY });
            }}
          >
            {clips.map((clip) => (
              <MediaTile
                key={clip.id}
                clip={clip}
                selected={previewClipId === clip.id || selectedIds.includes(clip.id)}
                selectedIds={selectedIds}
                onSelect={(additive, range) => selectClip(clip.id, additive, range)}
                onAdd={() => (clip.kind === "audio" ? onAddAudioLayer(clip.id) : onAddToTimeline(clip.id))}
                onAddOverlay={() => onAddOverlay(clip.id)}
                onRemove={() => onRemoveClip(clip.id)}
                onPreview={() => onPreviewClip(clip.id)}
              />
            ))}
          </div>
        )}
      </div>
      {marquee && (
        <div
          className="pointer-events-none fixed z-[90] border border-ink bg-ink/10"
          style={{
            left: Math.min(marquee.x1, marquee.x2),
            top: Math.min(marquee.y1, marquee.y2),
            width: Math.abs(marquee.x2 - marquee.x1),
            height: Math.abs(marquee.y2 - marquee.y1),
          }}
          aria-hidden
        />
      )}
    </div>
  );
}

function MediaTile({
  clip,
  selected,
  selectedIds,
  onSelect,
  onAdd,
  onAddOverlay,
  onRemove,
  onPreview,
}: {
  clip: QClip;
  selected: boolean;
  selectedIds: string[];
  onSelect: (additive: boolean, range: boolean) => void;
  onAdd: () => void;
  onAddOverlay: () => void;
  onRemove: () => void;
  onPreview: () => void;
}) {
  const visual =
    clip.thumb || clip.kind === "image" ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={clip.thumb || clip.url}
        alt=""
        className="h-full w-full object-cover"
        draggable={false}
      />
    ) : clip.kind === "audio" ? (
      <span className="flex h-full w-full items-center justify-center bg-panel text-secondary">
        <AudioLines size={20} strokeWidth={1.5} />
      </span>
    ) : (
      <span className="flex h-full w-full items-center justify-center bg-panel text-secondary">
        <Film size={20} strokeWidth={1.5} />
      </span>
    );

  return (
    <div
      className="media-tile group"
      data-clip-id={clip.id}
      data-selected={selected}
      draggable
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        onSelect(e.metaKey || e.ctrlKey, e.shiftKey);
      }}
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-cue-clip", clip.id);
        if (selectedIds.includes(clip.id) && selectedIds.length > 1) {
          e.dataTransfer.setData("application/x-cue-clips", JSON.stringify(selectedIds));
        }
        e.dataTransfer.setData("text/plain", clip.name);
        e.dataTransfer.effectAllowed = "copy";
      }}
      onDoubleClick={onPreview}
      title={`${clip.name} — click to select, Shift-click for a range, drag to a timeline lane`}
    >
      <div
        className="relative aspect-[16/10] cursor-pointer overflow-hidden bg-subtle"
        onDoubleClick={onPreview}
      >
        {visual}
        <span className="absolute bottom-1 left-1 rounded-sm bg-black/70 px-1 font-mono text-[10px] text-[#f5f5f5]">
          {fmtTime(clip.duration)}
        </span>
        <span className="absolute right-1 top-1 rounded-sm bg-black/70 px-1 text-[10px] uppercase text-[#f5f5f5]">
          {clip.kind === "image" ? "img" : clip.kind === "audio" ? "aud" : "vid"}
        </span>
      </div>
      <div className="flex items-center gap-1 px-1.5 py-1.5">
        <span className="min-w-0 flex-1 truncate text-[10px]" title={clip.name}>
          {clip.name}
        </span>
        <button
          type="button"
          title={clip.kind === "audio" ? "Add to audio lane" : "Add to timeline"}
          aria-label={clip.kind === "audio" ? "Add to audio lane" : "Add to timeline"}
          onClick={onAdd}
          className="icon-btn"
        >
          <Plus size={12} />
        </button>
      </div>
      <div className="absolute right-1 top-1 hidden gap-1 group-hover:flex group-focus-within:flex">
        {clip.kind !== "audio" && (
          <button
            type="button"
            title="Add as overlay"
            aria-label="Add as overlay"
            onClick={onAddOverlay}
            className="flex h-5 w-5 items-center justify-center rounded-sm border border-line bg-surface/95 text-ink hover:bg-subtle"
          >
            <ImageIcon size={11} />
          </button>
        )}
        <button
          type="button"
          title="Remove from library"
          aria-label="Remove from library"
          onClick={onRemove}
          className="flex h-5 w-5 items-center justify-center rounded-sm border border-line bg-surface/95 text-ink hover:bg-subtle hover:!text-danger"
        >
          <Trash2 size={11} />
        </button>
      </div>
    </div>
  );
}

export function TextToolsPanel({
  section,
  core,
  onAddElement,
  onSelectElement,
  onRemoveElement,
}: {
  section: "text" | "stickers" | "captions";
  core: EditorCore;
  onAddElement: (element: EditorElement) => void;
  onSelectElement: (id: string) => void;
  onRemoveElement: (id: string) => void;
}) {
  const [text, setText] = useState("Your text here");
  const [variant, setVariant] = useState<"title" | "subtitle" | "lower" | "caption">("title");
  const textElements = core.elements.filter((e) => e.kind === "text" || e.kind === "caption");

  return (
    <div className="editor-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="panel-heading sticky top-0 z-10 bg-panel">
        <span>{section === "text" ? "Text" : section === "stickers" ? "Stickers" : "Captions"}</span>
        <span className="font-mono text-[10px] font-normal text-secondary">
          {section === "stickers" ? STICKERS.length : textElements.length}
        </span>
      </div>

      {section === "text" && (
        <>
          <Section title="Create text" defaultOpen>
            <textarea
              className="field !min-h-[62px]"
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label="Text content"
              placeholder="Type your text…"
            />
            <div className="flex flex-wrap gap-1.5">
              {(["title", "subtitle", "lower", "caption"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setVariant(v)}
                  className={`chip ${variant === v ? "!border-ink !text-ink" : ""}`}
                  aria-pressed={variant === v}
                >
                  {v === "lower" ? "Lower third" : v[0].toUpperCase() + v.slice(1)}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-primary w-full"
              onClick={() => onAddElement(makeTextElement(text || "Your text here", core.playhead, variant))}
            >
              <Plus size={13} /> Add text at playhead
            </button>
          </Section>
          <Section title="Presets" defaultOpen>
            <div className="grid grid-cols-2 gap-2">
              {(["title", "subtitle", "lower", "caption"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => onAddElement(makeTextElement(v === "title" ? "BIG TITLE" : "Your text", core.playhead, v))}
                  className="flex h-14 items-center justify-center border border-line bg-surface text-[12px] font-semibold transition-colors hover:border-ink"
                >
                  {v === "title" ? "Title" : v === "subtitle" ? "Subtitle" : v === "lower" ? "Lower third" : "Caption"}
                </button>
              ))}
            </div>
          </Section>
        </>
      )}

      {section === "stickers" && (
        <Section title="Glyph stickers" defaultOpen>
          <p className="text-[11px] leading-relaxed text-secondary">
            Click a sticker to place it on the preview at the playhead. Drag it in the timeline to time it.
          </p>
          <div className="grid grid-cols-4 gap-2">
            {STICKERS.map((glyph) => (
              <button
                key={glyph}
                type="button"
                onClick={() => onAddElement(makeStickerElement(glyph, core.playhead))}
                className="flex aspect-square items-center justify-center border border-line bg-surface text-[24px] text-ink transition-colors hover:border-ink hover:bg-subtle"
                aria-label={`Add sticker ${glyph}`}
                title={`Add ${glyph}`}
              >
                {glyph}
              </button>
            ))}
          </div>
        </Section>
      )}

      {section === "captions" && (
        <Section title="Manual caption" defaultOpen>
          <p className="text-[11px] leading-relaxed text-secondary">
            Captions are text elements with a background. Add one, then set its timing and style in Properties.
          </p>
          <textarea
            className="field !min-h-[70px]"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="Caption text"
          />
          <button
            type="button"
            className="btn btn-primary w-full"
            onClick={() => onAddElement(makeTextElement(text || "Caption", core.playhead, "caption"))}
          >
            <Plus size={13} /> Add caption
          </button>
        </Section>
      )}

      <Section title="On canvas" defaultOpen={section !== "text"}>
        {textElements.length === 0 ? (
          <p className="py-3 text-[11px] text-secondary">No text on the canvas yet.</p>
        ) : (
          <div className="space-y-1">
            {textElements.map((el) => (
              <div key={el.id} className="flex items-center gap-1.5 border border-line bg-surface px-2 py-1.5">
                <Type size={12} className="shrink-0 text-secondary" />
                <button
                  type="button"
                  onClick={() => onSelectElement(el.id)}
                  className="min-w-0 flex-1 truncate text-left text-[11px] hover:underline"
                  title={el.text}
                >
                  {el.text || el.label}
                </button>
                <span className="font-mono text-[10px] text-secondary">{el.duration.toFixed(1)}s</span>
                <button
                  type="button"
                  title="Delete element"
                  aria-label="Delete element"
                  onClick={() => onRemoveElement(el.id)}
                  className="icon-btn hover:!text-danger"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}

export function LookToolsPanel({
  section,
  core,
  onAction,
  onFilter,
  onFade,
}: {
  section: "effects" | "transitions" | "filters";
  core: EditorCore;
  onAction: (action: EditorAction) => void;
  onFilter: (preset: FilterPreset) => void;
  onFade: (which: "in" | "out" | "reset", seconds: number) => void;
}) {
  const [fadeSeconds, setFadeSeconds] = useState(0.5);
  const [view, setView] = useState<"effects" | "transitions" | "filters">(section);
  useEffect(() => setView(section), [section]);
  const segment = core.segments.find((s) => s.id === core.selectedId);
  const element = core.elements.find((e) => e.id === core.selectedElementId);
  const audio = core.audioLayers.find((a) => a.id === core.selectedAudioId);
  const targetId = segment?.id ?? element?.id ?? audio?.id ?? null;
  const effects: ClipEffect[] = segment?.fx?.effects ?? element?.effects ?? audio?.effects ?? [];
  const hasTarget = Boolean(targetId);
  const currentFilter = segment?.fx?.filter ?? element?.filter ?? "none";
  const segmentIndex = core.segments.findIndex((s) => s.id === core.selectedId);
  const transition = core.transitions.find((t) => t.toId === core.selectedId) ?? null;

  const setEffects = (next: ClipEffect[]) => {
    if (targetId) onAction({ type: "setEffects", targetId, effects: next });
  };
  const patchEffect = (id: string, patch: Partial<ClipEffect>) =>
    setEffects(effects.map((effect) => (effect.id === id ? { ...effect, ...patch } : effect)));
  const addEffect = (type: EffectType) => {
    setEffects([
      ...effects,
      { id: uid("fx"), type, enabled: true, intensity: type === "blur" || type === "pixelate" ? 0.3 : 0.5, params: {} },
    ]);
  };
  const applyTransition = (type: TransitionType) => {
    if (!core.selectedId) return;
    onAction({
      type: "addTransition",
      transition: transition
        ? { ...transition, type, duration: fadeSeconds }
        : {
            id: uid("tr"),
            fromId: segmentIndex > 0 ? core.segments[segmentIndex - 1].id : null,
            toId: core.selectedId,
            type,
            duration: fadeSeconds,
            params: {},
          },
    });
  };

  return (
    <div className="editor-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="panel-heading sticky top-0 z-10 bg-panel">
        <span>{view === "filters" ? "Filters" : view === "effects" ? "Effects" : "Transitions"}</span>
      </div>
      <div className="border-b border-line px-3 py-2">
        <Segmented
          label="Look tools"
          value={view}
          onChange={setView}
          options={[
            { value: "effects", label: "Effects" },
            { value: "transitions", label: "Transitions" },
            { value: "filters", label: "Filters" },
          ]}
        />
      </div>

      {!hasTarget && (
        <p className="border-b border-line px-3 py-2.5 text-[11px] leading-relaxed text-secondary">
          Select a clip or element in the timeline to apply {view === "filters" ? "a filter" : "an effect"}.
        </p>
      )}

      {view === "filters" && (
        <Section title="Colour grade" defaultOpen>
          <div className="grid grid-cols-2 gap-2">
            {FILTERS.map((filter) => (
              <button
                key={filter.id}
                type="button"
                disabled={!hasTarget}
                onClick={() => onFilter(filter.id)}
                className={`border bg-surface p-1.5 text-left transition-colors hover:border-ink disabled:opacity-40 ${
                  currentFilter === filter.id ? "border-ink" : "border-line"
                }`}
              >
                <span
                  className="mb-1.5 block h-10 w-full border border-line"
                  style={{
                    filter: filter.css,
                    backgroundColor: "#d4d4d4",
                    boxShadow: "inset -18px 0 0 #737373",
                  }}
                />
                <span className="block text-[10px] font-medium">{filter.name}</span>
              </button>
            ))}
          </div>
          {core.selectedId && core.multiSelectedIds.length > 1 && (
            <button
              type="button"
              className="btn btn-outline w-full"
              onClick={() => onAction({ type: "applyFXToSelection", patch: { filter: currentFilter } })}
            >
              Apply {currentFilter === "none" ? "no grade" : currentFilter} to {core.multiSelectedIds.length} clips
            </button>
          )}
        </Section>
      )}

      {view === "effects" && (
        <>
          <Section title="Fades" defaultOpen>
            <label className="block">
              <span className="mb-1.5 flex justify-between text-[11px] text-secondary">
                <span>Duration</span>
                <span className="font-mono text-ink">{fadeSeconds.toFixed(1)}s</span>
              </span>
              <input
                type="range"
                min={0.1}
                max={2}
                step={0.1}
                value={fadeSeconds}
                onChange={(e) => setFadeSeconds(Number(e.target.value))}
                aria-label="Fade duration"
              />
            </label>
            <button type="button" className="btn btn-outline w-full" disabled={!hasTarget} onClick={() => onFade("in", fadeSeconds)}>
              Fade in
            </button>
            <button type="button" className="btn btn-outline w-full" disabled={!hasTarget} onClick={() => onFade("out", fadeSeconds)}>
              Fade out
            </button>
            <button type="button" className="btn btn-quiet w-full" disabled={!hasTarget} onClick={() => onFade("reset", 0)}>
              Reset fades
            </button>
          </Section>
          <Section title={`Effect stack${effects.length ? ` · ${effects.length}` : ""}`} defaultOpen={effects.length > 0}>
            <div className="grid grid-cols-2 gap-1" role="group" aria-label="Add effect">
              {EFFECTS.map((effect) => (
                <button
                  key={effect.id}
                  type="button"
                  disabled={!hasTarget}
                  title={effect.description}
                  className="chip !justify-start !text-[10px] disabled:opacity-40"
                  onClick={() => addEffect(effect.id)}
                >
                  + {effect.label}
                </button>
              ))}
            </div>
            {effects.map((effect) => (
              <div key={effect.id} className="border border-line bg-surface p-2">
                <div className="flex items-center gap-1.5">
                  <span className="flex-1 truncate text-[10px] font-medium capitalize">{effect.type}</span>
                  <button
                    type="button"
                    className="btn btn-outline btn-xs !px-1.5"
                    aria-pressed={effect.enabled}
                    onClick={() => patchEffect(effect.id, { enabled: !effect.enabled })}
                  >
                    {effect.enabled ? "On" : "Off"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-xs !px-1.5 !text-danger"
                    aria-label={`Remove ${effect.type}`}
                    onClick={() => setEffects(effects.filter((item) => item.id !== effect.id))}
                  >
                    <Trash2 size={10} />
                  </button>
                </div>
                <label className="mt-1.5 block">
                  <span className="mb-1 flex justify-between font-mono text-[10px] text-secondary">
                    <span>Intensity</span>
                    <span>{Math.round(effect.intensity * 100)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={effect.intensity}
                    disabled={!effect.enabled}
                    aria-label={`${effect.type} intensity`}
                    onChange={(e) => patchEffect(effect.id, { intensity: Number(e.target.value) })}
                  />
                </label>
              </div>
            ))}
          </Section>
        </>
      )}

      {view === "transitions" && (
        <>
          <Section title="Between clips" defaultOpen>
            <p className="text-[11px] leading-relaxed text-secondary">
              Choose a transition for the selected clip&apos;s incoming edge. Opacity fades remain available for simple cuts.
            </p>
            <label className="block">
              <span className="mb-1.5 flex justify-between text-[11px] text-secondary">
                <span>Length</span>
                <span className="font-mono text-ink">{fadeSeconds.toFixed(1)}s</span>
              </span>
              <input
                type="range"
                min={0.1}
                max={2}
                step={0.1}
                value={fadeSeconds}
                onChange={(e) => setFadeSeconds(Number(e.target.value))}
                aria-label="Transition length"
              />
            </label>
            <div className="grid grid-cols-4 gap-1" role="group" aria-label="Choose transition">
              {TRANSITIONS.map((kind) => (
                <button
                  key={kind.id}
                  type="button"
                  disabled={!core.selectedId}
                  aria-pressed={transition?.type === kind.id}
                  className={`chip !justify-center !px-0 !text-[10px] disabled:opacity-40 ${
                    transition?.type === kind.id ? "!border-ink !text-ink" : ""
                  }`}
                  onClick={() => applyTransition(kind.id)}
                >
                  {kind.label}
                </button>
              ))}
            </div>
            {transition && (
              <button
                type="button"
                className="btn btn-outline w-full !text-danger"
                onClick={() => onAction({ type: "removeTransition", id: transition.id })}
              >
                <Trash2 size={11} /> Remove transition
              </button>
            )}
            <button type="button" className="btn btn-outline w-full" disabled={!hasTarget} onClick={() => onFade("in", fadeSeconds)}>
              Fade in at edge
            </button>
            <button type="button" className="btn btn-outline w-full" disabled={!hasTarget} onClick={() => onFade("out", fadeSeconds)}>
              Fade out at edge
            </button>
          </Section>
          <Section title="Selection" defaultOpen>
            {core.selectedId ? (
              <p className="flex items-center gap-2 text-[11px] text-secondary">
                <Film size={12} /> clip selected
              </p>
            ) : core.selectedElementId ? (
              <p className="flex items-center gap-2 text-[11px] text-secondary">
                <Type size={12} /> element selected
              </p>
            ) : (
              <p className="text-[11px] text-secondary">Nothing selected.</p>
            )}
          </Section>
        </>
      )}
    </div>
  );
}

export function MediaSummary({ clips }: { clips: QClip[] }) {
  const video = clips.filter((c) => c.kind === "video").length;
  const image = clips.filter((c) => c.kind === "image").length;
  const audio = clips.filter((c) => c.kind === "audio").length;
  return (
    <div className="flex items-center gap-3 px-3 py-2 font-mono text-[10px] text-secondary">
      <span className="flex items-center gap-1"><Film size={10} /> {video}</span>
      <span className="flex items-center gap-1"><ImageIcon size={10} /> {image}</span>
      <span className="flex items-center gap-1"><FileAudio size={10} /> {audio}</span>
    </div>
  );
}
