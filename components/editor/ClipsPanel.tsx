"use client";

import {
  AlertCircle,
  Camera,
  Download,
  Eye,
  EyeOff,
  Film,
  Loader2,
  RotateCcw,
  Scissors,
} from "lucide-react";
import { useState } from "react";
import type { ClipImporter } from "@/lib/clips/studio";
import { STILL_INTERVAL } from "@/lib/clips/import";

/** Presentational panel; the import lives in the hook so tool switches keep it. */
export default function ClipsPanel({
  importer,
  geminiKey,
  onGeminiKey,
}: {
  importer: ClipImporter;
  geminiKey: string;
  onGeminiKey: (value: string) => void;
}) {
  const [showKey, setShowKey] = useState(false);
  const { url, setUrl, read, busy, stage, error, atPlayhead, setAtPlayhead, runImport, clear } = importer;

  return (
    <div className="editor-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="panel-heading sticky top-0 z-10 bg-panel">
        <span>Clips from links</span>
      </div>

      <div className="space-y-3 px-3 py-3">
        <p className="text-[11px] leading-relaxed text-secondary">
          Paste a YouTube or TikTok link and Cue imports the clip as ordinary local media. It then samples a
          still every {STILL_INTERVAL}s, finds the post&apos;s own cuts, and, with a vision key, reads each
          frame, so the assistant knows what the footage shows and where the original editor cut before it
          touches the timeline.
        </p>

        <div>
          <label className="label !mb-1.5" htmlFor="clip-link">
            YouTube or TikTok link
          </label>
          <div className="flex gap-1.5">
            <input
              id="clip-link"
              className="field min-w-0 flex-1 !text-[11px]"
              placeholder="youtube.com/shorts/… or tiktok.com/@…/video/…"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void runImport();
              }}
              disabled={busy}
            />
            <button
              type="button"
              className="btn btn-primary btn-xs shrink-0"
              onClick={() => void runImport()}
              disabled={busy || !url.trim()}
              aria-label="Import clip from link"
            >
              {busy ? <Loader2 size={13} className="spin" /> : <Download size={13} />}
            </button>
          </div>
          <p className="mt-1.5 text-[10px] leading-snug text-secondary">
            Only public posts. If a platform refuses the stream, Cue says so; dropping the same file onto the
            editor uses the identical local decode path.
          </p>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-[11px]">
          <input
            type="checkbox"
            checked={atPlayhead}
            onChange={(event) => setAtPlayhead(event.target.checked)}
            className="h-3 w-3 accent-black"
          />
          Place at the playhead (otherwise append to the end)
        </label>

        <div>
          <span className="mb-1 flex items-center justify-between text-[11px]">
            <span className="flex items-center gap-1.5 text-secondary">
              <Eye size={11} /> Vision key (Google Gemini)
            </span>
            <button
              type="button"
              className="text-[10px] text-secondary hover:text-ink"
              onClick={() => setShowKey((current) => !current)}
              aria-label={showKey ? "Hide vision key" : "Show vision key"}
            >
              {showKey ? <EyeOff size={12} /> : <Eye size={12} />}
            </button>
          </span>
          <input
            type={showKey ? "text" : "password"}
            className="field !w-full !px-2 font-mono text-[10px]"
            value={geminiKey}
            placeholder="Paste key"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => onGeminiKey(event.target.value)}
            aria-label="Gemini API key"
          />
          <span className="mt-1 block text-[10px] leading-relaxed text-secondary">
            Held in this tab&apos;s memory only. Each still goes straight from your browser to Google; Cue never
            receives the key or the frame. No key? The import still works; the shot sheet keeps the cut map and
            skips the sentences.
          </span>
        </div>

        {busy && (
          <div className="border border-line bg-surface px-2.5 py-2 text-[10px] text-ink" role="status" aria-live="polite">
            <span className="flex items-center gap-2">
              <Loader2 size={12} className="spin" /> {stage || "Working"}
            </span>
          </div>
        )}

        {error && (
          <div className="flex gap-2 border border-danger/20 bg-danger/5 px-2.5 py-2 text-[10px] leading-snug text-danger">
            <AlertCircle size={12} className="mt-px shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {read && (
          <>
            <div className="border border-line bg-surface">
              <div className="flex items-start gap-2 border-b border-line px-2.5 py-2">
                <Film size={13} className="mt-px shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-semibold">{read.source.title || read.clip.name}</p>
                  <p className="mt-0.5 text-[10px] leading-snug text-secondary">
                    {read.source.author ? `${read.source.author} · ` : ""}
                    {read.clip.duration.toFixed(1)}s · {read.clip.width}×{read.clip.height} ·{" "}
                    {read.source.platform === "tiktok" ? "TikTok" : "YouTube"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={clear}
                  className="icon-btn !h-5 !w-5 shrink-0"
                  aria-label="Clear import"
                  title="Clear import"
                >
                  <RotateCcw size={11} />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-x-2 gap-y-1 px-2.5 py-2 font-mono text-[10px] text-secondary">
                <span>STILLS {read.stills.length}</span>
                <span>CUTS {read.cuts.length}</span>
                <span>SHOTS {read.shots.length}</span>
                <span>{read.described ? "VISION ON" : "VISION OFF"}</span>
              </div>
            </div>

            {read.stills.length > 0 && (
              <div className="grid grid-cols-2 gap-1.5">
                {read.stills.map((still) => (
                  <figure key={still.at} className="border border-line bg-surface">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={still.image} alt={`Frame at ${still.at.toFixed(0)}s`} className="block w-full" />
                    <figcaption className="px-1.5 py-1.5">
                      <span className="font-mono text-[9px] text-secondary">{still.at.toFixed(0)}s</span>
                      <p className="mt-0.5 text-[10px] leading-snug text-ink">
                        {still.note ?? "not read: add a vision key"}
                      </p>
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}

            <div className="border border-line bg-surface px-2.5 py-2">
              <p className="flex items-center gap-1.5 text-[10px] font-semibold">
                <Scissors size={11} /> Cut points
              </p>
              <p className="mt-1 font-mono text-[10px] leading-relaxed text-secondary">
                {read.cuts.length
                  ? read.cuts.map((cut) => `${cut.toFixed(1)}s`).join(", ")
                  : "no hard cuts detected, one continuous shot"}
              </p>
            </div>

            <div className="border border-line bg-viewer px-2.5 py-2">
              <p className="flex items-center gap-1.5 text-[10px] font-semibold">
                <Camera size={11} /> Shot sheet stored on the clip
              </p>
              <p className="mt-1 text-[10px] leading-relaxed text-secondary">{read.shotSheet}</p>
              <p className="mt-1.5 text-[10px] leading-snug text-secondary">
                The assistant reads this when you ask for edits on the imported clip, so splits land on the
                original cuts instead of mid-action. Shot boundaries also sit on the timeline as markers.
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}