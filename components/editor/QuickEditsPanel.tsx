"use client";

import { Check, Wand2 } from "lucide-react";
import { QUICK_EDITS, type QuickEdit } from "@/lib/reference/quickEdits";
import type { EditorCore } from "@/lib/editor/types";

/**
 * One-tap deterministic edits. They run on the timeline that is already cut —
 * no key, no upload, one undo each. This is the mode the old stacked panel
 * buried at the bottom of Style & reference.
 */
export default function QuickEditsPanel({
  core,
  onApply,
}: {
  core: EditorCore;
  onApply: (kind: QuickEdit) => void;
}) {
  const ready = core.segments.length > 0;

  return (
    <div className="flex flex-col">
      <div className="border-b border-line px-3 py-3">
        <p className="flex items-center gap-2 text-[12px] font-semibold">
          <Wand2 size={14} /> One-tap edits
        </p>
        <p className="mt-1.5 text-[11px] leading-[1.5] text-secondary">
          Deterministic finishing passes over the cut you already have. They run locally — no key,
          no upload, and each one is a single undo.
        </p>
      </div>

      <div className="space-y-1.5 px-3 py-3">
        {QUICK_EDITS.map((edit) => (
          <button
            key={edit.id}
            type="button"
            disabled={!ready}
            onClick={() => onApply(edit.id)}
            title={edit.detail}
            className="btn btn-outline w-full justify-start !px-2.5 disabled:opacity-40"
          >
            <Check size={12} className="shrink-0" />
            <span className="ml-2 min-w-0 flex-1 text-left">
              <span className="block truncate text-[11px]">{edit.label}</span>
              <span className="block truncate text-[9px] font-normal text-secondary">
                {edit.detail}
              </span>
            </span>
          </button>
        ))}
        {!ready && (
          <p className="pt-1 text-[10px] leading-relaxed text-secondary">
            Put a clip on the timeline first — these edits work on the cut that is already there.
          </p>
        )}
      </div>
    </div>
  );
}