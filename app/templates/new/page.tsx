"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Sparkles, Upload, WandSparkles } from "lucide-react";
import Link from "next/link";
import { loadCustomTemplates, newTemplateId, saveCustomTemplates } from "@/lib/templates";
import type { Aspect, BeatAlign, Template, TemplateSettings, TextStyle, Transition } from "@/lib/types";

const DEFAULT_SETTINGS: TemplateSettings = {
  mood: "Confident",
  cutDensity: 5,
  beatAlign: "on-beat",
  transition: "cut",
  textStyle: "minimal",
  colorGrade: "Neutral",
  aspect: "9:16",
  bpmTarget: 120,
  energy: 6,
};

function Builder() {
  const router = useRouter();
  const params = useSearchParams();
  const editId = params.get("edit");

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState("");
  const [accent, setAccent] = useState("#D8FF4A");
  const [settings, setSettings] = useState<TemplateSettings>(DEFAULT_SETTINGS);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!editId) return;
    const found = loadCustomTemplates().find((t) => t.id === editId);
    if (!found) return;
    setName(found.name);
    setDescription(found.description);
    setTags(found.tags.join(", "));
    setAccent(found.accent);
    setSettings(found.settings);
  }, [editId]);

  function set<K extends keyof TemplateSettings>(key: K, value: TemplateSettings[K]) {
    setSettings((s) => ({ ...s, [key]: value }));
  }

  async function generate() {
    if (!prompt.trim()) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "template", prompt }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Generation failed");
      setName(data.name || name);
      setDescription(data.description || description);
      setTags(Array.isArray(data.tags) ? data.tags.join(", ") : tags);
      setAccent(/^#[0-9a-f]{6}$/i.test(data.accent) ? data.accent : accent);
      if (data.settings) setSettings({ ...DEFAULT_SETTINGS, ...data.settings });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Generation failed");
    } finally {
      setBusy(false);
    }
  }

  function save() {
    if (!name.trim()) {
      setError("Give the template a name.");
      return;
    }
    const template: Template = {
      id: editId || newTemplateId(),
      name: name.trim(),
      description: description.trim() || "A custom Cue template.",
      tags: tags
        .split(",")
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 4),
      author: "You",
      builtIn: false,
      accent,
      settings,
      createdAt: new Date().toISOString(),
    };
    const existing = loadCustomTemplates().filter((t) => t.id !== template.id);
    saveCustomTemplates([template, ...existing]);
    setSaved(true);
    window.setTimeout(() => router.push("/templates"), 500);
  }

  async function importJson(file: File) {
    try {
      const parsed = JSON.parse(await file.text()) as Template[] | Template;
      const incoming = Array.isArray(parsed) ? parsed : [parsed];
      const current = loadCustomTemplates();
      const ids = new Set(current.map((t) => t.id));
      const added = incoming.filter((t) => t?.name && t?.settings && !ids.has(t.id));
      saveCustomTemplates([...added, ...current]);
      router.refresh();
    } catch {
      setError("That file is not a Cue template export.");
    }
  }

  return (
    <div className="mx-auto max-w-[1240px] px-5 pb-24 pt-7 sm:px-8 lg:px-10 lg:pt-9">
      <Link
        href="/templates"
        className="focus-ring inline-flex items-center gap-2 text-[12px] text-mute transition-colors hover:text-paper"
      >
        <ArrowLeft size={14} /> Templates
      </Link>

      <header className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="label !mb-2">Library / {editId ? "Edit" : "New"}</p>
          <h1 className="text-[26px] font-semibold tracking-[-0.045em]">
            {editId ? "Edit your template" : "Build a template"}
          </h1>
          <p className="mt-1.5 max-w-xl text-[13px] leading-relaxed text-mute">
            Set the rules once. Every future cut inherits them.
          </p>
        </div>
        <label className="btn btn-ghost focus-ring cursor-pointer">
          <Upload size={14} />
          Import JSON
          <input
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])}
          />
        </label>
      </header>

      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-5">
          {/* AI assist */}
          <section className="card p-5">
            <div className="flex items-center gap-2">
              <Sparkles size={15} className="text-accent" />
              <h2 className="text-[13px] font-semibold">Describe it and let AI fill the form</h2>
            </div>
            <p className="mt-1.5 text-[12px] text-mute">
              E.g. “a restless skate edit with hard zooms on every kick, 9:16, captions on the drops”
            </p>
            <div className="mt-4 flex gap-2">
              <textarea
                className="field !min-h-[64px]"
                placeholder="What should this template feel like?"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
              />
              <button
                onClick={generate}
                disabled={busy || !prompt.trim()}
                className="btn btn-primary focus-ring h-[64px] shrink-0"
              >
                <WandSparkles size={14} />
                {busy ? "Working…" : "Generate"}
              </button>
            </div>
          </section>

          {/* Basics */}
          <section className="card p-5">
            <h2 className="text-[13px] font-semibold">Basics</h2>
            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="tpl-name">Name</label>
                <input id="tpl-name" className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Night Drive" />
              </div>
              <div>
                <label className="label" htmlFor="tpl-tags">Tags</label>
                <input id="tpl-tags" className="field" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="night,drive,lofi" />
              </div>
              <div className="sm:col-span-2">
                <label className="label" htmlFor="tpl-desc">Description</label>
                <textarea id="tpl-desc" className="field" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is this template for?" />
              </div>
              <div className="sm:col-span-2">
                <label className="label" htmlFor="tpl-accent">Accent colour</label>
                <div className="flex items-center gap-3">
                  <input
                    id="tpl-accent"
                    type="color"
                    value={accent}
                    onChange={(e) => setAccent(e.target.value)}
                    className="h-10 w-14 cursor-pointer rounded-md border border-line bg-subtle p-1"
                  />
                  <span className="font-mono text-[11px] uppercase text-mute">{accent}</span>
                </div>
              </div>
            </div>
          </section>

          {/* Editing rules */}
          <section className="card p-5">
            <h2 className="text-[13px] font-semibold">Editing rules</h2>
            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="tpl-mood">Mood</label>
                <input id="tpl-mood" className="field" value={settings.mood} onChange={(e) => set("mood", e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="tpl-grade">Colour grade</label>
                <input id="tpl-grade" className="field" value={settings.colorGrade} onChange={(e) => set("colorGrade", e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="tpl-align">Beat alignment</label>
                <select id="tpl-align" className="field" value={settings.beatAlign} onChange={(e) => set("beatAlign", e.target.value as BeatAlign)}>
                  <option value="on-beat">On the beat</option>
                  <option value="half-beat">Half beats</option>
                  <option value="free">Free / no grid</option>
                </select>
              </div>
              <div>
                <label className="label" htmlFor="tpl-transition">Transition</label>
                <select id="tpl-transition" className="field" value={settings.transition} onChange={(e) => set("transition", e.target.value as Transition)}>
                  <option value="cut">Hard cut</option>
                  <option value="fade">Fade</option>
                  <option value="zoom">Zoom</option>
                  <option value="slide">Slide</option>
                </select>
              </div>
              <div>
                <label className="label" htmlFor="tpl-text">Text style</label>
                <select id="tpl-text" className="field" value={settings.textStyle} onChange={(e) => set("textStyle", e.target.value as TextStyle)}>
                  <option value="bold">Bold</option>
                  <option value="minimal">Minimal</option>
                  <option value="caption">Caption</option>
                  <option value="none">None</option>
                </select>
              </div>
              <div>
                <label className="label" htmlFor="tpl-aspect">Aspect ratio</label>
                <select id="tpl-aspect" className="field" value={settings.aspect} onChange={(e) => set("aspect", e.target.value as Aspect)}>
                  <option value="9:16">9:16 · Reels / Shorts</option>
                  <option value="1:1">1:1 · Feed</option>
                  <option value="16:9">16:9 · Landscape</option>
                </select>
              </div>
              <div>
                <label className="label" htmlFor="tpl-bpm">Target BPM (blank = free)</label>
                <input id="tpl-bpm" type="number" min={40} max={220} className="field" value={settings.bpmTarget ?? ""} onChange={(e) => set("bpmTarget", e.target.value ? Number(e.target.value) : null)} />
              </div>
              <div>
                <label className="label">Cut density · {settings.cutDensity}/10</label>
                <div className="flex h-[42px] items-center">
                  <input type="range" min={1} max={10} value={settings.cutDensity} onChange={(e) => set("cutDensity", Number(e.target.value))} aria-label="Cut density" />
                </div>
              </div>
              <div>
                <label className="label">Energy · {settings.energy}/10</label>
                <div className="flex h-[42px] items-center">
                  <input type="range" min={1} max={10} value={settings.energy} onChange={(e) => set("energy", Number(e.target.value))} aria-label="Energy" />
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Live preview */}
        <aside className="space-y-4">
          <div className="card overflow-hidden">
            <div className="border-b border-line p-4">
              <p className="label !mb-0">Live preview</p>
            </div>
            <div className="relative h-[290px] bg-subtle p-5">
              <span className="absolute inset-x-0 top-0 h-[2px]" style={{ background: accent }} />
              <div className="flex h-full flex-col">
                <div
                  className="flex flex-1 flex-col justify-end rounded-lg p-4"
                  style={{ background: `linear-gradient(180deg, ${accent}0d, ${accent}26)` }}
                >
                  <span className="font-mono text-[9px] uppercase tracking-wider" style={{ color: accent }}>
                    {settings.mood}
                  </span>
                  <p className="mt-2 text-[20px] font-semibold leading-tight tracking-[-0.04em]">
                    {name || "Untitled template"}
                  </p>
                  <p className="mt-2 text-[11px] leading-relaxed text-mute">
                    {description || "Your description will appear here."}
                  </p>
                </div>
                <div className="beat-grid mt-3 h-8 rounded-md border border-line bg-panel px-2 py-2">
                  <div className="flex h-full items-center gap-[5px]">
                    {Array.from({ length: 22 }).map((_, i) => (
                      <span
                        key={i}
                        className={`w-[2px] rounded-full ${i % 4 === 0 ? "h-3" : "h-1.5"}`}
                        style={{ background: i % 4 === 0 ? accent : "#4b5159" }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 border-t border-line p-4">
              {(tags.split(",").map((t) => t.trim()).filter(Boolean).length
                ? tags.split(",").map((t) => t.trim()).filter(Boolean)
                : ["custom", "template"]
              ).slice(0, 4).map((tag) => (
                <span key={tag} className="chip !text-[9px]">{tag}</span>
              ))}
            </div>
          </div>

          {error && (
            <p className="rounded-lg border border-warm/30 bg-warm/[0.07] p-3 text-[11px] text-warm">
              {error}
            </p>
          )}

          <button
            onClick={save}
            disabled={saved}
            className="btn btn-primary focus-ring w-full"
          >
            {saved ? "Saved" : editId ? "Save changes" : "Save template"}
          </button>
          <p className="text-center text-[10px] leading-relaxed text-mute">
            Templates are stored in this browser. Export the JSON to share one.
          </p>
        </aside>
      </div>
    </div>
  );
}

export default function NewTemplatePage() {
  return (
    <Suspense fallback={<div className="p-10 text-sm text-mute">Loading…</div>}>
      <Builder />
    </Suspense>
  );
}
