"use client";

import {
  AlertCircle,
  Download,
  Film,
  Link2,
  Loader2,
  RotateCcw,
  Sparkles,
  Upload,
} from "lucide-react";
import type { EditorCore } from "@/lib/editor/types";
import type { ReferenceStudio } from "@/lib/reference/studio";

/** Presentational panel — the decoded style lives in the studio hook so it
 * survives tool switches and responsive layout changes. */
export default function ReferencePanel({
  core,
  aiConfigured,
  studio,
}: {
  core: EditorCore;
  aiConfigured: boolean;
  studio: ReferenceStudio;
}) {
  const {
    url,
    setUrl,
    meta,
    profile,
    replay,
    replayOptions,
    setReplayOptions,
    replayNow,
    interpretation,
    options,
    setOptions,
    busy,
    stage,
    progress,
    error,
    dragging,
    setDragging,
    fileRef,
    decodeLink,
    pickFile,
    rebuild,
    reset,
    decodedStyle,
    applyDecodedStyle,
  } = studio;

  return (
    <div data-ui className="editor-scroll flex h-full flex-col overflow-y-auto">
      <div className="border-b border-line px-3 py-3">
        <div className="flex items-center gap-2">
          <Sparkles size={14} />
          <p className="text-[12px] font-semibold">Style & reference</p>
        </div>
        <p className="mt-1.5 text-[11px] leading-[1.5] text-secondary">
          Describe a style in the composer above — “beluga edit”, “hype short”, “cinematic vlog” — or copy
          a reference video's cut with a link or file below.
        </p>
        <p className="mt-1.5 flex items-center gap-1 text-[10px] text-secondary">
          {aiConfigured ? (
            <>
              <Download size={10} className="shrink-0" /> AI interpretation enabled
            </>
          ) : (
            "Local analysis works without a key. Add a provider in Settings for the AI style read."
          )}
        </p>
      </div>

      <div className="space-y-3 px-3 py-3">
        {decodedStyle && (
          <div className="border border-line bg-surface">
            <div className="flex items-start gap-2 border-b border-line px-2.5 py-2">
              <Film size={13} className="mt-px shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11px] font-semibold">{decodedStyle.recipe.name}</p>
                <p className="mt-0.5 text-[10px] leading-snug text-secondary">
                  {decodedStyle.recipe.summary}
                </p>
              </div>
              <span className="shrink-0 font-mono text-[9px] text-secondary">
                {Math.round(decodedStyle.confidence * 100)}%
              </span>
            </div>

            {decodedStyle.matched.length > 0 && (
              <div className="flex flex-wrap gap-1 px-2.5 pt-2">
                {decodedStyle.matched.map((hit) => (
                  <span key={hit} className="chip !text-[9px]">{hit}</span>
                ))}
                {decodedStyle.overrides.map((override) => (
                  <span key={override} className="chip !border-ink !text-[9px] !text-ink">
                    {override}
                  </span>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 gap-x-2 gap-y-1 px-2.5 py-2 font-mono text-[10px] text-secondary">
              {decodedStyle.readout.slice(1, 7).map((line) => (
                <span key={line} className="truncate" title={line}>{line}</span>
              ))}
            </div>

            {decodedStyle.recipe.audioNote && (
              <p className="border-t border-line px-2.5 py-2 text-[10px] leading-snug text-secondary">
                {decodedStyle.recipe.audioNote}
              </p>
            )}

            <div className="flex items-center gap-1 border-t border-line px-2.5 py-2.5">
              {decodedStyle.recipe.palette.map((color) => (
                <span
                  key={color}
                  className="h-4 flex-1 border border-line"
                  style={{ background: color }}
                  title={color}
                />
              ))}
            </div>

            <div className="border-t border-line p-2.5">
              <button
                type="button"
                onClick={applyDecodedStyle}
                className="btn btn-primary w-full"
                disabled={core.clips.length === 0}
              >
                <Sparkles size={13} /> Apply to my footage
              </button>
              {core.clips.length === 0 && (
                <p className="mt-1.5 text-[10px] leading-snug text-secondary">
                  Import clips in Media, then apply the style.
                </p>
              )}
            </div>
          </div>
        )}

        <div className="flex items-center gap-2 border-t border-line pt-3">
          <span className="label !mb-0 !text-secondary">Or decode a reference video</span>
        </div>

        <div>
          <label className="label !mb-1.5" htmlFor="reference-url">
            Reference link
          </label>
          <div className="flex gap-1.5">
            <input
              id="reference-url"
              className="field min-w-0 flex-1 !text-[11px]"
              placeholder="instagram.com/reel/… or tiktok.com/@…/video/…"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void decodeLink();
              }}
              disabled={busy}
            />
            <button
              type="button"
              className="btn btn-primary btn-xs shrink-0"
              onClick={() => void decodeLink()}
              disabled={busy}
              aria-label="Decode reference link"
            >
              {busy ? <Loader2 size={13} className="spin" /> : <Link2 size={13} />}
            </button>
          </div>
        </div>

        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            pickFile(event.dataTransfer.files[0]);
          }}
          className={`flex flex-col items-center gap-1 border border-dashed px-3 py-4 text-center transition-colors ${
            dragging ? "border-ink bg-subtle" : "border-line bg-surface"
          }`}
        >
          <Upload size={16} className="text-secondary" />
          <p className="text-[11px] font-medium">Drop a reference video</p>
          <p className="text-[10px] leading-snug text-secondary">
            Decodes its edit locally, then imports it for an exact replay
          </p>
          <input
            ref={fileRef}
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(event) => pickFile(event.target.files?.[0])}
          />
          <button
            type="button"
            className="btn btn-outline btn-xs mt-1"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
          >
            Choose file
          </button>
        </div>

        {busy && (
          <div className="border border-line bg-surface px-2.5 py-2">
            <div className="flex items-center justify-between text-[10px]">
              <span className="truncate text-secondary">{stage || "Working"}</span>
              <span className="font-mono">{progress}%</span>
            </div>
            <div className="mt-1.5 h-1 w-full bg-subtle">
              <div className="h-full bg-ink transition-[width]" style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}

        {error && (
          <div className="flex gap-2 border border-danger/20 bg-danger/5 px-2.5 py-2 text-[10px] leading-snug text-danger">
            <AlertCircle size={12} className="mt-px shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {meta?.note && !profile && (
          <p className="border border-line bg-subtle px-2.5 py-2 text-[10px] leading-snug text-secondary">
            {meta.note}
          </p>
        )}

        {meta && !profile && (
          <div className="min-w-0">
            <p className="truncate text-[11px] font-semibold">{meta.title}</p>
            {meta.thumbnail && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={meta.thumbnail} alt="" className="mt-2 aspect-video w-full object-cover" />
            )}
          </div>
        )}

        {profile && (
          <>
            <div className="border border-line bg-surface">
              {profile.contactSheet && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={profile.contactSheet}
                  alt="Contact sheet of sampled reference frames"
                  className="block w-full"
                />
              )}
              <div className="space-y-1.5 px-2.5 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[11px] font-semibold">{profile.title}</span>
                  <button
                    type="button"
                    onClick={reset}
                    className="icon-btn !h-5 !w-5 shrink-0"
                    aria-label="Clear reference"
                    title="Clear reference"
                  >
                    <RotateCcw size={11} />
                  </button>
                </div>
                {interpretation && (
                  <p className="text-[10px] leading-snug text-secondary">
                    <span className="font-semibold text-ink">{interpretation.name}:</span>{" "}
                    {interpretation.description}
                  </p>
                )}
                <div className="grid grid-cols-2 gap-x-2 gap-y-1 font-mono text-[10px] text-secondary">
                  <span>CUTS {profile.metrics.cutCount}</span>
                  <span>AVG {profile.avgShot.toFixed(2)}s</span>
                  <span>PACE {profile.pace.toUpperCase()}</span>
                  <span>FRAME {profile.aspect}</span>
                  <span>GRADE {interpretation?.filter ?? profile.filter}</span>
                  <span>CAPS {profile.captions ? "YES" : "NO"}</span>
                </div>
                <div className="flex items-center gap-1 pt-1">
                  {profile.palette.map((color) => (
                    <span
                      key={color}
                      className="h-4 flex-1 border border-line"
                      style={{ background: color }}
                      title={color}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="label">Rebuild options</p>
              {(
                [
                  ["matchPace", "Match pacing"],
                  ["applyFilter", "Apply decoded grade"],
                  ["carryTransitions", "Carry transitions"],
                  ["addCaptions", "Add captions"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex cursor-pointer items-center gap-2 text-[11px]">
                  <input
                    type="checkbox"
                    checked={options[key]}
                    onChange={(event) => setOptions((prev) => ({ ...prev, [key]: event.target.checked }))}
                    className="h-3 w-3 accent-black"
                  />
                  {label}
                </label>
              ))}
            </div>

            <button
              type="button"
              onClick={rebuild}
              className="btn btn-primary w-full"
              disabled={core.clips.length === 0}
            >
              <Film size={13} /> Rebuild on my footage
            </button>
            {core.clips.length === 0 && (
              <p className="text-[10px] leading-snug text-secondary">
                Import your clips in Media, then come back here to apply the style.
              </p>
            )}
          </>
        )}

        {replay && (
          <div className="border border-line bg-surface">
            <div className="flex items-start gap-2 border-b border-line px-2.5 py-2">
              <Film size={13} className="mt-px shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold">Exact replay</p>
                <p className="mt-0.5 text-[10px] leading-snug text-secondary">
                  The reference file becomes the timeline source, so its grade, effects and overlays
                  stay in the original frames.
                </p>
              </div>
              <span className="shrink-0 font-mono text-[9px] text-secondary">
                {Math.round(replay.confidence * 100)}%
              </span>
            </div>

            <div className="grid grid-cols-2 gap-x-2 gap-y-1 px-2.5 py-2 font-mono text-[10px] text-secondary">
              <span>DUR {replay.source.duration.toFixed(1)}s</span>
              <span>SHOTS {replay.shots.length}</span>
              <span>BPM {replay.beats.bpm || "—"}</span>
              <span>BEATS {replay.beats.times.length}</span>
              <span>FRAME {replay.source.width}×{replay.source.height}</span>
              <span>RHYTHM {replay.beats.source.toUpperCase()}</span>
            </div>

            {replay.global.effects.length > 0 && (
              <div className="flex flex-wrap gap-1 px-2.5">
                {replay.global.effects.map((effect) => (
                  <span key={effect.type} className="chip !text-[9px]" title={effect.note}>
                    {effect.type} {Math.round(effect.intensity * 100)}%
                  </span>
                ))}
              </div>
            )}

            {replay.overlays.length > 0 && (
              <p className="px-2.5 pt-2 text-[10px] leading-snug text-secondary">
                Overlay regions: {replay.overlays.map((overlay) => overlay.kind).join(", ")}
              </p>
            )}

            <div className="space-y-1 px-2.5 py-2">
              <p className="label">Replay structure</p>
              {(
                [
                  ["matchShots", "Split at decoded shots"],
                  ["matchTransitions", "Record decoded transitions (inactive)"],
                  ["matchBeats", "Add beat markers"],
                  ["matchOverlays", "Add editable overlay slots (hidden)"],
                  ["reapplyLook", "Re-apply decoded look (breaks fidelity)"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex cursor-pointer items-center gap-2 text-[11px]">
                  <input
                    type="checkbox"
                    checked={replayOptions[key]}
                    onChange={(event) =>
                      setReplayOptions((prev) => ({ ...prev, [key]: event.target.checked }))
                    }
                    className="h-3 w-3 accent-black"
                  />
                  {label}
                </label>
              ))}
            </div>

            <div className="border-t border-line p-2.5">
              <button
                type="button"
                onClick={replayNow}
                disabled={busy}
                className="btn btn-primary w-full"
              >
                <Film size={13} /> Replay reference exactly
              </button>
              <p className="mt-1.5 text-[10px] leading-snug text-secondary">
                Imported as editable media that stays on your device. Preview shows original frames;
                the MP4 export is re-encoded by the browser.
              </p>
            </div>

            <ul className="border-t border-line px-2.5 py-2 text-[10px] leading-snug text-secondary">
              {replay.notes.map((note) => (
                <li key={note} className="mt-1 first:mt-0">· {note}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
