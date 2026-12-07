"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Eye,
  EyeOff,
  FileText,
  ImagePlus,
  KeyRound,
  LockKeyhole,
  ScanLine,
  Sparkles,
  WandSparkles,
  ZoomIn,
} from "lucide-react";
import type { EditorCore } from "@/lib/editor/types";
import {
  canvasToBlob,
  generateImage,
  IMAGE_SIZES,
  outpaintImage,
  removeBackground,
  upscaleImage,
  type CloudMediaResult,
  type CloudToolId,
  type ImageSize,
} from "@/lib/cloudMedia";
import { Section, SliderRow } from "./ui";
import { describeMedia } from "@/lib/media/describe";

interface Keys {
  removebg: string;
  stability: string;
  openai: string;
  gemini: string;
}

const EMPTY_KEYS: Keys = { removebg: "", stability: "", openai: "", gemini: "" };

function KeyField({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <label className="block">
      <span className="mb-1 flex items-center justify-between text-[11px]">
        <span className="flex items-center gap-1.5 text-secondary">
          <KeyRound size={11} /> {label}
        </span>
        <button
          type="button"
          className="text-[10px] text-secondary hover:text-ink"
          onClick={() => setVisible((current) => !current)}
          aria-label={visible ? `Hide ${label} key` : `Show ${label} key`}
        >
          {visible ? <EyeOff size={12} /> : <Eye size={12} />}
        </button>
      </span>
      <input
        type={visible ? "text" : "password"}
        className="field !w-full !px-2 font-mono text-[10px]"
        value={value}
        placeholder="Paste key"
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        aria-label={`${label} API key`}
      />
      <span className="mt-1 block text-[10px] leading-relaxed text-secondary">{hint}</span>
    </label>
  );
}

