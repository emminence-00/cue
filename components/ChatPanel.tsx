"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { CornerDownLeft, Loader2, Send, Sparkles } from "lucide-react";
import type { ChatMessage } from "@/lib/assistant/types";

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
  choices: ChatChoice[];
  selectedId: string | null;
  timelineOpen: boolean;
  canUndo: boolean;
  onSend: (text: string) => void;
  onSelect: (id: string) => void;
  onToggleTimeline: () => void;
  onUndo: () => void;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
}

export default function ChatPanel({
  messages,
  busy,
  mode,
  provider,
  choices,
  selectedId,
  onSend,
  onSelect,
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

      <div className="editor-scroll min-h-0 flex-1 overflow-y-auto px-3 py-4">
        {messages.length === 0 && (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center text-center">
            <span className="mb-3 flex h-10 w-10 items-center justify-center border border-line bg-surface text-secondary">
              <Sparkles size={17} />
            </span>
            <p className="text-[13px] font-semibold">Describe a style. Watch it cut.</p>
            <p className="mt-1.5 max-w-[250px] text-[11px] leading-relaxed text-secondary">
              Say “create a beluga discord edit” — Cue decodes the cuts, captions and grade onto
              your clips. Your files never leave this device.
            </p>
            <p className="mt-2 max-w-[250px] font-mono text-[9px] leading-relaxed text-secondary/70">
              try: “green screen clip 1” · “add a dissolve” · “animate the title” · “split at the playhead”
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

      <div className="shrink-0 border-t border-line p-2.5">
        {choices.length > 0 && (
          <div className="mb-2 flex items-center gap-2">
            <span className="shrink-0 font-mono text-[9px] text-secondary">TARGET</span>
            <select
              value={selectedId ?? ""}
              onChange={(e) => onSelect(e.target.value)}
              className="field !text-[10px]"
              aria-label="Choose a clip to edit"
            >
              <option value="">No clip selected</option>
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.index}. {c.name} · {c.duration.toFixed(1)}s
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="border border-line bg-surface p-1.5 focus-within:border-ink">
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
            className="w-full resize-none bg-transparent px-1 py-0.5 text-[11px] leading-relaxed outline-none placeholder:text-secondary/70"
          />
          <div className="flex items-center justify-between px-1">
            <span className="flex items-center gap-1 font-mono text-[9px] text-secondary">
              <CornerDownLeft size={10} /> to send
            </span>
            <button
              type="button"
              onClick={() => submit(input)}
              disabled={!input.trim() || busy}
              className="icon-btn bg-ink !text-onactive hover:!bg-secondary disabled:!opacity-30"
              aria-label="Send message"
            >
              <Send size={11} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
