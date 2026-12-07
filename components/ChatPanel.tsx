"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type RefObject } from "react";
import { CornerDownLeft, KeyRound, Loader2, Send, Sparkles, WandSparkles } from "lucide-react";
import type { ChatMessage } from "@/lib/assistant/types";

/** One-tap auto edits, offered when the chat is empty. All run locally. */
const AUTO_IDEAS: { label: string }[] = [
  { label: "Remove the silence" },
  { label: "Cut on the beat" },
  { label: "Split scenes" },
  { label: "Count from 1 to 10 with a pop" },
  { label: "Make a 30 second highlight" },
  { label: "Duck the music" },
];

export interface ChatChoice {
  id: string;
  index: number;
  name: string;
  duration: number;
}

interface ChatPanelProps {
  messages: ChatMessage[];
  busy: boolean;
  mode: "ai" | "local" | "checking";
  provider?: string | null;
  /** True when a server-side key exists, so "Add AI key" is only offered when there is none. */
  keyConfigured?: boolean;
  timelineOpen: boolean;
  canUndo: boolean;
  onSend: (text: string) => void;
  onToggleTimeline: () => void;
  onUndo: () => void;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
}

export default function ChatPanel({
  messages,
  busy,
  mode,
  provider,
  keyConfigured = false,
  onSend,
  inputRef,
}: ChatPanelProps) {
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, busy]);

  const submit = (text: string) => {
    const value = text.trim();
    if (!value || busy) return;
    onSend(value);
    setInput("");
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-panel">
      <div className="panel-heading">
        <span className="flex items-center gap-2">
          <Sparkles size={13} /> Assistant
        </span>
        <span className="max-w-[55%] truncate font-mono text-[9px] font-normal text-secondary">
          {mode === "checking"
            ? "checking…"
            : mode === "ai"
              ? `langgraph · ${provider ?? "AI"}`
              : "langgraph · local"}
        </span>
      </div>
      {mode === "local" && (
        <p className="flex shrink-0 items-center gap-1.5 border-b border-line bg-surface px-3 py-1.5 text-[10px] leading-relaxed text-secondary">
          <KeyRound size={11} className="shrink-0" />
          <span className="min-w-0 flex-1">
            {keyConfigured
              ? "Local planner answered this one — the model was slow or unusable. It covers cuts, captions, effects and grades."
              : "Local planner is editing — it covers cuts, captions, effects and grades."}
          </span>
          {!keyConfigured && (
            <Link href="/settings" className="focus-ring shrink-0 text-accent hover:underline">
              Add AI key
            </Link>
          )}
        </p>
      )}

      <div className="editor-scroll min-h-0 flex-1 overflow-y-auto px-3 py-4">
        {messages.length === 0 && (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center text-center">
            <span className="mb-3 flex h-10 w-10 items-center justify-center border border-line bg-surface text-secondary">
              <Sparkles size={17} />
            </span>
            <p className="text-[13px] font-semibold">Describe the edit. Watch it cut.</p>
            <p className="mt-1.5 max-w-[250px] text-[11px] leading-relaxed text-secondary">
              The auto edits run on your real media in this browser — no key needed. Your files never
              leave this device.
            </p>
            <div className="mt-3 grid max-w-[280px] grid-cols-1 gap-1.5">
              {AUTO_IDEAS.map((idea) => (
                <button
                  key={idea.label}
                  type="button"
                  className="chip !justify-start !text-[10px]"
                  onClick={() => submit(idea.label)}
                  disabled={busy}
                >
                  <WandSparkles size={11} className="shrink-0" /> {idea.label}
                </button>
              ))}
            </div>
            <p className="mt-2.5 max-w-[250px] font-mono text-[9px] leading-relaxed text-secondary/70">
              also: “green screen clip 1” · “add a dissolve” · “animate the title”
            </p>
          </div>
        )}

        <div className="space-y-3">
          {messages.map((msg) => (
            <div key={msg.id} className={`fade-in flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[90%]`}>
                <div
                  className={`px-3 py-2 text-[11px] leading-relaxed ${
                    msg.error
                      ? "border border-danger/30 bg-danger/5 text-danger"
                      : msg.role === "user"
                        ? "bg-ink text-onactive"
                        : "border border-line bg-surface"
                  }`}
                >
                  {msg.content}
                </div>
                {msg.plan && msg.plan.length > 0 && (
                  <div className="mt-1.5 border border-line bg-surface/60 px-2.5 py-2">
                    <span className="font-mono text-[9px] text-secondary">PLAN · {msg.plan.length} STEPS</span>
                    <ol className="mt-1 space-y-0.5">
                      {msg.plan.map((step, i) => (
                        <li key={`${step}-${i}`} className="flex gap-1.5 text-[10px] leading-relaxed text-secondary">
                          <span className="font-mono text-[9px] text-ink">{String(i + 1).padStart(2, "0")}</span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
                {msg.assets && msg.assets.length > 0 && (
                  <div className="mt-1.5 space-y-1">
                    {msg.assets.map((asset, i) => (
                      <div key={`${asset.page}-${i}`} className="flex items-center gap-2 border border-line bg-surface px-2 py-1.5">
                        {asset.thumb ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={asset.thumb} alt="" className="h-7 w-10 shrink-0 border border-line object-cover" />
                        ) : null}
                        <div className="min-w-0">
                          <a
                            href={asset.page}
                            target="_blank"
                            rel="noreferrer"
                            className="block truncate text-[10px] hover:underline"
                          >
                            {asset.title}
                          </a>
                          <span className="block truncate font-mono text-[9px] text-secondary">
                            {asset.sourceLabel} · {asset.license}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {msg.actions && msg.actions.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {msg.actions.map((label, i) => (
                      <span key={`${label}-${i}`} className="chip !text-[9px]">
                        {label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
          {busy && (
            <div className="flex items-center gap-2 text-[11px] text-secondary">
              <Loader2 size={13} className="spin" /> Editing the timeline…
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      <div className="shrink-0 border-t border-line p-3">
        <div className="rounded-xl bg-[#1a1a1a] p-2 transition-colors focus-within:bg-[#202020]">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit(input);
              }
            }}
            rows={2}
            placeholder="Describe a style or ask for an edit…"
            aria-label="Message Cue assistant"
            className="w-full resize-none border-0 bg-transparent px-1 py-1 text-[12px] leading-relaxed text-ink shadow-none outline-none ring-0 placeholder:text-neutral-500 focus:outline-none focus:ring-0"
          />
          <div className="flex items-center justify-between px-1 pt-1">
            <span className="flex items-center gap-1 font-mono text-[9px] text-neutral-500">
              <CornerDownLeft size={10} /> to send
            </span>
            <button
              type="button"
              onClick={() => submit(input)}
              disabled={!input.trim() || busy}
              className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-white text-black transition-opacity hover:opacity-90 disabled:bg-neutral-700 disabled:text-neutral-400"
              aria-label="Send message"
            >
              <Send size={12} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
