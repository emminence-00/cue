"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Brush, CircleDot, Eraser, Pipette, RotateCcw, Sparkles, WandSparkles } from "lucide-react";
import type { EditorCore, EditorElement, SegmentFX } from "@/lib/editor/types";
import {
  DEFAULT_CUTOUT,
  MASKS,
  detectBackgroundColor,
  isCutoutActive,
  normaliseCutout,
  sampleCanvasColor,
  type CutoutSettings,
  type EraserPoint,
  type EraserStroke,
} from "@/lib/editor/cutout";
import { Section, SliderRow } from "./ui";

const PREVIEW_W = 320;
const PREVIEW_H = 180;

type Tool = "eyedropper" | "erase" | "restore";

export default function CutoutPanel({
  core,
  getFrame,
  onSegmentPatch,
  onElementPatch,
}: {
  core: EditorCore;
  getFrame: () => HTMLCanvasElement | null;
  onSegmentPatch: (patch: Partial<SegmentFX>) => void;
  onElementPatch: (patch: Partial<EditorElement>) => void;
}) {
  const segment = core.segments.find((s) => s.id === core.selectedId) ?? null;
  const element = core.elements.find((e) => e.id === core.selectedElementId) ?? null;
  const hasSegment = Boolean(segment && core.selectedId);
  const hasElement = Boolean(element && core.selectedElementId);
  const hasTarget = hasSegment || hasElement;
  const settings = normaliseCutout(segment?.fx?.cutout ?? element?.cutout);

  const [tool, setTool] = useState<Tool>("eyedropper");
  const [radius, setRadius] = useState(0.08);
  const [soft, setSoft] = useState(true);
  const [draft, setDraft] = useState<EraserPoint[]>([]);
  const drawing = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const baseRef = useRef<HTMLCanvasElement | null>(null);

  const patch = useCallback(
    (next: CutoutSettings) => {
      if (hasSegment) onSegmentPatch({ cutout: next });
      else if (hasElement) onElementPatch({ cutout: next });
    },
    [hasSegment, hasElement, onSegmentPatch, onElementPatch],
  );

  // Refresh the small studio preview whenever the playhead or the cutout changes.
  useEffect(() => {
    const frame = getFrame();
    if (!frame || !frame.width || !frame.height) return;
    if (!baseRef.current) baseRef.current = document.createElement("canvas");
    const base = baseRef.current;
    base.width = PREVIEW_W;
    base.height = PREVIEW_H;
    const bctx = base.getContext("2d");
    if (!bctx) return;
    bctx.fillStyle = "#111214";
    bctx.fillRect(0, 0, PREVIEW_W, PREVIEW_H);
    const scale = Math.min(PREVIEW_W / frame.width, PREVIEW_H / frame.height);
    const w = frame.width * scale;
    const h = frame.height * scale;
    bctx.drawImage(frame, (PREVIEW_W - w) / 2, (PREVIEW_H - h) / 2, w, h);

    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.width !== PREVIEW_W || canvas.height !== PREVIEW_H) {
      canvas.width = PREVIEW_W;
      canvas.height = PREVIEW_H;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, PREVIEW_W, PREVIEW_H);
    ctx.drawImage(base, 0, 0);
    // Show existing strokes so the user can see where they painted.
    for (const stroke of settings.strokes ?? []) {
      ctx.strokeStyle = stroke.mode === "restore" ? "rgba(216,255,74,0.8)" : "rgba(255,90,90,0.8)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash(stroke.mode === "restore" ? [] : [4, 3]);
      for (const point of stroke.points) {
        ctx.beginPath();
        ctx.arc(point.x * PREVIEW_W, point.y * PREVIEW_H, Math.max(2, stroke.radius * Math.min(PREVIEW_W, PREVIEW_H)), 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    if (draft.length) {
      ctx.fillStyle = tool === "restore" ? "rgba(216,255,74,0.35)" : "rgba(255,90,90,0.35)";
      for (const point of draft) {
        ctx.beginPath();
        ctx.arc(point.x * PREVIEW_W, point.y * PREVIEW_H, Math.max(2, radius * Math.min(PREVIEW_W, PREVIEW_H)), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, [core.playhead, core.selectedId, core.selectedElementId, getFrame, settings.strokes, draft, radius, tool]);

  const pointFromEvent = (event: React.PointerEvent<HTMLCanvasElement>): EraserPoint => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!hasTarget) return;
    const point = pointFromEvent(event);
    if (tool === "eyedropper") {
      const frame = getFrame();
      if (!frame) return;
      const colour = sampleCanvasColor(frame, point.x * frame.width, point.y * frame.height);
      if (colour) patch({ ...settings, mode: "chroma", color: colour });
      return;
    }
    drawing.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraft([point]);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    setDraft((points) => [...points, pointFromEvent(event)]);
  };

  const onPointerUp = () => {
    if (!drawing.current) return;
    drawing.current = false;
    if (draft.length === 0) return;
    const stroke: EraserStroke = {
      points: draft,
      radius,
      soft,
      mode: tool === "restore" ? "restore" : "erase",
    };
    patch({ ...settings, strokes: [...(settings.strokes ?? []), stroke] });
    setDraft([]);
  };

  const autoCutout = () => {
    const frame = getFrame();
    if (!frame || !hasTarget) return;
    const colour = detectBackgroundColor(frame, frame.width, frame.height);
    patch({ ...settings, mode: "auto", color: colour });
  };

  return (
    <div className="editor-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="panel-heading sticky top-0 z-10 bg-panel">
        <span>Cutout &amp; background</span>
      </div>

      {!hasTarget && (
        <p className="border-b border-line px-3 py-2.5 text-[11px] leading-relaxed text-secondary">
          Select a clip with an image/video background or an overlay, then remove its backdrop here.
        </p>
      )}

      <Section title="Frame studio" defaultOpen>
        <canvas
          ref={canvasRef}
          width={PREVIEW_W}
          height={PREVIEW_H}
          className="block aspect-video w-full cursor-crosshair border border-line bg-surface"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          aria-label="Cutout preview — pick a colour or paint to erase"
        />
        <div className="grid grid-cols-3 gap-1">
          <button
            type="button"
            className={`chip !justify-center ${tool === "eyedropper" ? "!border-ink !text-ink" : ""}`}
            title="Pick the background colour from the frame"
            onClick={() => setTool("eyedropper")}
          >
            <Pipette size={11} /> Pick
          </button>
          <button
            type="button"
            className={`chip !justify-center ${tool === "erase" ? "!border-ink !text-ink" : ""}`}
            title="Paint over an object to remove it"
            onClick={() => setTool("erase")}
            disabled={!hasTarget}
          >
            <Eraser size={11} /> Erase
          </button>
          <button
            type="button"
            className={`chip !justify-center ${tool === "restore" ? "!border-ink !text-ink" : ""}`}
            title="Paint a removed area back in"
            onClick={() => setTool("restore")}
            disabled={!hasTarget}
          >
            <Brush size={11} /> Restore
          </button>
        </div>
        <SliderRow
          label="Brush size"
          value={radius}
          min={0.01}
          max={0.25}
          step={0.005}
          display={`${Math.round(radius * 100)}%`}
          onChange={setRadius}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-secondary">Soft brush (refine hair)</span>
          <button
            type="button"
            className={`chip ${soft ? "!border-ink !text-ink" : ""}`}
            aria-pressed={soft}
            onClick={() => setSoft((value) => !value)}
          >
            {soft ? "Feathered" : "Hard"}
          </button>
        </div>
        {(settings.strokes?.length ?? 0) > 0 && (
          <button
            type="button"
            className="btn btn-outline w-full !text-danger"
            onClick={() => patch({ ...settings, strokes: [] })}
          >
            <RotateCcw size={11} /> Clear {settings.strokes?.length} strokes
          </button>
        )}
      </Section>

      <Section title="Background removal" defaultOpen>
        <button type="button" className="btn btn-outline w-full" disabled={!hasTarget} onClick={autoCutout}>
          <WandSparkles size={12} /> Auto cutout from this frame
        </button>
        <div className="flex items-center gap-2">
          <input
            type="color"
            className="field !h-[30px] !w-14 cursor-pointer !p-1"
            value={settings.color}
            onChange={(event) => patch({ ...settings, mode: "chroma", color: event.target.value })}
            aria-label="Key colour"
            disabled={!hasTarget}
          />
          <div className="min-w-0 flex-1">
            <p className="text-[10px] text-secondary">Key colour</p>
            <p className="font-mono text-[11px]">{settings.color.toUpperCase()}</p>
          </div>
          <button
            type="button"
            className={`chip ${settings.mode === "chroma" ? "!border-ink !text-ink" : ""}`}
            onClick={() => patch({ ...settings, mode: "chroma" })}
            disabled={!hasTarget}
          >
            Chroma
          </button>
        </div>
        <SliderRow
          label="Strength"
          value={settings.strength}
          min={0}
          max={1}
          step={0.01}
          display={`${Math.round(settings.strength * 100)}%`}
          disabled={!hasTarget}
          onChange={(value) => patch({ ...settings, strength: value })}
        />
        <SliderRow
          label="Shadow"
          value={settings.shadow}
          min={0}
          max={1}
          step={0.01}
          display={`${Math.round(settings.shadow * 100)}%`}
          disabled={!hasTarget}
          onChange={(value) => patch({ ...settings, shadow: value })}
        />
        <SliderRow
          label="Spill cleanup"
          value={settings.spill}
          min={0}
          max={1}
          step={0.01}
          display={`${Math.round(settings.spill * 100)}%`}
          disabled={!hasTarget}
          onChange={(value) => patch({ ...settings, spill: value })}
        />
        <SliderRow
          label="Edge feather"
          value={settings.feather}
          min={0}
          max={1}
          step={0.01}
          display={`${Math.round(settings.feather * 100)}%`}
          disabled={!hasTarget}
          onChange={(value) => patch({ ...settings, feather: value })}
        />
      </Section>

      <Section title="Shape mask" defaultOpen={settings.mask !== "none"}>
        <div className="grid grid-cols-3 gap-1">
          {MASKS.map((mask) => (
            <button
              key={mask.id}
              type="button"
              title={mask.hint}
              aria-pressed={settings.mask === mask.id}
              className={`chip !justify-center !px-0 !text-[10px] ${settings.mask === mask.id ? "!border-ink !text-ink" : ""}`}
              disabled={!hasTarget}
              onClick={() => patch({ ...settings, mask: mask.id })}
            >
              {mask.id === "none" ? <CircleDot size={11} /> : null}
              {mask.label}
            </button>
          ))}
        </div>
        <SliderRow
          label="Feather"
          value={settings.maskFeather}
          min={0}
          max={1}
          step={0.01}
          display={`${Math.round(settings.maskFeather * 100)}%`}
          disabled={!hasTarget || settings.mask === "none"}
          onChange={(value) => patch({ ...settings, maskFeather: value })}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-secondary">Invert mask</span>
          <button
            type="button"
            className={`chip ${settings.invertMask ? "!border-ink !text-ink" : ""}`}
            aria-pressed={Boolean(settings.invertMask)}
            disabled={!hasTarget || settings.mask === "none"}
            onClick={() => patch({ ...settings, invertMask: !settings.invertMask })}
          >
            Invert
          </button>
        </div>
      </Section>

      <Section title="About these tools" defaultOpen={false}>
        <p className="text-[10px] leading-relaxed text-secondary">
          Chroma key, spill cleanup, painted removal and feathered masks run locally on the canvas in both
          preview and export. <span className="text-ink">Auto cutout</span> samples the frame&apos;s corners,
          so it works best on a plain or single-colour backdrop. For hair and complex subjects, paint a soft
          eraser stroke around the edges.
        </p>
        {isCutoutActive(settings) && (
          <p className="mt-2 flex items-center gap-1.5 text-[10px] text-ink">
            <Sparkles size={11} /> Cutout active on this {hasSegment ? "clip" : "overlay"}
          </p>
        )}
        <button
          type="button"
          className="btn btn-quiet w-full"
          disabled={!hasTarget || !isCutoutActive(settings)}
          onClick={() => patch(DEFAULT_CUTOUT)}
        >
          <RotateCcw size={11} /> Reset all cutout settings
        </button>
      </Section>
    </div>
  );
}
