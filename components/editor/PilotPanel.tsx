"use client";

import { useState } from "react";
import { CornerDownLeft, Sparkles, WandSparkles } from "lucide-react";
import { DEFAULT_COLOR_GRADE } from "@/lib/editor/color";
import { DEFAULT_REFRAME, DEFAULT_STABILIZE } from "@/lib/editor/frameTools";
import type { EditorAction, EditorCore } from "@/lib/editor/types";
import { Section } from "./ui";

const EXAMPLES = [
  "Tighten cuts",
  "Clean up the audio",
  "Add beat markers",
  "Freeze this frame",
  "Make it black and white",
  "Steady this shot",
  "Reframe for vertical",
  "Mute",
];

interface Result {
  actions: EditorAction[];
  message: string;
}

/** Deterministic, offline intent mapping — no key, no upload, real editor actions. */
function plan(text: string, core: EditorCore, onBeats: (clipId: string) => void): Result {
  const request = text.toLowerCase().trim();
  const selected = core.selectedId;
  const segment = core.segments.find((s) => s.id === selected) ?? null;
  const audioClips = core.audioLayers
    .map((layer) => layer.clipId)
    .filter((id, index, all) => all.indexOf(id) === index);
  const beats = () => {
    const clipId = audioClips[0] ?? core.clips.find((c) => c.kind === "audio")?.id;
    if (clipId) onBeats(clipId);
    return clipId ? "Beat markers added to the timeline." : "No audio clip to analyse yet.";
  };

  if (/beat|rhythm|bpm/.test(request)) return { actions: [], message: beats() };
  if (/tighten|remove short|cut the pauses/.test(request)) {
    const short = core.segments.filter((s) => {
      const clip = core.clips.find((c) => c.id === s.clipId);
      const duration = (s.out - s.in) / (s.fx?.speed ?? 1);
      return duration < 0.3 && core.segments.length > 1 && !clip?.peaks;
    });
    return {
      actions: short.map((s) => ({ type: "remove", id: s.id })),
      message: short.length
        ? `Removed ${short.length} very short cut${short.length > 1 ? "s" : ""}.`
        : "No sub-0.3s cuts to remove.",
    };
  }
  if (/clean up.*audio|denoise|noise remov|voice enhanc/.test(request)) {
    return {
      actions: core.audioLayers.map((layer) => ({
        type: "updateAudioLayer" as const,
        id: layer.id,
        patch: { noiseReduction: 0.7, normalize: true },
      })),
      message: `Applied noise reduction and loudness normalisation to ${core.audioLayers.length} audio layer(s).`,
    };
  }
  if (/freeze|hold (this )?frame|still frame/.test(request)) {
    if (!segment) return { actions: [], message: "Select a clip first." };
    return { actions: [{ type: "setSegmentFlags", id: segment.id, patch: { freeze: true } }], message: "Froze the selected clip on its first frame." };
  }
  if (/reverse|backwards/.test(request)) {
    if (!segment) return { actions: [], message: "Select a clip first." };
    return { actions: [{ type: "setSegmentFlags", id: segment.id, patch: { reverse: true } }], message: "Reversed the selected clip." };
  }
  if (/stabilis|steady|remove shake|reduce shake/.test(request)) {
    if (!segment) return { actions: [], message: "Select a clip first." };
    return {
      actions: [{ type: "setSegmentFlags", id: segment.id, patch: { stabilize: { ...DEFAULT_STABILIZE, enabled: true } } }],
      message: "Enabled motion-based stabilisation on the selected clip.",
    };
  }
  if (/reframe|vertical crop|keep (the )?subject|9:16/.test(request)) {
    if (!segment) return { actions: [], message: "Select a clip first." };
    const actions: EditorAction[] = [
      { type: "setSegmentFlags", id: segment.id, patch: { reframe: { ...DEFAULT_REFRAME, enabled: true } } },
    ];
    if (/vertical|9:16|portrait/.test(request)) actions.push({ type: "aspect", value: "9:16" });
    return { actions, message: "Enabled auto reframe and kept the subject in crop." };
  }
  if (/black and white|mono|grayscale/.test(request)) {
    if (!segment) return { actions: [], message: "Select a clip first." };
    return { actions: [{ type: "segmentFX", id: segment.id, patch: { filter: "mono" } }], message: "Applied the Mono filter." };
  }
  if (/reset (the )?(colour|color|grade)/.test(request)) {
    if (!segment) return { actions: [], message: "Select a clip first." };
    return { actions: [{ type: "segmentFX", id: segment.id, patch: { grade: DEFAULT_COLOR_GRADE } }], message: "Reset the manual colour grade." };
  }
  if (/speed up|faster/.test(request)) {
    if (!segment) return { actions: [], message: "Select a clip first." };
    const speed = Math.min(4, (segment.fx?.speed ?? 1) * 1.5);
    return { actions: [{ type: "segmentFX", id: segment.id, patch: { speed } }], message: `Set speed to ${speed.toFixed(2)}×.` };
  }
  if (/slow down|slower/.test(request)) {
    if (!segment) return { actions: [], message: "Select a clip first." };
    const speed = Math.max(0.25, (segment.fx?.speed ?? 1) / 1.5);
    return { actions: [{ type: "segmentFX", id: segment.id, patch: { speed } }], message: `Set speed to ${speed.toFixed(2)}×.` };
  }
  if (/unmute|sound on/.test(request)) return { actions: [{ type: "muted", value: false }], message: "Unmuted the project." };
  if (/mute|sound off/.test(request)) return { actions: [{ type: "muted", value: true }], message: "Muted the project." };
  if (/duplicate|copy (this|the) clip/.test(request)) {
    if (!segment) return { actions: [], message: "Select a clip first." };
    return { actions: [{ type: "duplicate", id: segment.id }], message: "Duplicated the selected clip." };
  }
  const split = request.match(/split(?:\s+at)?\s+(\d+(?:\.\d+)?)/);
  if (split) {
    return { actions: [{ type: "split", at: Number(split[1]) }], message: `Split at ${split[1]}s.` };
  }
  const nth = request.match(/(?:delete|remove)\s+(?:clip\s*)?(\d+)/);
  if (nth) {
    const target = core.segments[Number(nth[1]) - 1];
    return target
      ? { actions: [{ type: "remove", id: target.id }], message: `Removed clip ${nth[1]}.` }
      : { actions: [], message: `There is no clip ${nth[1]}.` };
  }
  return {
    actions: [],
    message: "I can tighten cuts, split at a time, remove/duplicate clips, mute, freeze or reverse the selected clip, change speed, apply Mono, reset the grade, clean up audio, add beat markers, steady a shot and reframe for vertical.",
  };
}