export default function AIMediaPanel({
  core,
  getFrame,
  onImport,
  onDescribe,
  onNotice,
  onError,
}: {
  core: EditorCore;
  getFrame: () => HTMLCanvasElement | null;
  onImport: (result: CloudMediaResult) => Promise<void>;
  onDescribe: (clipId: string, description: string | null) => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [keys, setKeys] = useState<Keys>(EMPTY_KEYS);
  const [prompt, setPrompt] = useState("");
  const [size, setSize] = useState<ImageSize>("1024x1024");
  const [padding, setPadding] = useState(0.2);
  const [busy, setBusy] = useState<CloudToolId | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [describing, setDescribing] = useState(false);
  const describeAbortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => () => describeAbortRef.current?.abort(), []);

  const segment = core.segments.find((s) => s.id === core.selectedId) ?? null;
  const clip = core.clips.find((c) => c.id === segment?.clipId) ?? null;
  const hasStill = Boolean(clip && clip.kind === "image");
  const hasSource = Boolean(clip && (clip.kind === "image" || clip.kind === "video"));

  const sourceBlob = useCallback(async (): Promise<Blob> => {
    if (!clip) throw new Error("Select a clip in the timeline first.");
    if (clip.kind === "image") {
      const response = await fetch(clip.url);
      if (!response.ok) throw new Error("Could not read the selected image.");
      return response.blob();
    }
    const canvas = getFrame();
    if (!canvas) throw new Error("The preview is not ready yet.");
    return canvasToBlob(canvas);
  }, [clip, getFrame]);

  const run = useCallback(
    async (tool: CloudToolId, work: (signal: AbortSignal) => Promise<Blob>, name: string, label: string) => {
      if (busy) return;
      const controller = new AbortController();
      abortRef.current = controller;
      setBusy(tool);
      onError("");
      try {
        const blob = await work(controller.signal);
        await onImport({ blob, name, mime: blob.type || "image/png", label });
        onNotice(`${label} added to the timeline.`);
      } catch (cause) {
        if (controller.signal.aborted) return;
        onError(cause instanceof Error ? cause.message : `Could not complete ${label.toLowerCase()}.`);
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setBusy(null);
      }
    },
    [busy, onError, onImport, onNotice],
  );

  const busyLabel = busy
    ? { removeBg: "Removing background…", upscale: "Upscaling…", generate: "Generating…", outpaint: "Extending image…" }[busy]
    : null;

  const describeClip = useCallback(async () => {
    if (!clip || describing) return;
    const controller = new AbortController();
    describeAbortRef.current = controller;
    setDescribing(true);
    onError("");
    try {
      const blob = await sourceBlob();
      const result = await describeMedia({
        blob,
        apiKey: keys.gemini,
        clipName: clip.name,
        kind: clip.kind === "video" ? "video" : "image",
        signal: controller.signal,
      });
      onDescribe(clip.id, result.description);
      onNotice("Clip described. The assistant can now use this in context.");
    } catch (cause) {
      if (controller.signal.aborted) return;
      onError(cause instanceof Error ? cause.message : "Could not describe that clip.");
    } finally {
      if (describeAbortRef.current === controller) describeAbortRef.current = null;
      setDescribing(false);
    }
  }, [clip, describing, keys.gemini, onDescribe, onError, onNotice, sourceBlob]);

  return (
    <div className="editor-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="panel-heading sticky top-0 z-10 bg-panel">
        <span>AI Media</span>
      </div>

      {busyLabel && (
        <div className="border-b border-line px-3 py-2 text-[11px] text-ink" role="status" aria-live="polite">
          {busyLabel}
          <button
            type="button"
            className="btn btn-outline btn-xs ml-2 !px-1.5"
            onClick={() => abortRef.current?.abort()}
          >
            Cancel
          </button>
        </div>
      )}

      {!hasSource && (
        <p className="border-b border-line px-3 py-2.5 text-[11px] leading-relaxed text-secondary">
          Select a video or image clip to cut out, upscale or extend it. Text-to-image works without a selection.
        </p>
      )}

      <Section title="Provider keys" defaultOpen>
        <div className="flex items-start gap-2 text-[10px] leading-relaxed text-secondary">
          <LockKeyhole size={13} className="mt-0.5 shrink-0" />
          <span>
            Keys stay in this tab&apos;s memory only. Cue never receives them, and the selected still or frame goes
            directly from your browser to the provider you choose. Nothing is saved to disk.
          </span>
        </div>
        <KeyField
          label="remove.bg"
          value={keys.removebg}
          hint="Used for AI background removal. Free tier includes a small monthly allowance."
          onChange={(removebg) => setKeys((current) => ({ ...current, removebg }))}
        />
        <KeyField
          label="Stability AI"
          value={keys.stability}
          hint="Used for 4× generative upscaling."
          onChange={(stability) => setKeys((current) => ({ ...current, stability }))}
        />
        <KeyField
          label="OpenAI"
          value={keys.openai}
          hint="Used for image generation and outpainting."
          onChange={(openai) => setKeys((current) => ({ ...current, openai }))}
        />
        <KeyField
          label="Google Gemini"
          value={keys.gemini}
          hint="Used to describe a clip, so the assistant knows what it shows."
          onChange={(gemini) => setKeys((current) => ({ ...current, gemini }))}
        />
        <button
          type="button"
          className="btn btn-outline w-full !text-[10px]"
          onClick={() => setKeys(EMPTY_KEYS)}
          disabled={!keys.removebg && !keys.stability && !keys.openai && !keys.gemini}
        >
          Clear keys from memory
        </button>
      </Section>

      <Section title="AI cutout" defaultOpen>
        <p className="text-[10px] leading-relaxed text-secondary">
          Sends the selected image, or the current preview frame for video, to remove.bg for a real subject matte. The
          transparent PNG is added as a new clip.
        </p>
        <button
          type="button"
          className="btn btn-outline w-full !text-[10px]"
          disabled={!hasSource || Boolean(busy) || !keys.removebg.trim()}
          onClick={() =>
            run(
              "removeBg",
              async (signal) => removeBackground(await sourceBlob(), keys.removebg, { signal }),
              `AI cutout ${Date.now()}.png`,
              "AI cutout",
            )
          }
        >
          <WandSparkles size={12} /> Remove background
        </button>
        {!keys.removebg.trim() && <p className="text-[10px] text-secondary">Add a remove.bg key to enable.</p>}
      </Section>

      <Section title="Describe clip" defaultOpen>
        <p className="text-[10px] leading-relaxed text-secondary">
          Sends the selected image, or the current preview frame for video, to Google Gemini. The reply is one plain
          sentence stored on the clip, so the assistant knows what the media shows when you ask for edits. Video is
          described from the frame at the playhead only.
        </p>
        <button
          type="button"
          className="btn btn-outline w-full !text-[10px]"
          disabled={!hasSource || Boolean(busy) || describing || !keys.gemini.trim()}
          onClick={() => void describeClip()}
        >
          <FileText size={12} /> {clip?.description ? "Describe again" : "Describe selected clip"}
        </button>
        {describing && (
          <p className="text-[10px] text-secondary" role="status" aria-live="polite">
            Reading the frame…
            <button
              type="button"
              className="btn btn-outline btn-xs ml-2 !px-1.5"
              onClick={() => describeAbortRef.current?.abort()}
            >
              Cancel
            </button>
          </p>
        )}
        {!hasSource && <p className="text-[10px] text-secondary">Select a video or image clip to describe.</p>}
        {hasSource && !keys.gemini.trim() && <p className="text-[10px] text-secondary">Add a Gemini key to enable.</p>}
        {clip?.description && (
          <div className="border border-line bg-viewer px-2 py-1.5">
            <p className="text-[10px] leading-relaxed text-ink">{clip.description}</p>
            <button
              type="button"
              className="btn btn-outline btn-xs mt-1.5 !px-1.5 !text-[10px]"
              onClick={() => onDescribe(clip.id, null)}
            >
              Clear description
            </button>
          </div>
        )}
      </Section>

      <Section title="Upscale 4×" defaultOpen>
        <p className="text-[10px] leading-relaxed text-secondary">
          Stability&apos;s fast upscaler reconstructs detail at four times the resolution. Large sources are reduced
          locally first to meet the API&apos;s 1 MP limit.
        </p>
        <button
          type="button"
          className="btn btn-outline w-full !text-[10px]"
          disabled={!hasStill || Boolean(busy) || !keys.stability.trim()}
          onClick={() =>
            run(
              "upscale",
              async (signal) => upscaleImage(await sourceBlob(), keys.stability, { signal }),
              `Upscaled ${Date.now()}.png`,
              "Upscaled image",
            )
          }
        >
          <ZoomIn size={12} /> Upscale selected image
        </button>
        {!hasStill && <p className="text-[10px] text-secondary">Select an image clip to upscale.</p>}
        {!keys.stability.trim() && <p className="text-[10px] text-secondary">Add a Stability key to enable.</p>}
      </Section>

      <Section title="Generate image" defaultOpen>
        <p className="text-[10px] leading-relaxed text-secondary">
          Creates a new still from your prompt. No media is uploaded — only the text you type.
        </p>
        <label className="block">
          <span className="mb-1 block text-[11px] text-secondary">Output shape</span>
          <select
            className="field !w-full !px-2 text-[11px]"
            value={size}
            onChange={(event) => setSize(event.target.value as ImageSize)}
            aria-label="Generated image shape"
          >
            {IMAGE_SIZES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
        <textarea
          className="field !w-full !py-2 text-[11px]"
          rows={3}
          placeholder="e.g. a quiet film still of a train station at dawn"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          aria-label="Image prompt"
        />
        <button
          type="button"
          className="btn btn-outline w-full !text-[10px]"
          disabled={Boolean(busy) || !keys.openai.trim() || prompt.trim().length < 3}
          onClick={() =>
            run(
              "generate",
              async (signal) => generateImage(prompt, keys.openai, size, { signal }),
              `Generated ${Date.now()}.png`,
              "Generated image",
            )
          }
        >
          <Sparkles size={12} /> Generate
        </button>
        {!keys.openai.trim() && <p className="text-[10px] text-secondary">Add an OpenAI key to enable.</p>}
      </Section>

      <Section title="Outpaint" defaultOpen={false}>
        <p className="text-[10px] leading-relaxed text-secondary">
          Extends the selected image beyond its edges. The padded canvas and mask are built locally; only the composed
          image and your prompt are sent to OpenAI.
        </p>
        <SliderRow
          label="Extra canvas"
          value={padding}
          min={0.1}
          max={0.4}
          step={0.01}
          display={`${Math.round(padding * 100)}%`}
          onChange={setPadding}
        />
        <textarea
          className="field !w-full !py-2 text-[11px]"
          rows={3}
          placeholder="e.g. continue the street fading into morning fog"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          aria-label="Outpaint prompt"
        />
        <button
          type="button"
          className="btn btn-outline w-full !text-[10px]"
          disabled={!hasStill || Boolean(busy) || !keys.openai.trim() || prompt.trim().length < 3}
          onClick={() =>
            run(
              "outpaint",
              async (signal) => outpaintImage(await sourceBlob(), prompt, keys.openai, { padding, signal }),
              `Outpainted ${Date.now()}.png`,
              "Outpainted image",
            )
          }
        >
          <ImagePlus size={12} /> Extend image
        </button>
        {!hasStill && <p className="text-[10px] text-secondary">Select an image clip to extend.</p>}
      </Section>

      <Section title="About these tools" defaultOpen={false}>
        <div className="flex items-start gap-2 text-[10px] leading-relaxed text-secondary">
          <Sparkles size={13} className="mt-0.5 shrink-0" />
          <span>
            These are real third-party model calls, not canvas heuristics. Results are ordinary local media, added in
            one undoable step. Credits and rate limits are billed by your provider.
          </span>
        </div>
        <div className="flex items-start gap-2 text-[10px] leading-relaxed text-secondary">
          <ScanLine size={13} className="mt-0.5 shrink-0" />
          <span>
            Video cutout uses the current frame only. For moving subjects, use the local Cutout tools or add the frame
            as a still first.
          </span>
        </div>
        <div className="flex items-start gap-2 text-[10px] leading-relaxed text-secondary">
          <AlertCircle size={13} className="mt-0.5 shrink-0" />
          <span>
            Avatars and talking-head video need a dedicated provider and are not included. The Voice tool already
            provides BYOK speech and captions.
          </span>
        </div>
        <div className="text-[10px] leading-relaxed text-secondary">
          Keys entered here are not saved. Reloading the editor clears them; the local Cutout, Colour and Reframe tools
          keep working without any key.
        </div>
      </Section>
    </div>
  );
}
