"use client";

import { useCallback, useRef, useState } from "react";
import { RotateCcw, SlidersHorizontal } from "lucide-react";
import type { EditorCore, EditorElement, SegmentFX } from "@/lib/editor/types";
import {
  DEFAULT_COLOR_GRADE,
  HUE_CHANNELS,
  isGradeActive,
  normaliseGrade,
  type ColorGrade,
  type HueChannel,
  type WheelName,
} from "@/lib/editor/color";
import { Section, SliderRow } from "./ui";

const WHEELS: { id: WheelName; label: string; hint: string }[] = [
  { id: "shadows", label: "Shadows", hint: "Dark areas" },
  { id: "midtones", label: "Mids", hint: "Middle tones / skin" },
  { id: "highlights", label: "Highs", hint: "Bright areas" },
];

function ColorWheel({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: [number, number];
  onChange: (value: [number, number]) => void;
  disabled: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const set = (event: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const x = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1));
    const y = Math.max(-1, Math.min(1, 1 - ((event.clientY - rect.top) / rect.height) * 2));
    onChange([Number(x.toFixed(2)), Number(y.toFixed(2))]);
  };
  return (
    <div className="flex-1">
      <p className="mb-1 text-center text-[10px] text-secondary">{label}</p>
      <div
        ref={ref}
        className="relative aspect-square w-full cursor-crosshair overflow-hidden rounded-full border border-line"
        style={{
          background:
            "radial-gradient(circle at center, #f2f2f2 0%, #b9b9b9 38%, #565656 100%)",
        }}
        onPointerDown={(event) => {
          dragging.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          set(event);
        }}
        onPointerMove={(event) => dragging.current && set(event)}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
        aria-label={`${label} colour wheel`}
      >
        <span className="pointer-events-none absolute left-1/2 top-1/2 h-px w-full -translate-x-1/2 -translate-y-1/2 bg-black/25" />
        <span className="pointer-events-none absolute left-1/2 top-1/2 h-full w-px -translate-x-1/2 -translate-y-1/2 bg-black/25" />
        <span
          className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-ink bg-white shadow"
          style={{ left: `${((value[0] + 1) / 2) * 100}%`, top: `${((1 - value[1]) / 2) * 100}%` }}
        />
      </div>
    </div>
  );
}

