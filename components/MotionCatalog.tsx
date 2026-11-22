"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Download,
  ExternalLink,
  Info,
  Play,
  RotateCcw,
  Search,
  Shapes,
  X,
} from "lucide-react";
import {
  MOTION_CATALOG,
  MOTION_GROUPS,
  type MotionTemplateEntry,
} from "@/lib/motion-catalog";

const GROUP_LABELS: Record<string, string> = {
  art: "Art & photo",
  explainer: "Knowledge",
  industry: "Industry",
  innovation: "Innovation",
  life: "Life",
  open: "Open beta",
  product: "Brand & product",
  talk: "Talking head",
};

/** Catalog media lives on third-party hosts; same-origin proxies avoid hotlink and CORS issues. */
const proxiedPoster = (url: string) => `/api/media/image?url=${encodeURIComponent(url)}`;
const proxiedDemo = (url: string) => `/api/reference/media?url=${encodeURIComponent(url)}`;

function Poster({ entry }: { entry: MotionTemplateEntry }) {
  const [failed, setFailed] = useState(false);
  const ratio =
    entry.width && entry.height ? `${entry.width} / ${entry.height}` : "16 / 9";

  return (
    <div
      className="relative overflow-hidden border-b border-line bg-subtle"
      style={{ aspectRatio: ratio }}
    >
      {failed ? (
        <div className="flex h-full items-center justify-center text-mute">
          <Shapes size={22} />
        </div>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={proxiedPoster(entry.poster)}
          alt={`${entry.title} preview still`}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
      )}
      <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent" />
      <div className="pointer-events-none absolute inset-x-2.5 top-2.5 flex items-start justify-between gap-2">
        <span className="rounded border border-white/15 bg-black/65 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.08em] text-white/90 backdrop-blur-sm">
          {GROUP_LABELS[entry.group] ?? entry.group}
        </span>
        <span className="rounded border border-white/15 bg-black/65 px-2 py-0.5 font-mono text-[9px] text-white/80 backdrop-blur-sm">
          {entry.ratio || `${entry.width}×${entry.height}`}
        </span>
      </div>
      <span className="pointer-events-none absolute bottom-2.5 left-2.5 flex items-center gap-1.5 rounded border border-white/15 bg-black/65 px-2 py-1 text-[10px] font-medium text-white/90 opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
        <Play size={10} fill="currentColor" /> Preview demo
      </span>
    </div>
  );
}

