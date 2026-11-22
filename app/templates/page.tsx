"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Download,
  FileVideo2,
  Pencil,
  Plus,
  Search,
  Shapes,
  Trash2,
  Upload,
} from "lucide-react";
import {
  BUILT_IN_TEMPLATES,
  loadCustomTemplates,
  saveCustomTemplates,
} from "@/lib/templates";
import {
  deleteTimelineTemplate,
  getTimelineTemplate,
  listTimelineTemplates,
  saveTimelineTemplate,
  type TimelineTemplateInfo,
} from "@/lib/editor/storage";
import { projectFileName } from "@/lib/editor/projectFile";
import { downloadBlob } from "@/lib/quick";
import type { Template } from "@/lib/types";
import MotionCatalog from "@/components/MotionCatalog";
import { MOTION_CATALOG } from "@/lib/motion-catalog";

type View = "timeline" | "recipes" | "motion";

export default function TemplatesPage() {
  const [custom, setCustom] = useState<Template[]>([]);
  const [timelines, setTimelines] = useState<TimelineTemplateInfo[]>([]);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<View>("timeline");
  const [error, setError] = useState("");
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setCustom(loadCustomTemplates());
    void listTimelineTemplates().then(setTimelines);
  }, []);

  const templates = useMemo(() => {
    const all = [...custom, ...BUILT_IN_TEMPLATES];
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter((t) =>
      [t.name, t.description, ...t.tags].join(" ").toLowerCase().includes(q),
    );
  }, [custom, query]);

  function remove(id: string) {
    const next = custom.filter((t) => t.id !== id);
    setCustom(next);
    saveCustomTemplates(next);
  }

  function exportAll() {
    const blob = new Blob([JSON.stringify(custom, null, 2)], {
      type: "application/json",
    });
    downloadBlob(blob, "cue-templates.json");
  }

  async function importTimeline(file: File) {
    setError("");
    try {
      const { parseProjectFile } = await import("@/lib/editor/projectFile");
      const parsed = await parseProjectFile(file);
      if (parsed.core.clips.length === 0) throw new Error("That template has no usable media.");
      await saveTimelineTemplate({
        id: `tpl_${Date.now().toString(36)}`,
        name: parsed.name,
        savedAt: Date.now(),
        size: file.size,
        blob: file,
      });
      setTimelines(await listTimelineTemplates());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not import that .cue file.");
    }
  }

  async function downloadTimeline(id: string) {
    const record = await getTimelineTemplate(id);
    if (!record) return;
    downloadBlob(record.blob, projectFileName(record.name));
  }

  async function removeTimeline(id: string) {
    await deleteTimelineTemplate(id);
    setTimelines(await listTimelineTemplates());
  }

  return (
    <div className="mx-auto max-w-[1240px] px-5 pb-24 pt-7 sm:px-8 lg:px-10 lg:pt-9">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="label !mb-2">Library / Templates</p>
          <h1 className="text-[26px] font-semibold tracking-[-0.045em]">
            Save a timeline. Reuse it.
          </h1>
          <p className="mt-1.5 max-w-xl text-[13px] leading-relaxed text-mute">
            A timeline template is a saved <code className="font-mono text-paper">.cue</code> file
            with its cuts, text and images inside. Open one, swap the images or delete them, and
            export a new video.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {view === "recipes" && custom.length > 0 && (
            <button onClick={exportAll} className="btn btn-ghost focus-ring">
              <Download size={14} />
              Export
            </button>
          )}
          {view === "timeline" && (
            <>
              <input
                ref={importRef}
                type="file"
                accept=".cue,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void importTimeline(file);
                  e.target.value = "";
                }}
              />
              <button
                onClick={() => importRef.current?.click()}
                className="btn btn-ghost focus-ring"
              >
                <Upload size={14} /> Import .cue
              </button>
            </>
          )}
          <Link href="/editor" className="btn btn-primary focus-ring">
            <Plus size={15} />
            Open editor
          </Link>
        </div>
      </header>

      {error && (
        <p className="mt-4 border border-danger/30 bg-danger/5 p-2 text-[12px] text-danger">
          {error}
        </p>
      )}

      <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <div className="segmented" role="tablist" aria-label="Template library">
          <button
            role="tab"
            data-active={view === "timeline"}
            onClick={() => setView("timeline")}
            className="focus-ring"
          >
            Timeline files · {timelines.length}
          </button>
          <button
            role="tab"
            data-active={view === "recipes"}
            onClick={() => setView("recipes")}
            className="focus-ring"
          >
            Recipes · {BUILT_IN_TEMPLATES.length + custom.length}
          </button>
          <button
            role="tab"
            data-active={view === "motion"}
            onClick={() => setView("motion")}
            className="focus-ring"
          >
            Motion catalog · {MOTION_CATALOG.length}
          </button>
        </div>
        <p className="font-mono text-[10px] text-mute">
          {view === "timeline"
            ? "saved .cue timelines · media stays on this device"
            : view === "recipes"
              ? "local edits · undoable"
              : "external .motion projects"}
        </p>
      </div>

      {view === "timeline" ? (
        timelines.length === 0 ? (
          <div className="card mt-8 flex flex-col items-center justify-center py-20 text-center">
            <FileVideo2 size={26} className="text-mute" />
            <p className="mt-4 text-[14px] font-semibold">No saved timelines yet</p>
            <p className="mt-1 max-w-sm text-[12px] leading-relaxed text-mute">
              Build a cut in the editor, choose <strong>Save as template</strong> in Editor settings,
              then come back here to open it or import a <code className="font-mono">.cue</code>{" "}
              file from disk.
            </p>
            <Link href="/editor" className="btn btn-primary mt-5 focus-ring">
              Build a timeline
            </Link>
          </div>
        ) : (
          <div className="mt-7 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {timelines.map((item) => (
              <div key={item.id} className="card card-hover group relative overflow-hidden p-5">
                <span className="absolute inset-x-0 top-0 h-[2px] bg-accent" />
                <div className="flex items-start justify-between">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent/10 text-accent">
                    <FileVideo2 size={16} />
                  </span>
                  <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                    <button
                      onClick={() => void downloadTimeline(item.id)}
                      className="focus-ring flex h-7 w-7 items-center justify-center rounded-md text-mute hover:bg-raised hover:text-paper"
                      aria-label={`Download ${item.name}`}
                      title="Download .cue file"
                    >
                      <Download size={13} />
                    </button>
                    <button
                      onClick={() => void removeTimeline(item.id)}
                      className="focus-ring flex h-7 w-7 items-center justify-center rounded-md text-mute hover:bg-raised hover:text-warm"
                      aria-label={`Delete ${item.name}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
                <h3 className="mt-5 truncate text-[15px] font-semibold tracking-[-0.02em]">
                  {item.name}
                </h3>
                <p className="mt-2 text-[12px] text-mute">
                  {(item.size / 1024 / 1024).toFixed(1)} MB · saved{" "}
                  {new Date(item.savedAt).toLocaleDateString()}
                </p>
                <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
                  <span className="font-mono text-[9px] text-mute">.cue timeline</span>
                  <Link
                    href={`/editor?cue=${encodeURIComponent(item.id)}`}
                    className="focus-ring flex items-center gap-1 text-[11px] font-semibold text-accent"
                  >
                    Open & edit <ArrowUpRight size={12} />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )
      ) : view === "recipes" ? (
        <>
          <div className="relative mt-8 max-w-[380px]">
            <Search
              size={14}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mute"
            />
            <input
              className="field !pl-10"
              placeholder="Search templates or moods…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search templates"
            />
          </div>

          {templates.length === 0 ? (
            <div className="card mt-8 flex flex-col items-center justify-center py-20 text-center">
              <Shapes size={26} className="text-mute" />
              <p className="mt-4 text-[14px] font-semibold">No templates found</p>
              <p className="mt-1 text-[12px] text-mute">Try a different word.</p>
            </div>
          ) : (
            <div className="mt-7 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {templates.map((template) => (
                <div key={template.id} className="card card-hover group relative overflow-hidden p-5">
                  <span
                    className="absolute inset-x-0 top-0 h-[2px]"
                    style={{ background: template.accent }}
                  />
                  <div className="flex items-start justify-between">
                    <span
                      className="flex h-9 w-9 items-center justify-center rounded-lg"
                      style={{ background: `${template.accent}1c`, color: template.accent }}
                    >
                      <Shapes size={16} />
                    </span>
                    <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                      {!template.builtIn && (
                        <>
                          <Link
                            href={`/templates/new?edit=${template.id}`}
                            className="focus-ring flex h-7 w-7 items-center justify-center rounded-md text-mute hover:bg-raised hover:text-paper"
                            aria-label={`Edit ${template.name}`}
                          >
                            <Pencil size={13} />
                          </Link>
                          <button
                            onClick={() => remove(template.id)}
                            className="focus-ring flex h-7 w-7 items-center justify-center rounded-md text-mute hover:bg-raised hover:text-warm"
                            aria-label={`Delete ${template.name}`}
                          >
                            <Trash2 size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <h3 className="mt-5 text-[15px] font-semibold tracking-[-0.02em]">
                    {template.name}
                  </h3>
                  <p className="mt-2 min-h-[42px] text-[12px] leading-relaxed text-mute">
                    {template.description}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-1.5">
                    <span className="chip !text-[9px]">
                      {template.builtIn ? "built in" : template.author}
                    </span>
                    {template.tags.slice(0, 2).map((tag) => (
                      <span key={tag} className="chip !text-[9px]">
                        {tag}
                      </span>
                    ))}
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
                    <div className="flex gap-3 font-mono text-[9px] text-mute">
                      <span>{template.settings.aspect}</span>
                      <span>{template.settings.beatAlign}</span>
                      <span>{template.settings.energy}/10</span>
                    </div>
                    <Link
                      href={`/editor?template=${template.id}`}
                      className="focus-ring flex items-center gap-1 text-[11px] font-semibold text-accent"
                    >
                      Use <ArrowUpRight size={12} />
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <MotionCatalog />
      )}
    </div>
  );
}
