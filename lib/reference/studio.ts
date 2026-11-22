"use client";

import { useRef, useState } from "react";
import type { EditorCore } from "@/lib/editor/types";
import { applyStyle, decodeStyle, decodedFromRecipe, sanitizeRecipe, type DecodedStyle } from "@/lib/style";
import { analyzeReferenceVideo } from "./analyze";
import { buildRebuild } from "./rebuild";
import { applyQuickEdit, type QuickEdit } from "./quickEdits";
import type {
  ReferenceMeta,
  RebuildOptions,
  StyleInterpretation,
  StyleProfile,
} from "./types";

const DEFAULT_OPTIONS: RebuildOptions = {
  matchPace: true,
  applyFilter: true,
  carryTransitions: true,
  addCaptions: true,
};

/**
 * Owns a decoded reference style outside the panel, so switching tools (or
 * resizing across the mobile breakpoint) never throws away the analysis.
 */
export function useReferenceStudio({
  core,
  aiConfigured,
  onApply,
  onNotice,
}: {
  core: EditorCore;
  aiConfigured: boolean;
  onApply: (core: EditorCore, label: string) => void;
  onNotice: (message: string) => void;
}) {
  const [url, setUrl] = useState("");
  const [meta, setMeta] = useState<ReferenceMeta | null>(null);
  const [profile, setProfile] = useState<StyleProfile | null>(null);
  const [interpretation, setInterpretation] = useState<StyleInterpretation | null>(null);
  const [options, setOptions] = useState<RebuildOptions>(DEFAULT_OPTIONS);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState("");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const [stylePrompt, setStylePrompt] = useState("");
  const [decodedStyle, setDecodedStyle] = useState<DecodedStyle | null>(null);
  const [styleBusy, setStyleBusy] = useState(false);
  const [styleError, setStyleError] = useState("");

  /** Language → style recipe. Local catalog first, optional model for anything else. */
  async function decodePrompt(override?: string) {
    const text = (override ?? stylePrompt).trim();
    if (!text) {
      setStyleError("Describe a style or paste a YouTube link — for example “create a beluga discord edit”.");
      return;
    }
    setStyleBusy(true);
    setStyleError("");
    setDecodedStyle(null);
    try {
      // A link in the prompt means "copy that video's edit", not a style name.
      const linkMatch = text.match(/https?:\/\/[^\s)]+/i);
      if (linkMatch) {
        const result = await copyFromLink(linkMatch[0]);
        onNotice(result);
        return;
      }

      const local = decodeStyle(text);
      if (local) {
        setDecodedStyle(local);
        onNotice(`Decoded ${local.recipe.name}`);
        return;
      }
      if (aiConfigured) {
        const res = await fetch("/api/style/decode", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ prompt: text }),
        });
        const data = (await res.json()) as { recipe?: unknown; error?: string };
        if (!res.ok) throw new Error(data.error || "That style could not be decoded.");
        const recipe = sanitizeRecipe(data.recipe);
        if (!recipe) throw new Error("The decoded style was incomplete.");
        setDecodedStyle(decodedFromRecipe(recipe, [], null));
        onNotice(`Decoded ${recipe.name}`);
        return;
      }
      setStyleError(
        "I couldn't decode that as a style name. Paste a YouTube/TikTok/Instagram link to copy its edit, or try “beluga”, “hype short”, “cinematic vlog”, “true crime”, “lofi loop”. With an AI provider key, I can also decode any described style.",
      );
    } catch (err) {
      setStyleError(err instanceof Error ? err.message : "Could not decode that style.");
    } finally {
      setStyleBusy(false);
    }
  }

  function applyDecodedStyle() {
    if (!decodedStyle) return;
    if (core.clips.length === 0) {
      setStyleError("Import your footage first, then apply the decoded style.");
      return;
    }
    const result = applyStyle(decodedStyle.recipe, core, decodedStyle.topic);
    if (!result) {
      setStyleError("There is no editable footage to rebuild onto.");
      return;
    }
    setStyleError("");
    onApply(result.core, result.steps.join(" · "));
  }

  async function interpret(decoded: StyleProfile) {
    if (!aiConfigured) return;
    try {
      const res = await fetch("/api/reference/interpret", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ profile: decoded }),
      });
      if (res.ok) setInterpretation((await res.json()) as StyleInterpretation);
    } catch {
      /* The local decode is already complete; the AI read is a bonus. */
    }
  }

  async function analyze(src: string, decodedMeta: Partial<ReferenceMeta>, revoke = false) {
    setBusy(true);
    setError("");
    setProfile(null);
    setInterpretation(null);
    setProgress(0);
    setStage("Opening reference");
    try {
      const decoded = await analyzeReferenceVideo({
        src,
        meta: decodedMeta,
        onProgress: (percent, label) => {
          setProgress(percent);
          setStage(label);
        },
      });
      setProfile(decoded);
      onNotice("Editing style decoded — ready to rebuild");
      void interpret(decoded);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not decode that video.");
    } finally {
      setBusy(false);
      setStage("");
      if (revoke) URL.revokeObjectURL(src);
    }
  }

  /** Decode a YouTube link from its public storyboard frames. */
  async function analyzeYouTubeLink(link: string, decodedMeta: ReferenceMeta) {
    setStage("Reading the short's storyboard frames");
    setProgress(20);
    const res = await fetch("/api/reference/youtube", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: link }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error((data as { error?: string }).error || "The short could not be decoded.");
    const decoded = data as StyleProfile;
    setProfile(decoded);
    setProgress(100);
    onNotice(`Watched ${decoded.title || "the short"} — ${decoded.metrics.cutCount} cuts decoded`);
    void interpret(decoded);
  }

  async function decodeLink() {
    if (!url.trim()) {
      setError("Paste a YouTube, Instagram or TikTok link first.");
      return;
    }
    setBusy(true);
    setError("");
    setMeta(null);
    setStage("Reading post metadata");
    setProgress(8);
    try {
      const res = await fetch("/api/reference", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = (await res.json()) as ReferenceMeta & { error?: string };
      if (!res.ok) throw new Error(data.error || "That link could not be read.");
      setMeta(data);
      setProgress(15);
      if (data.youtubeId) {
        await analyzeYouTubeLink(url.trim(), data);
      } else if (data.mediaUrl) {
        await analyze(data.mediaUrl, data);
      } else {
        setStage("");
        setBusy(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "That link could not be read.");
      setBusy(false);
      setStage("");
    }
  }

  /**
   * One-shot copy flow used by chat: resolve a link, decode its edit, and
   * rebuild it on the current footage. Returns a human-readable result.
   */
  async function copyFromLink(link: string): Promise<string> {
    setUrl(link);
    setBusy(true);
    setError("");
    setStage("Reading the link");
    setProgress(6);
    try {
      const res = await fetch("/api/reference", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: link }),
      });
      const meta = (await res.json()) as ReferenceMeta & { error?: string };
      if (!res.ok) throw new Error(meta.error || "That link could not be read.");
      setMeta(meta);

      let decoded: StyleProfile;
      if (meta.youtubeId) {
        setStage("Watching the short");
        setProgress(20);
        const yr = await fetch("/api/reference/youtube", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: link }),
        });
        const yd = await yr.json();
        if (!yr.ok) throw new Error((yd as { error?: string }).error || "The short could not be decoded.");
        decoded = yd as StyleProfile;
      } else if (meta.mediaUrl) {
        decoded = await analyzeReferenceVideo({ src: meta.mediaUrl, meta });
      } else {
        throw new Error(meta.note || "That platform blocks playback. Upload the video file to decode it locally.");
      }

      setProfile(decoded);
      setProgress(80);
      setStage("Rebuilding on your footage");
      if (core.clips.length === 0) {
        throw new Error("I decoded the reference, but you need video clips in the timeline to rebuild onto.");
      }
      const result = buildRebuild(decoded, core, DEFAULT_OPTIONS);
      if (!result) throw new Error("There is no editable footage to rebuild onto.");
      setProgress(100);
      onApply(result.core, result.steps.join(" · "));
      void interpret(decoded);
      return `Copied ${decoded.title || "the reference"}: ${decoded.metrics.cutCount} cuts, ${decoded.avgShot.toFixed(1)}s average shot, ${decoded.filter} grade. Rebuilt ${result.core.segments.length} shots on your clips.`;
    } catch (err) {
      const message = err instanceof Error ? err.message : "That link could not be copied.";
      setError(message);
      throw err;
    } finally {
      setBusy(false);
      setStage("");
    }
  }

  function pickFile(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("video/")) {
      setError("Drop a video file to decode its editing style.");
      return;
    }
    setError("");
    setMeta({
      url: "",
      canonical: "",
      platform: "direct",
      title: file.name.replace(/\.[^.]+$/, ""),
      author: "Local file",
      thumbnail: null,
      mediaUrl: null,
      duration: null,
      width: null,
      height: null,
      note: null,
    });
    void analyze(URL.createObjectURL(file), { title: file.name.replace(/\.[^.]+$/, "") }, true);
  }

  function rebuild() {
    if (!profile) return;
    if (core.clips.length === 0) {
      setError("Import your footage first, then rebuild the style onto it.");
      return;
    }
    const result = buildRebuild(profile, core, options);
    if (!result) {
      setError("There is no editable footage to rebuild onto.");
      return;
    }
    onApply(result.core, result.steps.join(" · "));
  }

  function quick(kind: QuickEdit) {
    const result = applyQuickEdit(kind, core);
    if (!result) {
      setError("Add some footage to the timeline first.");
      return;
    }
    setError("");
    onApply(result.core, result.label);
  }

  function reset() {
    setUrl("");
    setMeta(null);
    setProfile(null);
    setInterpretation(null);
    setError("");
    setProgress(0);
    setStylePrompt("");
    setDecodedStyle(null);
    setStyleError("");
  }

  return {
    url,
    setUrl,
    meta,
    profile,
    interpretation,
    options,
    setOptions,
    busy,
    stage,
    progress,
    error,
    setError,
    dragging,
    setDragging,
    fileRef,
    decodeLink,
    copyFromLink,
    pickFile,
    rebuild,
    quick,
    reset,
    stylePrompt,
    setStylePrompt,
    decodedStyle,
    styleBusy,
    styleError,
    setStyleError,
    decodePrompt,
    applyDecodedStyle,
  };
}

export type ReferenceStudio = ReturnType<typeof useReferenceStudio>;
