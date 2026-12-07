"use client";

import { useCallback, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Copy,
  Crop,
  Film,
  Layers,
  Music2,
  PanelRight,
  Scissors,
  Snowflake,
  Trash2,
  Type,
  Volume2,
} from "lucide-react";
import { canvasPreset, canvasSize, fmtTime, type TimelineItem } from "@/lib/quick";
import { projectDuration } from "@/lib/editor/duration";
import { FILTERS, type FilterPreset } from "@/lib/editor/presets";
import type {
  AudioLayer,
  EditorAction,
  EditorCore,
  EditorElement,
  SegmentFX,
} from "@/lib/editor/types";
import { IconButton, NumberRow, Section, Segmented, SliderRow } from "./ui";
import { EffectsSection, CounterSection, KeyframesSection, TransitionSection, FlagsSection } from "./PropertiesExtras";

function frameLabel(core: EditorCore): string {
  const frame = canvasSize(core.aspect, core.customWidth, core.customHeight);
  return `${canvasPreset(core.aspect).label} · ${frame.w}×${frame.h}`;
}

interface Props {
  core: EditorCore;
  item: TimelineItem | null;
  clipName: string;
  clipDuration: number;
  onSegmentFX: (patch: Partial<SegmentFX>) => void;
  onTrimSegment: (patch: { in?: number; out?: number }) => void;
  onElementPatch: (patch: Partial<EditorElement>) => void;
  onElementLayer: (dir: -1 | 1) => void;
  onDuplicateElement: () => void;
  onAudioPatch: (patch: Partial<AudioLayer>) => void;
  onDelete: () => void;
  onSplit: () => void;
  onDuplicate: () => void;
  onToggleTrack: () => void;
  /** Direct reducer access for advanced interactions (effects, keyframes, etc.). */
  onAction: (action: EditorAction) => void;
  onSeek: (time: number) => void;
  onDetectBeats: (clipId: string) => void;
  onExtractAudio: (segmentId: string) => void;
  /** Shown only in the docked desktop panel; the mobile tab has no drawer to close. */
  onCollapse?: () => void;
}

const pct = (n: number) => `${Math.round(n * 100)}%`;

const ALIGNMENTS: { label: string; title: string; patch: Partial<EditorElement> }[] = [
  { label: "L", title: "Align left", patch: { x: 0.12 } },
  { label: "LC", title: "Align left centre", patch: { x: 0.31 } },
  { label: "C", title: "Centre horizontally", patch: { x: 0.5 } },
  { label: "RC", title: "Align right centre", patch: { x: 0.69 } },
  { label: "R", title: "Align right", patch: { x: 0.88 } },
  { label: "T", title: "Align top", patch: { y: 0.12 } },
  { label: "MC", title: "Centre vertically", patch: { y: 0.5 } },
  { label: "B", title: "Align bottom", patch: { y: 0.88 } },
];

