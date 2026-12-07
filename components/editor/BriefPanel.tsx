"use client";

import { useCallback, useState } from "react";
import { Clapperboard, FileText, Loader2, Music2 } from "lucide-react";
import { MAX_BRIEF_RUNTIME, MIN_BRIEF_RUNTIME, type BriefRequest } from "@/lib/brief/types";
import { clampRuntime } from "@/lib/brief/plan";
import { Section, SliderRow } from "./ui";

const SCRIPT_PLACEHOLDER = `Scene 1: Hook (0:00 – 0:25)
[Visual: a school desk in an empty classroom, soft light]
Narrator: "Imagine being told you're not allowed to go to school."

Scene 2: Early Life (0:25 – 1:05)
[Visual: green valleys and mountains of Swat, Pakistan]
Narrator: "Malala Yousafzai was born in 1997, in Pakistan's Swat Valley."`;

const EXAMPLES = [
  "the moon landing",
  "malala yousafzai",
  "climate change",
  "kyoto in spring",
];

export default function BriefPanel({
  onBuild,
  onBuildFromScript,
  busy,
  error,
}: {
  onBuild: (request: BriefRequest) => Promise<void>;
  onBuildFromScript: (script: string, music: boolean) => Promise<void>;
  busy: string | null;
  error: string | null;
}) {
  const [topic, setTopic] = useState("");
  const [script, setScript] = useState("");
  const [runtime, setRuntime] = useState(90);
  const [music, setMusic] = useState(true);

  const submit = useCallback(async () => {
    const trimmed = topic.trim();
    if (!trimmed) return;
    await onBuild({ topic: trimmed, runtime: clampRuntime(runtime), music });
  }, [music, onBuild, runtime, topic]);

  return (
    <div className="editor-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="panel-heading sticky top-0 z-10 bg-panel">
        <span>Brief → cut</span>
      </div>

      {busy && (
        <div
          className="flex items-center gap-2 border-b border-line px-3 py-2 text-[11px] text-ink"
          role="status"
          aria-live="polite"
        >
          <Loader2 size={12} className="animate-spin" />
          {busy}
        </div>
      )}

      {error && (
        <p className="border-b border-line px-3 py-2 text-[11px] leading-relaxed" style={{ color: "var(--color-danger, #f66)" }}>
          {error}
        </p>
      )}

      <Section title="The brief" defaultOpen>
        <p className="text-[10px] leading-relaxed text-secondary">
          Give a topic and a runtime. Cue plans the beats, pulls freely licensed stills or clips for each one, adds slow
          motion and captions, and lays the whole cut on the timeline as one undoable step. It cannot generate or film
          new footage — a topic with no free media comes back with the beats that do exist.
        </p>
        <label className="block">
          <span className="mb-1 block text-[11px] text-secondary">Topic</span>
          <textarea
            className="field !w-full !min-h-[72px] !py-2.5 text-[12px]"
            rows={3}
            placeholder="e.g. malala yousafzai"
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !busy) {
                event.preventDefault();
                void submit();
              }
            }}
            aria-label="Brief topic"
          />
        </label>
        <div className="flex flex-wrap gap-1">
          {EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              className="chip !text-[10px]"
              disabled={Boolean(busy)}
              onClick={() => setTopic(example)}
            >
              {example}
            </button>
          ))}
        </div>
        <SliderRow
          label="Target runtime"
          value={runtime}
          min={MIN_BRIEF_RUNTIME}
          max={MAX_BRIEF_RUNTIME}
          step={15}
          display={`${Math.floor(runtime / 60)}:${String(runtime % 60).padStart(2, "0")}`}
          disabled={Boolean(busy)}
          onChange={setRuntime}
        />
        <label className="flex items-center gap-2 text-[11px]">
          <input
            type="checkbox"
            checked={music}
            disabled={Boolean(busy)}
            onChange={(event) => setMusic(event.target.checked)}
            aria-label="Add music"
          />
          <Music2 size={12} /> Add a freely licensed music bed
        </label>
        <button
          type="button"
          className="btn btn-outline w-full !text-[10px]"
          disabled={Boolean(busy) || topic.trim().length < 2}
          onClick={() => void submit()}
        >
          <Clapperboard size={12} /> Build the cut
        </button>
      </Section>

      <Section title="From a script" defaultOpen={false}>
        <p className="text-[10px] leading-relaxed text-secondary">
          Paste a narration script and Cue builds exactly that: each scene’s beats, your own sentences as captions, and
          the closing quote as the final card. No AI planning, so it starts instantly.
        </p>
        <textarea
          className="field !w-full !py-2 text-[10px] leading-relaxed"
          rows={9}
          placeholder={SCRIPT_PLACEHOLDER}
          value={script}
          onChange={(event) => setScript(event.target.value)}
          aria-label="Narration script"
          spellCheck={false}
        />
        <label className="flex items-center gap-2 text-[11px]">
          <input
            type="checkbox"
            checked={music}
            disabled={Boolean(busy)}
            onChange={(event) => setMusic(event.target.checked)}
            aria-label="Add music to the scripted cut"
          />
          <Music2 size={12} /> Add a music bed
        </label>
        <button
          type="button"
          className="btn btn-outline w-full !text-[10px]"
          disabled={Boolean(busy) || script.trim().length < 40}
          onClick={() => void onBuildFromScript(script.trim(), music)}
        >
          <FileText size={12} /> Build from script
        </button>
      </Section>

      <Section title="What it does" defaultOpen={false}>
        <div className="flex items-start gap-2 text-[10px] leading-relaxed text-secondary">
          <Clapperboard size={13} className="mt-0.5 shrink-0" />
          <span>
            Beats are searched one by one — footage first, stills as a fallback, because free libraries carry few
            named people or places. Each still gets a slow zoom and drift; captions come from the plan and only state
            what the planner was confident about.
          </span>
        </div>
        <div className="flex items-start gap-2 text-[10px] leading-relaxed text-secondary">
          <Music2 size={13} className="mt-0.5 shrink-0" />
          <span>
            Music is a licensed free track from the same providers the Music tool uses, faded in and out, placed on
            audio lane 1. Skip it if you plan to add your own.
          </span>
        </div>
        <p className="text-[10px] leading-relaxed text-secondary">
          Without an AI key the beat planner still runs — equal-length beats with a title card, no invented facts.
        </p>
      </Section>
    </div>
  );
}