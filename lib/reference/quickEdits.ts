import { makeTextElement } from "@/lib/editor/factories";
import type { EditorCore, EditorElement } from "@/lib/editor/types";
import { buildTimeline, clipMap } from "@/lib/quick";

export type QuickEdit = "tighten" | "captions" | "cinematic" | "speed";

export const QUICK_EDITS: { id: QuickEdit; label: string; detail: string }[] = [
  { id: "tighten", label: "Tighten cuts", detail: "Trim 12% off every shot" },
  { id: "captions", label: "Caption it", detail: "One caption per shot" },
  { id: "cinematic", label: "Cinematic", detail: "Film grade + soft fades" },
  { id: "speed", label: "Punch up", detail: "25% faster pacing" },
];

/** Deterministic one-click edits — same editor state, no extra command vocabulary. */
export function applyQuickEdit(kind: QuickEdit, core: EditorCore): { core: EditorCore; label: string } | null {
  if (core.segments.length === 0) return null;
  const byId = clipMap(core.clips);
  const items = buildTimeline(core.segments, byId);

  if (kind === "tighten") {
    const segments = core.segments.map((seg) => {
      const clip = byId.get(seg.clipId);
      const length = seg.out - seg.in;
      const next = Math.max(0.25, length * 0.88);
      return {
        ...seg,
        out: Math.min(clip?.duration ?? seg.out, seg.in + next),
      };
    });
    return { core: { ...core, segments, playhead: 0 }, label: "Tightened every shot by 12%" };
  }

  if (kind === "captions") {
    const elements: EditorElement[] = items
      .filter((item) => item.duration >= 0.5)
      .map((item) => {
        const element = makeTextElement(
          item.clip.name.replace(/\.[^.]+$/, "").slice(0, 40),
          item.start,
          "caption",
        );
        return { ...element, duration: Math.min(item.duration - 0.05, 2.8) };
      });
    return {
      core: { ...core, elements, selectedElementId: null },
      label: `Added ${elements.length} captions`,
    };
  }

  if (kind === "cinematic") {
    const segments = core.segments.map((seg) => ({
      ...seg,
      fx: { ...seg.fx, filter: "film" as const, fadeIn: 0.15, fadeOut: 0.15 },
    }));
    return { core: { ...core, segments }, label: "Applied film grade with short fades" };
  }

  const segments = core.segments.map((seg) => ({
    ...seg,
    fx: { ...seg.fx, speed: Math.min(2, (seg.fx?.speed ?? 1) * 1.25) },
  }));
  return { core: { ...core, segments, playhead: 0 }, label: "Paced the cut 25% faster" };
}
