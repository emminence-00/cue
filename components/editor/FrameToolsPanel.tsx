"use client";

import { useCallback } from "react";
import { Frame, Hand, ScanLine, Waves } from "lucide-react";
import type { QAspect } from "@/lib/quick";
import type { EditorCore, SegmentFX } from "@/lib/editor/types";
import {
  DEFAULT_REFRAME,
  DEFAULT_STABILIZE,
  normaliseReframe,
  normaliseStabilize,
  type ReframeSettings,
  type StabilizeSettings,
} from "@/lib/editor/frameTools";
import { Section, SliderRow } from "./ui";

const OUTPUT_PRESETS: { id: QAspect; label: string }[] = [
  { id: "9:16", label: "9:16" },
  { id: "1:1", label: "1:1" },
  { id: "4:3", label: "4:3" },
  { id: "16:9", label: "16:9" },
];

export default function FrameToolsPanel({
  core,
  onSegmentPatch,
  onAspect,
}: {
  core: EditorCore;
  onSegmentPatch: (patch: Partial<SegmentFX>) => void;
  onAspect: (aspect: QAspect) => void;
}) {
  const segment = core.segments.find((s) => s.id === core.selectedId) ?? null;
  const hasTarget = Boolean(segment && core.selectedId);
  const reframe = normaliseReframe(segment?.fx?.reframe);
  const stabilize = normaliseStabilize(segment?.fx?.stabilize);

  const patchReframe = useCallback(
    (next: ReframeSettings) => onSegmentPatch({ reframe: next }),
    [onSegmentPatch],
  );
  const patchStabilize = useCallback(
    (next: StabilizeSettings) => onSegmentPatch({ stabilize: next }),
    [onSegmentPatch],
  );

  return (
    <div className="editor-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="panel-heading sticky top-0 z-10 bg-panel">
        <span>Reframe &amp; stabilise</span>
      </div>
      {!hasTarget && (
        <p className="border-b border-line px-3 py-2.5 text-[11px] leading-relaxed text-secondary">
          Select a video clip in the timeline, then keep the subject in frame or steady a shaky shot.
        </p>
      )}

      <Section
        title="Auto reframe"
        defaultOpen
        right={
          <button
            type="button"
            className="btn btn-outline btn-xs !px-1.5"
            aria-pressed={reframe.enabled}
            disabled={!hasTarget}
            onClick={() => patchReframe({ ...reframe, enabled: !reframe.enabled })}
          >
            {reframe.enabled ? "On" : "Off"}
          </button>
        }
      >
        <p className="text-[10px] leading-relaxed text-secondary">
          Finds the busiest part of each frame and re-crops it to the project&apos;s output shape.
        </p>
        <div>
          <p className="mb-1.5 flex items-center gap-1.5 text-[11px] text-secondary">
            <Frame size={11} /> Output shape
          </p>
          <div className="grid grid-cols-4 gap-1">
            {OUTPUT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`chip !justify-center ${core.aspect === preset.id ? "!border-ink !text-ink" : ""}`}
                title={`Set project canvas to ${preset.label}`}
                onClick={() => onAspect(preset.id)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
        <SliderRow
          label="Subject margin"
          value={reframe.margin}
          min={0}
          max={0.4}
          step={0.01}
          display={`${Math.round(reframe.margin * 100)}%`}
          disabled={!hasTarget || !reframe.enabled}
          onChange={(margin) => patchReframe({ ...reframe, margin })}
        />
        <SliderRow
          label="Crop strength"
          value={reframe.strength}
          min={0}
          max={1}
          step={0.01}
          display={`${Math.round(reframe.strength * 100)}%`}
          disabled={!hasTarget || !reframe.enabled}
          onChange={(strength) => patchReframe({ ...reframe, strength })}
        />
        <SliderRow
          label="Tracking smoothness"
          value={reframe.smooth}
          min={0}
          max={1}
          step={0.01}
          display={`${Math.round(reframe.smooth * 100)}%`}
          disabled={!hasTarget || !reframe.enabled}
          onChange={(smooth) => patchReframe({ ...reframe, smooth })}
        />
        <button
          type="button"
          className="btn btn-outline w-full !text-[10px]"
          disabled={!hasTarget}
          onClick={() => patchReframe({ ...DEFAULT_REFRAME, enabled: reframe.enabled })}
        >
          Reset reframe
        </button>
      </Section>

      <Section
        title="Stabilisation"
        defaultOpen
        right={
          <button
            type="button"
            className="btn btn-outline btn-xs !px-1.5"
            aria-pressed={stabilize.enabled}
            disabled={!hasTarget}
            onClick={() => patchStabilize({ ...stabilize, enabled: !stabilize.enabled })}
          >
            {stabilize.enabled ? "On" : "Off"}
          </button>
        }
      >
        <p className="text-[10px] leading-relaxed text-secondary">
          Compares neighbouring frames and counter-shakes the crop. Video clips only — stills have no motion to correct.
        </p>
        <SliderRow
          label="Correction strength"
          value={stabilize.strength}
          min={0}
          max={1}
          step={0.01}
          display={`${Math.round(stabilize.strength * 100)}%`}
          disabled={!hasTarget || !stabilize.enabled}
          onChange={(strength) => patchStabilize({ ...stabilize, strength })}
        />
        <SliderRow
          label="Extra crop"
          value={stabilize.zoom}
          min={0}
          max={0.35}
          step={0.01}
          display={`${Math.round(stabilize.zoom * 100)}%`}
          disabled={!hasTarget || !stabilize.enabled}
          onChange={(zoom) => patchStabilize({ ...stabilize, zoom })}
        />
        <SliderRow
          label="Correction smoothness"
          value={stabilize.smooth}
          min={0}
          max={1}
          step={0.01}
          display={`${Math.round(stabilize.smooth * 100)}%`}
          disabled={!hasTarget || !stabilize.enabled}
          onChange={(smooth) => patchStabilize({ ...stabilize, smooth })}
        />
        <button
          type="button"
          className="btn btn-outline w-full !text-[10px]"
          disabled={!hasTarget}
          onClick={() => patchStabilize({ ...DEFAULT_STABILIZE, enabled: stabilize.enabled })}
        >
          Reset stabilisation
        </button>
      </Section>

      <Section title="About these tools" defaultOpen={false}>
        <div className="flex items-start gap-2 text-[10px] leading-relaxed text-secondary">
          <ScanLine size={13} className="mt-0.5 shrink-0" />
          <span>
            Reframe uses local image contrast to estimate a subject, not semantic segmentation. It works well on
            high-contrast subjects and plain backgrounds; use the Cutout tools for pixel-accurate removal.
          </span>
        </div>
        <div className="flex items-start gap-2 text-[10px] leading-relaxed text-secondary">
          <Waves size={13} className="mt-0.5 shrink-0" />
          <span>
            Stabilisation estimates translation only. It cannot undo rotation, perspective or rolling shutter, and
            extreme shake may reveal the crop edge.
          </span>
        </div>
        <div className="flex items-start gap-2 text-[10px] leading-relaxed text-secondary">
          <Hand size={13} className="mt-0.5 shrink-0" />
          <span>
            Both tools apply to preview and canvas export alike. Changes are ordinary editor actions, so undo and redo
            work as expected.
          </span>
        </div>
      </Section>
    </div>
  );
}