function DemoDialog({
  entry,
  onClose,
}: {
  entry: MotionTemplateEntry;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const downloadHref = entry.downloadUrl ?? entry.website;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm sm:p-8"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${entry.title} demo`}
        className="editor-scroll card max-h-full w-full max-w-4xl overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-4 px-5 pt-4">
          <div className="min-w-0">
            <p className="label !mb-1">Motion catalog / Demo</p>
            <h2 className="truncate text-[16px] font-semibold tracking-[-0.02em]">
              {entry.title}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="focus-ring flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] text-mute hover:bg-raised hover:text-paper"
            aria-label="Close demo"
          >
            <X size={16} />
          </button>
        </div>

        <div className="mt-4 bg-black">
          <video
            controls
            playsInline
            preload="metadata"
            poster={proxiedPoster(entry.poster)}
            className="mx-auto max-h-[58vh] w-full object-contain"
          >
            <source src={proxiedDemo(entry.demo)} type="video/mp4" />
            Your browser cannot play this demo.
          </video>
        </div>

        <div className="px-5 pb-5 pt-4">
          <p className="text-[12px] leading-relaxed text-mute">{entry.summary}</p>
          <div className="mt-3 flex flex-wrap gap-1.5 font-mono text-[9px] text-mute">
            <span className="chip !text-[9px]">{entry.version || "version n/a"}</span>
            <span className="chip !text-[9px]">
              {entry.width}×{entry.height} · {entry.fps}fps
            </span>
            <span className="chip !text-[9px]">
              {entry.availability === "download-available"
                ? "direct package"
                : "official page"}
            </span>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <a
              href={downloadHref}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-primary focus-ring"
            >
              <Download size={14} />
              {entry.downloadUrl ? "Download .motion" : "Open official page"}
            </a>
            <a
              href={entry.repository}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-outline focus-ring"
            >
              <ExternalLink size={14} />
              Technical notes
            </a>
            {entry.recipeId && (
              <Link href={`/editor?template=${entry.recipeId}`} className="btn btn-ghost focus-ring">
                <Play size={13} />
                Use a Cue recipe
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function MotionCatalog() {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("all");
  const [orientation, setOrientation] = useState("all");
  const [visible, setVisible] = useState(24);
  const [preview, setPreview] = useState<MotionTemplateEntry | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return MOTION_CATALOG.filter((entry) => {
      if (group !== "all" && entry.group !== group) return false;
      if (orientation !== "all" && entry.orientation !== orientation) return false;
      if (!q) return true;
      return [entry.title, entry.summary, entry.group, entry.repository, entry.id]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [query, group, orientation]);

  useEffect(() => setVisible(24), [query, group, orientation]);

  const shown = filtered.slice(0, visible);
  const hasFilters = query !== "" || group !== "all" || orientation !== "all";

  function reset() {
    setQuery("");
    setGroup("all");
    setOrientation("all");
  }

  return (
    <div className="mt-7">
      <div className="card flex items-start gap-3 p-4">
        <Info size={16} className="mt-0.5 shrink-0 text-mute" />
        <p className="text-[12px] leading-relaxed text-mute">
          Browsing <span className="font-semibold text-paper">{MOTION_CATALOG.length} community templates</span>{" "}
          from the MotionGit catalog. Posters, demos and download links stay on their original sites.
          Cue does not open or render <span className="font-mono">.motion</span> packages — use a
          native recipe from the Recipes tab for an editable timeline edit.
        </p>
      </div>

      <div className="mt-5 flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative max-w-[420px] flex-1">
          <Search
            size={14}
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mute"
          />
          <input
            className="field !pl-10"
            placeholder="Search titles, styles or template IDs…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Search the motion catalog"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="field w-auto min-w-[150px]"
            value={group}
            onChange={(event) => setGroup(event.target.value)}
            aria-label="Filter by category"
          >
            <option value="all">All categories</option>
            {MOTION_GROUPS.map((item) => (
              <option key={item} value={item}>
                {GROUP_LABELS[item] ?? item}
              </option>
            ))}
          </select>
          <select
            className="field w-auto min-w-[130px]"
            value={orientation}
            onChange={(event) => setOrientation(event.target.value)}
            aria-label="Filter by orientation"
          >
            <option value="all">Any frame</option>
            <option value="landscape">Landscape</option>
            <option value="portrait">Portrait</option>
          </select>
          {hasFilters && (
            <button onClick={reset} className="btn btn-ghost focus-ring" title="Clear filters">
              <RotateCcw size={13} />
              Reset
            </button>
          )}
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between font-mono text-[10px] text-mute">
        <span>
          {filtered.length} of {MOTION_CATALOG.length} templates
        </span>
        <span>demos stream from motiongit.com &amp; openaicut.com</span>
      </div>

      {shown.length === 0 ? (
        <div className="card mt-5 flex flex-col items-center justify-center py-20 text-center">
          <Shapes size={26} className="text-mute" />
          <p className="mt-4 text-[14px] font-semibold">No templates match</p>
          <p className="mt-1 text-[12px] text-mute">Try a different word or clear the filters.</p>
          <button onClick={reset} className="btn btn-outline focus-ring mt-5">
            Clear filters
          </button>
        </div>
      ) : (
        <>
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((entry) => (
              <button
                key={entry.id}
                onClick={() => setPreview(entry)}
                className="card card-hover group overflow-hidden p-0 text-left focus-ring"
                aria-label={`Preview ${entry.title}`}
              >
                <Poster entry={entry} />
                <div className="p-4">
                  <h3 className="truncate text-[14px] font-semibold tracking-[-0.02em]">
                    {entry.title}
                  </h3>
                  <p className="mt-1.5 line-clamp-2 min-h-[34px] text-[11px] leading-relaxed text-mute">
                    {entry.summary}
                  </p>
                  <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
                    <div className="flex min-w-0 items-center gap-2 font-mono text-[9px] text-mute">
                      <span className="truncate">
                        {entry.width}×{entry.height}
                      </span>
                      <span>·</span>
                      <span>{entry.fps}fps</span>
                      {entry.recipeId && <span className="text-paper">· recipe</span>}
                    </div>
                    <span className="flex items-center gap-1 text-[10px] font-semibold text-paper">
                      {entry.downloadUrl ? "Direct package" : "Official page"}
                      <ArrowUpRight size={11} />
                    </span>
                  </div>
                </div>
              </button>
            ))}
          </div>

          {visible < filtered.length && (
            <div className="mt-7 flex justify-center">
              <button
                onClick={() => setVisible((count) => count + 24)}
                className="btn btn-outline focus-ring"
              >
                Show more ({filtered.length - visible} left)
              </button>
            </div>
          )}
        </>
      )}

      {preview && <DemoDialog entry={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