export default function PilotPanel({
  core,
  onAction,
  onNotice,
  onBeats,
}: {
  core: EditorCore;
  onAction: (action: EditorAction) => void;
  onNotice: (message: string) => void;
  onBeats: (clipId: string) => void;
}) {
  const [text, setText] = useState("");
  const [last, setLast] = useState("");

  const run = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    const result = plan(trimmed, core, onBeats);
    if (result.actions.length) onAction({ type: "batch", actions: result.actions });
    setLast(result.message);
    onNotice(result.message);
    setText("");
  };

  return (
    <div className="editor-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="panel-heading sticky top-0 z-10 bg-panel">
        <span>EditPilot</span>
      </div>
      <div className="border-b border-line px-3 py-3">
        <label className="block" htmlFor="pilot-command">
          <span className="label">Tell Cue what to change</span>
          <textarea
            id="pilot-command"
            className="field min-h-[74px] resize-none"
            value={text}
            placeholder="e.g. tighten cuts, add beat markers, freeze this frame…"
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                run(text);
              }
            }}
          />
        </label>
        <button type="button" className="btn btn-primary mt-2 w-full" onClick={() => run(text)} disabled={!text.trim()}>
          <Sparkles size={12} /> Run instruction <CornerDownLeft size={11} />
        </button>
        {last && <p className="mt-2 border-l-2 border-ink pl-2 text-[10px] leading-relaxed text-secondary">{last}</p>}
      </div>

      <Section title="Try these" defaultOpen>
        <div className="grid gap-1.5">
          {EXAMPLES.map((example) => (
            <button key={example} type="button" className="chip !justify-start" onClick={() => run(example)}>
              <WandSparkles size={11} /> {example}
            </button>
          ))}
        </div>
      </Section>

      <Section title="What this can do" defaultOpen={false}>
        <p className="text-[10px] leading-relaxed text-secondary">
          EditPilot runs locally and turns plain English into the same typed, undoable commands the timeline
          toolbar uses. It never uploads your media. Model-driven instruction following is available in the
          Assistant when a provider key is configured.
        </p>
      </Section>
    </div>
  );
}