export default function PropertiesPanel({
  core,
  item,
  clipName,
  clipDuration,
  onSegmentFX,
  onTrimSegment,
  onElementPatch,
  onElementLayer,
  onDuplicateElement,
  onAudioPatch,
  onDelete,
  onSplit,
  onDuplicate,
  onToggleTrack,
  onAction,
  onSeek,
  onDetectBeats,
  onExtractAudio,
  onCollapse,
}: Props) {
  const segment = core.segments.find((s) => s.id === core.selectedId) ?? null;
  const element = core.elements.find((e) => e.id === core.selectedElementId) ?? null;
  const audio = core.audioLayers.find((a) => a.id === core.selectedAudioId) ?? null;
  const multi = core.multiSelectedIds.length > 1;
  /** When on, clip adjustments apply to every clip on the main timeline —
   *  the "edit the whole video together" switch. */
  const [applyAll, setApplyAll] = useState(false);
  const allSegments = core.segments.length > 1;
  const patchClip = useCallback(
    (patch: Partial<SegmentFX>) => {
      if (!applyAll || !allSegments) {
        onSegmentFX(patch);
        return;
      }
      onAction({
        type: "batch",
        actions: core.segments.map((s) => ({ type: "segmentFX" as const, id: s.id, patch })),
      });
    },
    [applyAll, allSegments, core.segments, onAction, onSegmentFX],
  );

  let body: React.ReactNode;
  if (multi) {
    body = (
      <div className="p-3">
        <div className="border border-line bg-surface p-3">
          <p className="text-[13px] font-semibold">{core.multiSelectedIds.length} layers selected</p>
          <p className="mt-1 text-[11px] leading-relaxed text-secondary">
            Delete removes every selected clip, element and audio layer. Click one to edit its properties.
          </p>
          <button type="button" className="btn btn-outline mt-3 w-full !text-danger" onClick={onDelete}>
            <Trash2 size={12} /> Delete selection
          </button>
        </div>
      </div>
    );
  } else if (segment && item) {
    const fx = segment.fx ?? {};
    body = (
      <>
        {allSegments && (
          <div className="border-b border-line px-3 py-2">
            <button
              type="button"
              className={`chip w-full !justify-center !text-[10px] ${applyAll ? "!border-ink !text-ink" : ""}`}
              aria-pressed={applyAll}
              onClick={() => setApplyAll((current) => !current)}
              title="Apply filter, grade, transform, audio and fade changes to every clip on the timeline"
            >
              <Layers size={11} /> {applyAll ? "Editing all clips" : "Edit this clip only"}
            </button>
          </div>
        )}
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
          <span className="flex h-7 w-7 items-center justify-center border border-line bg-surface">
            <Film size={13} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12px] font-semibold" title={clipName}>{clipName}</p>
            <p className="font-mono text-[10px] text-secondary">
              clip {item.index + 1} · {fmtTime(item.duration)} · in {fmtTime(segment.in)}
            </p>
          </div>
          <IconButton icon={<Copy size={13} />} label="Duplicate clip" onClick={onDuplicate} />
          <IconButton icon={<Trash2 size={13} />} label="Delete clip" onClick={onDelete} />
        </div>

        <Section title="Transform" defaultOpen>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
            <NumberRow label="X" value={fx.x ?? 0} min={-0.8} max={0.8} step={0.05} onChange={(v) => patchClip({ x: v })} />
            <NumberRow label="Y" value={fx.y ?? 0} min={-0.8} max={0.8} step={0.05} onChange={(v) => patchClip({ y: v })} />
          </div>
          <SliderRow label="Scale" value={fx.scale ?? 1} min={0.2} max={8} step={0.01} display={pct(fx.scale ?? 1)} onChange={(v) => patchClip({ scale: v })} />
          <SliderRow label="Rotation" value={fx.rotation ?? 0} min={-180} max={180} step={1} display={`${Math.round(fx.rotation ?? 0)}°`} onChange={(v) => patchClip({ rotation: v })} />
          <SliderRow label="Opacity" value={fx.opacity ?? 1} min={0} max={1} step={0.01} display={pct(fx.opacity ?? 1)} onChange={(v) => patchClip({ opacity: v })} />
          <SliderRow label="Crop" value={fx.crop ?? 1} min={0.5} max={1} step={0.01} display={pct(fx.crop ?? 1)} onChange={(v) => patchClip({ crop: v })} />
        </Section>

        <Section title="Timing" defaultOpen>
          <SliderRow
            label="Speed"
            value={fx.speed ?? 1}
            min={0.25}
            max={4}
            step={0.05}
            display={`${(fx.speed ?? 1).toFixed(2)}×`}
            onChange={(v) => patchClip({ speed: v })}
          />
          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            <NumberRow label="In" value={segment.in} min={0} max={clipDuration} step={0.05} suffix="s" onChange={(v) => onTrimSegment({ in: v })} />
            <NumberRow label="Out" value={segment.out} min={0} max={clipDuration} step={0.05} suffix="s" onChange={(v) => onTrimSegment({ out: v })} />
          </div>
          <button type="button" className="btn btn-outline w-full" onClick={onSplit}>
            <Scissors size={12} /> Split at playhead
          </button>
          <button
            type="button"
            className={`chip w-full !justify-center ${fx.freeze ? "!border-ink !text-ink" : ""}`}
            aria-pressed={Boolean(fx.freeze)}
            onClick={() => patchClip({ freeze: !fx.freeze })}
          >
            <Snowflake size={12} /> Freeze frame {fx.freeze ? "on" : "off"}
          </button>
        </Section>

        <Section title="Audio & fades" defaultOpen={core.clips.find((c) => c.id === segment.clipId)?.kind !== "image"}>
          <SliderRow label="Volume" value={fx.volume ?? 1} min={0} max={1} step={0.01} display={pct(fx.volume ?? 1)} onChange={(v) => patchClip({ volume: v })} />
          <SliderRow label="Fade in" value={fx.fadeIn ?? 0} min={0} max={2} step={0.05} display={`${(fx.fadeIn ?? 0).toFixed(2)}s`} onChange={(v) => patchClip({ fadeIn: v })} />
          <SliderRow label="Fade out" value={fx.fadeOut ?? 0} min={0} max={2} step={0.05} display={`${(fx.fadeOut ?? 0).toFixed(2)}s`} onChange={(v) => patchClip({ fadeOut: v })} />
        </Section>

        <Section title="Filter" defaultOpen={false}>
          <div className="grid grid-cols-2 gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => patchClip({ filter: f.id })}
                aria-pressed={(fx.filter ?? "none") === f.id}
                className={`chip !justify-start ${(fx.filter ?? "none") === f.id ? "!border-ink !text-ink" : ""}`}
              >
                {f.name}
              </button>
            ))}
          </div>
        </Section>

        <EffectsSection targetId={segment.id} effects={fx.effects} onAction={onAction} />
        <KeyframesSection
          targetId={segment.id}
          keyframes={core.keyframes}
          playhead={core.playhead}
          onAction={onAction}
          onSeek={onSeek}
        />
        <TransitionSection core={core} item={item} onAction={onAction} />
        {core.clips.find((c) => c.id === segment.clipId)?.kind === "video" && (
          <Section title="Extract audio" defaultOpen={false}>
            <p className="text-[10px] leading-relaxed text-secondary">
              Put this clip&apos;s sound on its own audio lane so you can mix, duck or clean it up separately.
            </p>
            <button type="button" className="btn btn-outline w-full" onClick={() => onExtractAudio(segment.id)}>
              <Music2 size={12} /> Extract audio
            </button>
          </Section>
        )}
        <FlagsSection targetId={segment.id} fx={fx} onAction={onAction} />

        <Section title="Track" defaultOpen={false}>
          <button type="button" className="btn btn-outline w-full" onClick={onToggleTrack}>
            Move to {item.clip.kind === "audio" ? "sound effects" : "overlay"} lane
          </button>
          <p className="text-[10px] leading-relaxed text-secondary">
            Overlays composite above the main clip at this position on the timeline.
          </p>
        </Section>
      </>
    );
  } else if (element) {
    const isText = element.kind === "text" || element.kind === "caption" || element.kind === "sticker";
    body = (
      <>
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
          <span className="flex h-7 w-7 items-center justify-center border border-line bg-surface">
            {isText ? <Type size={13} /> : <Film size={13} />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12px] font-semibold">{element.label}</p>
            <p className="font-mono text-[10px] text-secondary">
              starts {fmtTime(element.start)} · {fmtTime(element.duration)} · {element.kind}
            </p>
          </div>
          <IconButton icon={<Copy size={13} />} label="Duplicate element (⌘D)" onClick={onDuplicateElement} />
          <IconButton icon={<Trash2 size={13} />} label="Delete element" onClick={onDelete} />
        </div>

        {isText && (
          <Section title="Content" defaultOpen>
            <textarea
              className="field"
              value={element.text ?? ""}
              onChange={(e) => onElementPatch({ text: e.target.value })}
              aria-label="Element content"
              rows={3}
            />
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="label">Font</span>
                <select
                  className="field"
                  value={element.font ?? "sans"}
                  onChange={(e) => onElementPatch({ font: e.target.value as EditorElement["font"] })}
                  aria-label="Font family"
                >
                  <option value="sans">Sans</option>
                  <option value="serif">Serif</option>
                  <option value="mono">Mono</option>
                </select>
              </label>
              <label className="block">
                <span className="label">Colour</span>
                <input
                  type="color"
                  className="field !h-[30px] cursor-pointer !p-1"
                  value={element.color ?? "#ffffff"}
                  onChange={(e) => onElementPatch({ color: e.target.value })}
                  aria-label="Text colour"
                />
              </label>
            </div>
            <SliderRow label="Size" value={element.fontSize ?? 0.08} min={0.02} max={0.3} step={0.005} display={pct((element.fontSize ?? 0.08) * 10)} onChange={(v) => onElementPatch({ fontSize: v })} />
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-secondary">Alignment</span>
              <Segmented<"left" | "center" | "right">
                label="Text alignment"
                value={element.align ?? "center"}
                onChange={(v) => onElementPatch({ align: v })}
                options={[
                  { value: "left", label: "L" },
                  { value: "center", label: "C" },
                  { value: "right", label: "R" },
                ]}
              />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-secondary">Bold</span>
              <button
                type="button"
                className={`chip ${element.bold ? "!border-ink !text-ink" : ""}`}
                onClick={() => onElementPatch({ bold: !element.bold })}
                aria-pressed={Boolean(element.bold)}
              >
                Bold
              </button>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-secondary">Background</span>
              <button
                type="button"
                className={`chip ${element.background ? "!border-ink !text-ink" : ""}`}
                onClick={() => onElementPatch({ background: !element.background })}
                aria-pressed={Boolean(element.background)}
              >
                {element.background ? "On" : "Off"}
              </button>
            </div>
          </Section>
        )}

        <Section title="Transform" defaultOpen>
          <SliderRow label="Position X" value={element.x} min={0} max={1} step={0.005} display={pct(element.x)} onChange={(v) => onElementPatch({ x: v })} />
          <SliderRow label="Position Y" value={element.y} min={0} max={1} step={0.005} display={pct(element.y)} onChange={(v) => onElementPatch({ y: v })} />
          <SliderRow label="Scale" value={element.scale} min={0.2} max={8} step={0.01} display={pct(element.scale)} onChange={(v) => onElementPatch({ scale: v })} />
          <SliderRow label="Rotation" value={element.rotation} min={-180} max={180} step={1} display={`${Math.round(element.rotation)}°`} onChange={(v) => onElementPatch({ rotation: v })} />
          <SliderRow label="Opacity" value={element.opacity} min={0} max={1} step={0.01} display={pct(element.opacity)} onChange={(v) => onElementPatch({ opacity: v })} />
          <div>
            <span className="text-[11px] text-secondary">Align to frame</span>
            <div className="mt-1.5 grid grid-cols-8 gap-1">
              {ALIGNMENTS.map((a) => (
                <button
                  key={a.title}
                  type="button"
                  title={a.title}
                  aria-label={a.title}
                  onClick={() => onElementPatch(a.patch)}
                  className="chip !justify-center !px-0 !text-[10px]"
                >
                  {a.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-secondary">Layer order</span>
            <div className="flex gap-1">
              <button type="button" className="btn btn-outline btn-xs" onClick={() => onElementLayer(1)}>Forward</button>
              <button type="button" className="btn btn-outline btn-xs" onClick={() => onElementLayer(-1)}>Backward</button>
            </div>
          </div>
        </Section>

        <Section title="Animation" defaultOpen>
          <Segmented<"none" | "fade" | "slide" | "zoom">
            label="Element animation"
            value={element.animation}
            onChange={(v) => onElementPatch({ animation: v })}
            options={[
              { value: "none", label: "None" },
              { value: "fade", label: "Fade" },
              { value: "slide", label: "Slide" },
              { value: "zoom", label: "Zoom" },
            ]}
          />
        </Section>

        <EffectsSection targetId={element.id} effects={element.effects} onAction={onAction} />
        {(isText && element.kind !== "sticker") && (
          <CounterSection
            element={element}
            keyframes={core.keyframes}
            playhead={core.playhead}
            duration={projectDuration(core)}
            onAction={onAction}
          />
        )}
        <KeyframesSection
          targetId={element.id}
          keyframes={core.keyframes}
          playhead={core.playhead}
          onAction={onAction}
          onSeek={onSeek}
        />

        <Section title="Text detail" defaultOpen={false}>
          <SliderRow label="Letter spacing" value={element.letterSpacing ?? 0} min={-0.05} max={0.2} step={0.005} display={`${((element.letterSpacing ?? 0) * 100).toFixed(1)}%`} onChange={(v) => onElementPatch({ letterSpacing: v })} />
          <SliderRow label="Line spacing" value={element.lineSpacing ?? 1.22} min={0.8} max={2} step={0.02} display={`${(element.lineSpacing ?? 1.22).toFixed(2)}×`} onChange={(v) => onElementPatch({ lineSpacing: v })} />
          <SliderRow label="Outline" value={element.outline ?? 0.045} min={0} max={0.2} step={0.005} display={pct((element.outline ?? 0.045) * 10)} onChange={(v) => onElementPatch({ outline: v })} />
          <SliderRow label="Shadow" value={element.shadow ?? 0} min={0} max={1} step={0.01} display={pct(element.shadow ?? 0)} onChange={(v) => onElementPatch({ shadow: v })} />
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-secondary">Locked</span>
            <button
              type="button"
              className={`chip ${element.locked ? "!border-ink !text-ink" : ""}`}
              aria-pressed={Boolean(element.locked)}
              onClick={() => onElementPatch({ locked: !element.locked })}
            >
              {element.locked ? "Locked" : "Unlocked"}
            </button>
          </div>
        </Section>

        <Section title="Timing" defaultOpen>
          <NumberRow label="Start" value={element.start} min={0} step={0.05} suffix="s" onChange={(v) => onElementPatch({ start: Math.max(0, v) })} />
          <NumberRow label="Duration" value={element.duration} min={0.2} step={0.05} suffix="s" onChange={(v) => onElementPatch({ duration: Math.max(0.2, v) })} />
          {element.clipId && (
            <button type="button" className="btn btn-outline w-full" onClick={onToggleTrack}>
              Move to main timeline
            </button>
          )}
        </Section>
      </>
    );
  } else if (audio) {
    body = (
      <>
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
          <span className="flex h-7 w-7 items-center justify-center border border-line bg-surface">
            <Volume2 size={13} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12px] font-semibold">
              {core.clips.find((c) => c.id === audio.clipId)?.name ?? "Audio"}
            </p>
            <p className="font-mono text-[10px] text-secondary">
              {core.tracks.find((t) => t.id === audio.trackId)?.label ?? `A${audio.lane}`} · {fmtTime(audio.start)}
            </p>
          </div>
          <IconButton icon={<Trash2 size={13} />} label="Delete audio layer" onClick={onDelete} />
        </div>
        <Section title="Audio" defaultOpen>
          <SliderRow label="Volume" value={audio.volume} min={0} max={1} display={pct(audio.volume)} onChange={(v) => onAudioPatch({ volume: v })} />
          <SliderRow label="Fade in" value={audio.fadeIn} min={0} max={3} step={0.05} display={`${audio.fadeIn.toFixed(2)}s`} onChange={(v) => onAudioPatch({ fadeIn: v })} />
          <SliderRow label="Fade out" value={audio.fadeOut} min={0} max={3} step={0.05} display={`${audio.fadeOut.toFixed(2)}s`} onChange={(v) => onAudioPatch({ fadeOut: v })} />
        </Section>
        <KeyframesSection
          targetId={audio.id}
          keyframes={core.keyframes}
          playhead={core.playhead}
          onAction={onAction}
          onSeek={onSeek}
        />
        <Section title="Beat sync" defaultOpen={false}>
          <p className="text-[10px] leading-relaxed text-secondary">
            Detect onsets in this clip and drop markers so cuts can snap to the rhythm.
          </p>
          <button type="button" className="btn btn-outline w-full" onClick={() => onDetectBeats(audio.clipId)}>
            <Music2 size={12} /> Add beat markers
          </button>
        </Section>
        <Section title="Audio processing" defaultOpen={false}>
          <SliderRow label="Pitch" value={audio.pitch ?? 1} min={0.5} max={2} step={0.01} display={`${(audio.pitch ?? 1).toFixed(2)}×`} onChange={(v) => onAudioPatch({ pitch: v })} />
          <SliderRow label="Noise reduction" value={audio.noiseReduction ?? 0} min={0} max={1} step={0.01} display={pct(audio.noiseReduction ?? 0)} onChange={(v) => onAudioPatch({ noiseReduction: v })} />
          <SliderRow label="Ducking" value={audio.ducking ?? 0} min={0} max={0.95} step={0.01} display={pct(audio.ducking ?? 0)} onChange={(v) => onAudioPatch({ ducking: v })} />
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              className={`chip ${audio.muted ? "!border-ink !text-ink" : ""}`}
              aria-pressed={Boolean(audio.muted)}
              onClick={() => onAudioPatch({ muted: !audio.muted })}
            >
              Mute layer
            </button>
            <button
              type="button"
              className={`chip ${audio.normalize ? "!border-ink !text-ink" : ""}`}
              aria-pressed={Boolean(audio.normalize)}
              onClick={() => onAudioPatch({ normalize: !audio.normalize })}
            >
              Normalize
            </button>
          </div>
        </Section>
        <Section title="Timing" defaultOpen>
          <NumberRow label="Start" value={audio.start} min={0} step={0.05} suffix="s" onChange={(v) => onAudioPatch({ start: Math.max(0, v) })} />
          <NumberRow label="Duration" value={audio.duration} min={0.2} step={0.05} suffix="s" onChange={(v) => onAudioPatch({ duration: Math.max(0.2, v) })} />
          <NumberRow label="Source in" value={audio.sourceIn} min={0} step={0.05} suffix="s" onChange={(v) => onAudioPatch({ sourceIn: Math.max(0, v) })} />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-secondary">Lane</span>
            <Segmented<string>
              label="Audio lane"
              value={
                audio.trackId ??
                core.tracks.find((t) => t.kind === "audio" && t.label === `A${audio.lane}`)?.id ??
                core.tracks.find((t) => t.kind === "audio")?.id ??
                ""
              }
              onChange={(v) => {
                const track = core.tracks.find((t) => t.id === v && t.kind === "audio");
                if (track) {
                  onAudioPatch({ trackId: track.id, lane: Number(track.label.slice(1)) || 1 });
                }
              }}
              options={core.tracks
                .filter((t) => t.kind === "audio")
                .map((t) => ({ value: t.id, label: t.label }))}
            />
          </div>
        </Section>
      </>
    );
  } else {
    body = (
      <div className="flex h-full flex-col items-center justify-center px-5 text-center">
        <span className="mb-3 flex h-10 w-10 items-center justify-center border border-line bg-surface text-secondary">
          <Crop size={17} />
        </span>
        <p className="text-[12px] font-semibold">Nothing selected</p>
        <p className="mt-1.5 text-[11px] leading-relaxed text-secondary">
          Click a clip, text element or audio layer to edit it here. Import media to start the cut.
        </p>
        <div className="mt-5 w-full space-y-1 border-t border-line pt-4 text-left">
          <InfoRow label="Clips" value={String(core.segments.length)} />
          <InfoRow label="Elements" value={String(core.elements.length)} />
          <InfoRow label="Audio lanes" value={String(core.audioLayers.length)} />
          <InfoRow label="Frame" value={frameLabel(core)} />
        </div>
      </div>
    );
  }

  return (
    <aside className="flex h-full min-h-0 w-full flex-col bg-panel">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-line px-3">
        <span className="text-[11px] font-semibold">Adjustments</span>
        <div className="flex items-center gap-2">
          {core.selectedId || core.selectedElementId || core.selectedAudioId ? (
            <span className="font-mono text-[10px] text-secondary">EDITING</span>
          ) : null}
          {onCollapse && (
            <IconButton icon={<PanelRight size={14} />} label="Hide properties" onClick={onCollapse} />
          )}
        </div>
      </div>
      <div className="editor-scroll min-h-0 flex-1 overflow-y-auto">{body}</div>
      <div className="flex shrink-0 items-center justify-between border-t border-line px-3 py-1.5 font-mono text-[10px] text-secondary">
        <span>Space play · S split</span>
        <span>Del / ⌫ remove</span>
      </div>
    </aside>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between py-1 text-[11px]">
      <span className="text-secondary">{label}</span>
      <span className="font-mono text-ink">{value}</span>
    </div>
  );
}