export default function ColorPanel({
  core,
  onSegmentPatch,
  onElementPatch,
}: {
  core: EditorCore;
  onSegmentPatch: (patch: Partial<SegmentFX>) => void;
  onElementPatch: (patch: Partial<EditorElement>) => void;
}) {
  const segment = core.segments.find((s) => s.id === core.selectedId) ?? null;
  const element = core.elements.find((e) => e.id === core.selectedElementId) ?? null;
  const hasSegment = Boolean(segment && core.selectedId);
  const hasElement = Boolean(element && core.selectedElementId);
  const hasTarget = hasSegment || hasElement;
  const grade = normaliseGrade(segment?.fx?.grade ?? element?.grade);
  const [channel, setChannel] = useState<HueChannel>("red");

  const patch = useCallback(
    (next: ColorGrade) => {
      if (hasSegment) onSegmentPatch({ grade: next });
      else if (hasElement) onElementPatch({ grade: next });
    },
    [hasSegment, hasElement, onSegmentPatch, onElementPatch],
  );
  const change = (key: keyof Pick<ColorGrade, "exposure" | "contrast" | "saturation" | "temperature" | "tint" | "highlights" | "shadows" | "vignette">) =>
    (value: number) => patch({ ...grade, [key]: value });

  return (
    <div className="editor-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="panel-heading sticky top-0 z-10 bg-panel">
        <span>Colour grade</span>
      </div>
      {!hasTarget && (
        <p className="border-b border-line px-3 py-2.5 text-[11px] leading-relaxed text-secondary">
          Select a clip or image overlay to grade it with colour wheels, tone controls and per-colour HSL.
        </p>
      )}

      <Section title="Colour wheels" defaultOpen>
        <div className="flex gap-2">
          {WHEELS.map((wheel) => (
            <ColorWheel
              key={wheel.id}
              label={wheel.label}
              disabled={!hasTarget}
              value={grade.wheels[wheel.id]}
              onChange={(value) => patch({ ...grade, wheels: { ...grade.wheels, [wheel.id]: value } })}
            />
          ))}
        </div>
        <p className="text-[10px] leading-relaxed text-secondary">
          Drag left for green, right for magenta, up for blue, down for yellow. Midtones include skin tones.
        </p>
      </Section>

      <Section title="Tone" defaultOpen>
        <SliderRow label="Exposure" value={grade.exposure} min={-0.9} max={1} step={0.01} display={`${(grade.exposure * 100).toFixed(0)}%`} disabled={!hasTarget} onChange={change("exposure")} />
        <SliderRow label="Contrast" value={grade.contrast} min={-1} max={1} step={0.01} display={`${(grade.contrast * 100).toFixed(0)}%`} disabled={!hasTarget} onChange={change("contrast")} />
        <SliderRow label="Saturation" value={grade.saturation} min={-1} max={1} step={0.01} display={`${(grade.saturation * 100).toFixed(0)}%`} disabled={!hasTarget} onChange={change("saturation")} />
        <SliderRow label="Temperature" value={grade.temperature} min={-1} max={1} step={0.01} display={grade.temperature > 0.02 ? `Warm ${Math.round(grade.temperature * 100)}` : grade.temperature < -0.02 ? `Cool ${Math.round(-grade.temperature * 100)}` : "Neutral"} disabled={!hasTarget} onChange={change("temperature")} />
        <SliderRow label="Tint" value={grade.tint} min={-1} max={1} step={0.01} display={`${(grade.tint * 100).toFixed(0)}%`} disabled={!hasTarget} onChange={change("tint")} />
        <SliderRow label="Highlights" value={grade.highlights} min={-1} max={1} step={0.01} display={`${(grade.highlights * 100).toFixed(0)}%`} disabled={!hasTarget} onChange={change("highlights")} />
        <SliderRow label="Shadows" value={grade.shadows} min={-1} max={1} step={0.01} display={`${(grade.shadows * 100).toFixed(0)}%`} disabled={!hasTarget} onChange={change("shadows")} />
        <SliderRow label="Vignette" value={grade.vignette} min={0} max={1} step={0.01} display={`${Math.round(grade.vignette * 100)}%`} disabled={!hasTarget} onChange={change("vignette")} />
      </Section>

      <Section title="HSL" defaultOpen={false}>
        <label className="block">
          <span className="label">Colour channel</span>
          <select
            className="field !text-[10px]"
            value={channel}
            onChange={(event) => setChannel(event.target.value as HueChannel)}
            aria-label="HSL colour channel"
          >
            {HUE_CHANNELS.map((item) => (
              <option key={item} value={item}>
                {item[0].toUpperCase() + item.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <SliderRow
          label="Hue"
          value={grade.hue[channel]}
          min={-180}
          max={180}
          step={1}
          display={`${Math.round(grade.hue[channel])}°`}
          disabled={!hasTarget}
          onChange={(value) => patch({ ...grade, hue: { ...grade.hue, [channel]: value } })}
        />
        <SliderRow
          label="Saturation"
          value={grade.sat[channel]}
          min={-1}
          max={1}
          step={0.01}
          display={`${(grade.sat[channel] * 100).toFixed(0)}%`}
          disabled={!hasTarget}
          onChange={(value) => patch({ ...grade, sat: { ...grade.sat, [channel]: value } })}
        />
        <SliderRow
          label="Lightness"
          value={grade.light[channel]}
          min={-1}
          max={1}
          step={0.01}
          display={`${(grade.light[channel] * 100).toFixed(0)}%`}
          disabled={!hasTarget}
          onChange={(value) => patch({ ...grade, light: { ...grade.light, [channel]: value } })}
        />
        <p className="text-[10px] leading-relaxed text-secondary">
          Only the selected hue range is changed, so you can shift a sky without touching skin tones.
        </p>
      </Section>

      <Section title="Reset" defaultOpen={false}>
        <button
          type="button"
          className="btn btn-outline w-full"
          disabled={!hasTarget || !isGradeActive(grade)}
          onClick={() => patch(DEFAULT_COLOR_GRADE)}
        >
          <RotateCcw size={11} /> Reset grade
        </button>
        <p className="flex items-center gap-1.5 text-[10px] text-secondary">
          <SlidersHorizontal size={11} /> Values are stored on the clip and exported with it.
        </p>
      </Section>
    </div>
  );
}
