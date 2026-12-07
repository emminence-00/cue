"use client";

/**
 * Owns one link import outside the panel, so switching tools (or resizing
 * across the mobile breakpoint) never throws away the decoded shot sheet.
 * The same pipeline backs the Assistant panel's Clips mode and the chat's
 * `importClip` command, and the reducer stays the only mutation path.
 */

import { useRef, useState } from "react";
import type { EditorAction, EditorCore } from "@/lib/editor/types";
import { buildClipImportActions, importClipFromLink } from "./import";
import type { ClipRead, ClipSource } from "./types";

export function useClipImporter({
  core,
  geminiKey,
  onApply,
  onNotice,
  onError,
}: {
  core: EditorCore;
  geminiKey: string;
  onApply: (actions: EditorAction[], label: string) => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [url, setUrl] = useState("");
  const [source, setSource] = useState<ClipSource | null>(null);
  const [read, setRead] = useState<ClipRead | null>(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState("");
  const [error, setError] = useState("");
  const [atPlayhead, setAtPlayhead] = useState(true);
  const runRef = useRef(false);

  async function runImport() {
    const link = url.trim();
    if (!link) {
      setError("Paste a YouTube or TikTok link first.");
      return;
    }
    if (runRef.current) return;
    runRef.current = true;
    setBusy(true);
    setError("");
    try {
      const at = atPlayhead && core.segments.length > 0 ? core.playhead : null;
      const result = await importClipFromLink(link, {
        geminiKey,
        at,
        onStage: setStage,
      });
      const { actions, label } = buildClipImportActions(result, at);
      onApply(actions, label);
      setRead(result);
      setSource(result.source);
      onNotice(
        result.described
          ? `${label}. ${result.shots.length} shots read by the vision model`
          : `${label}. Add a Gemini key in this panel to have the vision model read the frames`,
      );
    } catch (cause) {
      setRead(null);
      setSource(null);
      setError(cause instanceof Error ? cause.message : "That clip could not be imported.");
      onError(cause instanceof Error ? cause.message : "That clip could not be imported.");
    } finally {
      runRef.current = false;
      setBusy(false);
      setStage("");
    }
  }

  function clear() {
    setUrl("");
    setSource(null);
    setRead(null);
    setError("");
    setStage("");
  }

  return {
    url,
    setUrl,
    source,
    read,
    busy,
    stage,
    error,
    setError,
    atPlayhead,
    setAtPlayhead,
    runImport,
    clear,
  };
}

export type ClipImporter = ReturnType<typeof useClipImporter>;