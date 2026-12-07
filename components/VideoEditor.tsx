"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type RefObject,
} from "react";
import Link from "next/link";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  Download,
  Expand,
  FolderOpen,
  Grid3X3,
  ImagePlus,
  Loader2,
  Magnet,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  Redo2,
  Save,
  Settings2,
  Sparkles,
  SkipBack,
  SkipForward,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  CANVAS_CATEGORIES,
  CANVAS_PRESETS,
  buildTimeline,
  canvasPreset,
  canvasRatio,
  canvasSize,
  clipMap,
  downloadBlob,
  drawCover,
  fmtTime,
  itemAt,
  pickMimeType,
  QClip,
  uid,
  videoThumb,
  waitForSeek,
  type CanvasCategory,
} from "@/lib/quick";
import { editorReducer } from "@/lib/editor/reducer";
import { projectDuration } from "@/lib/editor/duration";
import {
  emptyCore,
  isAudioLayerHidden,
  isAudioLayerLocked,
  isElementHidden,
  isElementLocked,
  type EditorAction,
  type EditorCore,
  type EditorElement,
  type AudioLayer,
  type TrackKind,
} from "@/lib/editor/types";
import { DEFAULT_CLIP_SECONDS } from "@/lib/editor/constants";
import {
  audioLayerGain,
  audioTrackGain,
  drawBaseClip,
  drawElement,
  drawTransitionOverlay,
  gainEnvelope,
  sourceTime,
} from "@/lib/editor/render";
import { filterCss } from "@/lib/editor/presets";
import { jumpTime, playbackRange } from "@/lib/editor/interactions";
import { convertWebmToMp4 } from "@/lib/ffmpeg/convert";
import {
  defaultPrefs,
  EDITOR_TOOLS,
  loadPrefs,
  resetPrefs,
  savePrefs,
  workspacePreset,
  type EditorPrefs,
  type WorkspacePreset,
} from "@/lib/editor/prefs";
import { comboFromEvent, conflicts, formatCombo, SHORTCUT_LABELS, matchesShortcut, type ShortcutAction } from "@/lib/editor/shortcuts";
import { makeAudioLayer, makeTextElement } from "@/lib/editor/factories";
import { detectBeats } from "@/lib/editor/audioTools";
import { attachAudioChain, configureAudioChain, resumeAudio } from "@/lib/editor/audioGraph";
import {
  clearProject,
  deleteMediaFile,
  getTimelineTemplate,
  loadAllMediaFiles,
  loadProject,
  saveMediaFile,
  saveProject,
  saveTimelineTemplate,
} from "@/lib/editor/storage";
import {
  isCueProjectFile,
  parseProjectFile,
  projectFileName,
  serializeProjectFile,
} from "@/lib/editor/projectFile";
import { buildSnapshot } from "@/lib/assistant/prompt";
import { useClipImporter } from "@/lib/clips/studio";
import {
  kindOf,
  overlayElement,
  prepareMediaFile,
  resolveAssistantCommands,
  supported,
} from "@/lib/assistant/media";
import type { AssistantReply, AssistantResponse, ChatMessage } from "@/lib/assistant/types";
import type { ProviderStatus } from "@/lib/types";
import type { CloudMediaResult } from "@/lib/cloudMedia";
import type { AssetKind } from "@/lib/assets";
import { captionElements, captionLines } from "@/lib/voice/captions";
import { speechFileName } from "@/lib/voice/files";
import AssetSearch from "./AssetSearch";
import ChatPanel from "./ChatPanel";
import EditorTimeline, { type TimelineHandle } from "./EditorTimeline";
import MusicLibrary from "./MusicLibrary";
import {
  TOOLS,
  TOOL_DIVIDERS_BEFORE,
  ASSISTANT_TOOLS,
  ASSISTANT_SECTIONS,
  type ToolSection,
} from "./editor/Sidebar";
import { MediaLibraryPanel, LookToolsPanel, TextToolsPanel } from "./editor/LibraryPanels";
import PropertiesPanel from "./editor/PropertiesPanel";
import AIMediaPanel from "./editor/AIMediaPanel";
import CutoutPanel from "./editor/CutoutPanel";
import ColorPanel from "./editor/ColorPanel";
import FrameToolsPanel from "./editor/FrameToolsPanel";
import AssistantPanel, { assistantSurfaceOf } from "./editor/AssistantPanel";
import QuickEditsPanel from "./editor/QuickEditsPanel";
import ReferencePanel from "./ReferencePanel";
import BriefPanel from "./editor/BriefPanel";
import { buildBrief } from "@/lib/brief/build";
import type { BriefPlan, BriefRequest } from "@/lib/brief/types";
import type { ClipTransform } from "./editor/CanvasStage";
import type { KeyframeProperty } from "@/lib/editor/effects";
import VoicePanel, { type SpeechImport } from "./editor/VoicePanel";
import CanvasStage, { CANVAS_OVERSCROLL } from "./editor/CanvasStage";
import { useReferenceStudio, type ReferenceStudio } from "@/lib/reference/studio";
import { buildReplayCore } from "@/lib/replay/rebuild";
import type { ReplayOptions, ReplayRecipe } from "@/lib/replay/types";
import {
  applyStyle,
  decodeStyle,
  decodedFromRecipe,
  looksLikeStyleRequest,
  sanitizeRecipe,
  templateToStyleRecipe,
  type DecodedStyle,
} from "@/lib/style";
import { loadTemplates } from "@/lib/templates";
import { IconButton, ProgressBar, useMediaQuery } from "./editor/ui";

type MediaEl = HTMLMediaElement | HTMLImageElement;

/** Accept image links dropped from web pages, plus data URLs from local images. */
function normalizeDroppedUrl(raw: string): string | null {
  const value = raw.trim();
  if (/^data:image\//i.test(value)) return value;
  try {
    const url = new URL(value, window.location.href);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function drawAudioCard(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  label: string,
  t: number,
): void {
  ctx.fillStyle = "#111214";
  ctx.fillRect(0, 0, w, h);
  const bars = 42;
  const gap = w / bars;
  ctx.fillStyle = "rgba(255,255,255,0.38)";
  for (let i = 0; i < bars; i++) {
    const wave =
      Math.abs(Math.sin(i * 0.55 + t * 2.1)) * 0.5 + Math.abs(Math.cos(i * 0.21 - t * 1.3)) * 0.5;
    const bh = Math.max(4, wave * h * 0.22);
    ctx.fillRect(i * gap + gap * 0.22, (h - bh) / 2, gap * 0.5, bh);
  }
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.font = `600 ${Math.round(w * 0.026)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.fillText(label.slice(0, 32), w / 2, h * 0.78);
}

/**
 * Canvas + MediaRecorder gives us a frame-accurate preview of every overlay and
 * transition, but browsers record WebM. Convert that intermediate to MP4 with
 * the local FFmpeg.wasm worker so Export always produces a playable .mp4 file.
 * Nothing is uploaded; the worker's temporary MEMFS files are removed per job.
 */
async function convertToMp4(
  source: Blob,
  onProgress?: (percent: number) => void,
): Promise<Blob> {
  if (source.size === 0) {
    throw new Error("The browser recorder produced an empty video. Try exporting again.");
  }

  onProgress?.(2);
  const bytes = await convertWebmToMp4(source, onProgress);
  const mp4Bytes = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  mp4Bytes.set(bytes);
  const blob = new Blob([mp4Bytes], { type: "video/mp4" });
  const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  if (
    blob.size === 0 ||
    header.length < 8 ||
    String.fromCharCode(...header.slice(4, 8)) !== "ftyp"
  ) {
    throw new Error("The MP4 conversion returned an empty file. Try exporting again.");
  }
  onProgress?.(100);
  return blob;
}

function ToggleRow({
  label,
  detail,
  checked,
  onChange,
}: {
  label: string;
  detail?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-start justify-between gap-3 py-1">
      <span className="min-w-0">
        <span className="block text-[11px] font-medium">{label}</span>
        {detail && <span className="block text-[10px] leading-snug text-secondary">{detail}</span>}
      </span>
      <input
        type="checkbox"
        className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-white"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-label={label}
      />
    </label>
  );
}

function NumberSetting({
  label,
  value,
  min,
  max,
  step = 1,
  suffix,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <span className="flex items-center gap-2">
        <input
          type="number"
          className="field font-mono text-[12px]"
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={(e) => {
            const next = Number(e.target.value);
            if (Number.isFinite(next)) onChange(Math.min(max, Math.max(min, next)));
          }}
          aria-label={label}
        />
        {suffix && <span className="font-mono text-[10px] text-secondary">{suffix}</span>}
      </span>
    </label>
  );
}

export default function VideoEditor({ initialTool = "media" }: { initialTool?: ToolSection }) {
  const [state, dispatch] = useReducer(editorReducer, undefined, () => ({
    past: [],
    future: [],
    present: emptyCore(),
  }));
  const core = state.present;

  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [briefBusy, setBriefBusy] = useState<string | null>(null);
  const [briefError, setBriefError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState(0);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [activeTool, setActiveTool] = useState<ToolSection>(initialTool);
  const [assetKind, setAssetKind] = useState<AssetKind>("video");
  const [prefs, setPrefs] = useState<EditorPrefs>(defaultPrefs);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsDialogRef = useRef<HTMLDivElement>(null);
  const [canvasCategory, setCanvasCategory] = useState<CanvasCategory>(() => canvasPreset(core.aspect).category);
  const [remapAction, setRemapAction] = useState<ShortcutAction | null>(null);
  const [isMac, setIsMac] = useState(false);
  const libraryOpen = prefs.panels.libraryOpen;
  const propsOpen = prefs.panels.propsOpen;
  const timelineOpen = prefs.panels.timelineOpen;
  const timelineHeight = prefs.panels.timelineHeight;
  const patchPanels = useCallback(
    (patch: Partial<EditorPrefs["panels"]>) =>
      setPrefs((current) => ({ ...current, panels: { ...current.panels, ...patch } })),
    [],
  );
  const patchPrefs = useCallback(
    (patch: Partial<EditorPrefs>) => setPrefs((current) => ({ ...current, ...patch })),
    [],
  );

  // Move focus into the modal settings dialog and return it to the trigger on close.
  useEffect(() => {
    if (!settingsOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() => settingsDialogRef.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      previous?.focus?.();
    };
  }, [settingsOpen]);

  const [previewClipId, setPreviewClipId] = useState<string | null>(null);
  const [viewerScale, setViewerScale] = useState(1);
  const [previewSpeed, setPreviewSpeed] = useState(1);
  const [mobileTab, setMobileTab] = useState<"media" | "timeline" | "properties" | "assistant">(
    initialTool === "assistant" ? "assistant" : "media",
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [ask, setAsk] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [assistantMode, setAssistantMode] = useState<"ai" | "local" | "checking">("checking");
  const [assistantProvider, setAssistantProvider] = useState<string | null>(null);
  const [providerStatus, setProviderStatus] = useState<ProviderStatus | null>(null);
  const [hydrated, setHydrated] = useState(false);
  // Don't write preferences back until the saved copy has been loaded, otherwise
  // the default values overwrite it on mount (and again under Strict Mode).
  const [prefsReady, setPrefsReady] = useState(false);
  const [boot, setBoot] = useState<{ label: string; value: number } | null>({
    label: "Starting editor",
    value: 6,
  });
  const [job, setJob] = useState<{ label: string; value: number; detail: string } | null>(null);

  // Keep the picker on the group of the active frame when the assistant or a style recipe changes it.
  useEffect(() => {
    setCanvasCategory(canvasPreset(core.aspect).category);
  }, [core.aspect]);

  // One resolved frame size for preview, overlays and export (including custom resolutions).
  const frame = useMemo(
    () => canvasSize(core.aspect, core.customWidth, core.customHeight),
    [core.aspect, core.customWidth, core.customHeight],
  );

  const isMobile = useMediaQuery("(max-width: 899px)");
  const isCompact = useMediaQuery("(max-width: 1279px)");
  // Keep persisted preferences intact; narrow screens only use tighter effective sizes.
  const libraryWidth = isCompact ? Math.min(prefs.panels.libraryWidth, 224) : prefs.panels.libraryWidth;
  const propsWidth = isCompact ? Math.min(prefs.panels.propsWidth, 260) : prefs.panels.propsWidth;
  // The timeline height is user-owned: the 50vh cap below keeps the viewer usable,
  // and clamping it here would make the resize grip stop working on compact widths.
  const effectiveTimelineHeight = timelineHeight;

  const fileRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const mediaRef = useRef<Map<string, MediaEl>>(new Map());
  const overlayMediaRef = useRef<Map<string, MediaEl>>(new Map());
  const layerMediaRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const playheadRef = useRef(0);
  const playingRef = useRef(false);
  const coreRef = useRef(core);
  const selectElementRef = useRef<(id: string | null) => void>(() => undefined);
  const previewRef = useRef<{ id: string; patch: Partial<EditorElement> } | null>(null);
  const previewSegmentRef = useRef<{ id: string; patch: Partial<ClipTransform> } | null>(null);
  const messagesRef = useRef(messages);
  const clipsRef = useRef(core.clips);
  const exportRef = useRef<() => void>(() => undefined);
  const projectFileRef = useRef<HTMLInputElement>(null);
  const replaceImageRef = useRef<HTMLInputElement>(null);
  const replaceTargetRef = useRef<string | null>(null);
  const timelineRef = useRef<TimelineHandle>(null);
  const chatInputRef = useRef<HTMLTextAreaElement | null>(null);
  const currentTimeRef = useRef<HTMLSpanElement>(null);
  const resizeRef = useRef<{ y: number; height: number } | null>(null);
  const clipboardRef = useRef<{ kind: "segment" | "element" | "audio"; data: unknown } | null>(null);
  const jobTimerRef = useRef<number | null>(null);
  const bootTimerRef = useRef<number | null>(null);
  // sendChat is created before the studio hook below; a ref keeps the latest
  // studio available there without reading it during render (temporal dead zone).
  const referenceStudioRef = useRef<ReferenceStudio | null>(null);
  const appliedTemplateRef = useRef(false);
  const appliedCueRef = useRef(false);
  const pendingTemplateRef = useRef<ReturnType<typeof templateToStyleRecipe> | null>(null);

  coreRef.current = core;
  messagesRef.current = messages;
  clipsRef.current = core.clips;
  playingRef.current = core.playing;
  // During playback the ref is driven by the animation loop; only sync it from
  // React state once playback has stopped so the playhead never jumps backwards.
  if (!core.playing) playheadRef.current = core.playhead;

  const act = useCallback((action: EditorAction) => dispatch(action), []);

  // One deletion path for every surface (properties, timeline toolbar, keyboard).
  // Selection helpers can leave selectedId null while multiSelectedIds is set,
  // so checking the group first is what makes the button work in every case.
  const deleteSelection = useCallback(() => {
    const c = coreRef.current;
    const lockedElement = c.multiSelectedIds.length
      ? c.elements.find((el) => c.multiSelectedIds.includes(el.id) && isElementLocked(el, c.tracks))
      : c.selectedElementId
        ? c.elements.find((el) => el.id === c.selectedElementId && isElementLocked(el, c.tracks))
        : undefined;
    const lockedAudio = c.multiSelectedIds.length
      ? c.audioLayers.find((a) => c.multiSelectedIds.includes(a.id) && isAudioLayerLocked(a, c.tracks))
      : c.selectedAudioId
        ? c.audioLayers.find((a) => a.id === c.selectedAudioId && isAudioLayerLocked(a, c.tracks))
        : undefined;
    const lockedSegment = c.multiSelectedIds.length
      ? c.tracks.find((t) => t.kind === "main" && t.locked)
      : c.selectedId && c.tracks.find((t) => t.kind === "main")?.locked
        ? c.tracks.find((t) => t.kind === "main")
        : undefined;
    if (lockedElement || lockedAudio || lockedSegment) {
      setNotice("That layer is locked. Unlock it before deleting.");
      return;
    }
    if (c.multiSelectedIds.length > 0) {
      act({ type: "removeMany", ids: c.multiSelectedIds });
    } else if (c.selectedId) {
      act({ type: "remove", id: c.selectedId });
    } else if (c.selectedElementId) {
      act({ type: "removeElement", id: c.selectedElementId });
    } else if (c.selectedAudioId) {
      act({ type: "removeAudioLayer", id: c.selectedAudioId });
    }
  }, [act]);

  // Long-running import work gets a visible, steadily advancing bar. The value
  // creeps while files are decoded and jumps to 100 when the work commits.
  const beginJob = useCallback((label: string, detail = "Working…") => {
    if (jobTimerRef.current !== null) window.clearTimeout(jobTimerRef.current);
    setJob({ label, value: 4, detail });
  }, []);
  const endJob = useCallback((label: string, detail: string) => {
    if (jobTimerRef.current !== null) window.clearTimeout(jobTimerRef.current);
    setJob({ label, value: 100, detail });
    jobTimerRef.current = window.setTimeout(
      () => setJob((current) => (current?.value === 100 ? null : current)),
      900,
    );
  }, []);
  const abortJob = useCallback(() => {
    if (jobTimerRef.current !== null) window.clearTimeout(jobTimerRef.current);
    jobTimerRef.current = null;
    setJob(null);
  }, []);
  const jobActive = job !== null && job.value < 100;
  useEffect(() => {
    if (!jobActive) return;
    const timer = window.setInterval(() => {
      setJob((current) => {
        if (!current || current.value >= 100) return current;
        const next = Math.min(92, current.value + Math.max(1, Math.round((92 - current.value) / 7)));
        return { ...current, value: next };
      });
    }, 160);
    return () => window.clearInterval(timer);
  }, [jobActive, job?.label]);

  const byId = useMemo(() => clipMap(core.clips), [core.clips]);
  const items = useMemo(() => buildTimeline(core.segments, byId), [core.segments, byId]);
  const total = useMemo(() => projectDuration(core), [core]);

  // Playback drives these small DOM nodes directly so the whole editor does not
  // re-render on every animation frame.
  const paintPlayhead = useCallback((t: number) => {
    timelineRef.current?.setPlayhead(t);
    if (currentTimeRef.current) currentTimeRef.current.textContent = fmtTime(t);
  }, []);

  const commitPlayhead = useCallback(
    (): EditorAction => ({ type: "seek", time: playheadRef.current }),
    [],
  );

  const togglePlay = useCallback(() => {
    if (core.playing) {
      act({
        type: "batch",
        actions: [commitPlayhead(), { type: "playing", value: false }],
      });
      return;
    }
    if (total <= 0) return;
    const range = playbackRange(core, total);
    const hasRange = core.inPoint !== null || core.outPoint !== null;
    const insideRange =
      playheadRef.current >= range.start - 0.01 && playheadRef.current <= range.end + 0.01;
    const start = hasRange && insideRange ? range.start : 0;
    const end = hasRange && insideRange ? range.end : total;
    const atEnd = playheadRef.current >= end - 0.02;
    if (atEnd) {
      playheadRef.current = start;
      act({
        type: "batch",
        actions: [
          { type: "seek", time: start },
          { type: "playing", value: true },
        ],
      });
      return;
    }
    act({ type: "playing", value: true });
  }, [act, commitPlayhead, core, total]);

  const toggleTimeline = useCallback(
    () => setPrefs((current) => ({ ...current, panels: { ...current.panels, timelineOpen: !current.panels.timelineOpen } })),
    [],
  );

  const selected = core.segments.find((s) => s.id === core.selectedId) ?? null;
  const selectedItem = items.find((i) => i.seg.id === core.selectedId) ?? null;
  const selectedClip = selected ? byId.get(selected.clipId) : undefined;
  const selectedElement = core.selectedElementId
    ? core.elements.find((e) => e.id === core.selectedElementId)
    : undefined;
  const selectedImageClip = [selectedClip, selectedElement?.clipId ? byId.get(selectedElement.clipId) : undefined]
    .find((clip) => clip?.kind === "image") ?? null;
  const previewClip = previewClipId ? byId.get(previewClipId) : undefined;

  const shortcutClashes = useMemo(() => new Set(conflicts(prefs.shortcuts).flat()), [prefs.shortcuts]);

  const openTool = (tool: ToolSection) => {
    setActiveTool(tool);
    if (isMobile) setMobileTab(ASSISTANT_SECTIONS.has(tool) ? "assistant" : "media");
    else patchPanels({ libraryOpen: true });
    if (tool === "assistant") {
      window.setTimeout(() => chatInputRef.current?.focus(), 0);
    }
  };

  // Preferences and platform details are loaded after hydration to avoid a server/client mismatch.
  useEffect(() => {
    const saved = loadPrefs();
    setPrefs(saved);
    setPreviewSpeed(saved.playback.speed);
    setIsMac(/Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent));
    setPrefsReady(true);
  }, []);
  useEffect(() => {
    if (!prefsReady) return;
    if (prefs.accessibility.highContrast) document.documentElement.dataset.contrast = "high";
    else delete document.documentElement.dataset.contrast;
    document.documentElement.dataset.reducedMotion = String(prefs.accessibility.reducedMotion);
    document.documentElement.dataset.tooltips = String(prefs.accessibility.tooltips);
    document.documentElement.dataset.announcements = String(prefs.accessibility.announcements);
    document.documentElement.dataset.editorTool = prefs.tool;
    document.documentElement.style.fontSize = `${Math.round(16 * prefs.accessibility.scale)}px`;
    savePrefs(prefs);
  }, [prefs, prefsReady]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    fetch("/api/status")
      .then((r) => r.json())
      .then((s: ProviderStatus) => {
        setProviderStatus(s);
        setAssistantMode(s.configured ? "ai" : "local");
        setBoot((b) => (b ? { ...b, label: "Checking local engine", value: Math.max(b.value, 30) } : b));
      })
      .catch(() => {
        setAssistantMode("local");
        setBoot((b) => (b ? { ...b, label: "Using local engine", value: Math.max(b.value, 30) } : b));
      });
  }, []);

  // Restore a saved project, including the original files held in IndexedDB.
  useEffect(() => {
    let cancelled = false;
    setBoot({ label: "Restoring saved project", value: 44 });
    void loadProject()
      .then(async (restored) => {
        if (cancelled) return;
        setBoot({ label: "Preparing media", value: 62 });
        if (restored && restored.core.clips.length > 0) {
          dispatch({ type: "replaceCore", core: restored.core });
          setSavedAt(restored.savedAt);
          setNotice("Project restored from this browser");
          const videos = restored.core.clips.filter((clip) => clip.kind === "video");
          for (let i = 0; i < videos.length; i++) {
            const clip = videos[i];
            const thumb = await videoThumb(clip.url);
            if (cancelled) return;
            if (thumb) dispatch({ type: "updateClip", id: clip.id, patch: { thumb } });
            setBoot({
              label: "Preparing media",
              value: Math.round(62 + (32 * (i + 1)) / Math.max(1, videos.length)),
            });
          }
        }
      })
      .catch(() => {
        // A broken saved project must never keep the editor from loading.
      })
      .finally(() => {
        if (cancelled) return;
        setHydrated(true);
        setBoot({ label: "Ready", value: 100 });
        bootTimerRef.current = window.setTimeout(() => setBoot(null), 450);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /** Pause cached media so a loaded timeline does not reuse stale elements. */
  function releaseMediaElements() {
    for (const el of [...mediaRef.current.values(), ...overlayMediaRef.current.values()]) {
      if (el instanceof HTMLMediaElement) {
        el.pause();
        el.removeAttribute("src");
        el.load();
      }
    }
    for (const el of layerMediaRef.current.values()) {
      el.pause();
      el.removeAttribute("src");
      el.load();
    }
    mediaRef.current.clear();
    overlayMediaRef.current.clear();
    layerMediaRef.current.clear();
  }

  /** Download the current timeline — with its media — as a reusable `.cue` file. */
  async function saveProjectFile(toLibrary = false) {
    if (items.length === 0) {
      setError("Add at least one clip before saving a template.");
      return;
    }
    setError("");
    beginJob(toLibrary ? "Saving to template library" : "Saving .cue file", "Packing media");
    try {
      const media = await loadAllMediaFiles();
      const blob = await serializeProjectFile(coreRef.current, media, (fraction) => {
        setJob((current) =>
          current ? { ...current, value: Math.round(8 + fraction * 84) } : current,
        );
      });
      if (toLibrary) {
        await saveTimelineTemplate({
          id: uid("tpl"),
          name: coreRef.current.projectName || "Untitled template",
          savedAt: Date.now(),
          size: blob.size,
          blob,
        });
        setNotice("Saved to Templates — open it from the library");
      } else {
        const filename = projectFileName(coreRef.current.projectName);
        downloadBlob(blob, filename);
        setNotice(`${filename} saved — swap or remove images anytime`);
      }
      endJob("Template saved", blob.size ? `${Math.round(blob.size / 1024)} KB` : "Done");
    } catch (cause) {
      abortJob();
      setError(cause instanceof Error ? cause.message : "Could not save that template.");
    }
  }

  /** Open a `.cue` timeline file and put its images on the timeline, ready to edit. */
  async function openProjectFile(file: File) {
    if (!isCueProjectFile(file.name)) {
      setError("Choose a .cue timeline file.");
      return;
    }
    setError("");
    act({ type: "playing", value: false });
    beginJob("Opening Cue template", file.name);
    try {
      const parsed = await parseProjectFile(file);
      if (parsed.core.clips.length === 0) {
        throw new Error("That template has no usable media in it.");
      }
      for (const [id, media] of parsed.files) await saveMediaFile(id, media);
      releaseMediaElements();
      dispatch({ type: "replaceCore", core: parsed.core });
      const saved = await saveProject(parsed.core);
      setSavedAt(saved);
      setNotice(`${parsed.name} loaded — replace or remove images, then export`);
      endJob("Template loaded", `${parsed.core.clips.length} clip(s)`);
    } catch (cause) {
      abortJob();
      setError(cause instanceof Error ? cause.message : "Could not open that template.");
    }
  }

  /** Swap an image while keeping its cut, position and effects. */
  async function replaceImage(file: File) {
    const targetId = replaceTargetRef.current;
    const target = targetId ? byId.get(targetId) : undefined;
    if (!target) return;
    replaceTargetRef.current = null;
    setError("");
    beginJob("Replacing image", file.name);
    try {
      const fresh = await prepareMediaFile(file);
      const current = coreRef.current;
      const duration = target.duration > 0 ? target.duration : fresh.duration;
      const replacement: QClip = { ...fresh, duration };
      const clamp = (t: number) => Math.max(0, Math.min(t, duration));
      dispatch({
        type: "replaceCore",
        core: {
          ...current,
          clips: current.clips.map((c) => (c.id === target.id ? replacement : c)),
          segments: current.segments.map((s) =>
            s.clipId === target.id ? { ...s, clipId: fresh.id, in: clamp(s.in), out: clamp(s.out) } : s,
          ),
          elements: current.elements.map((e) =>
            e.clipId === target.id ? { ...e, clipId: fresh.id, label: replacement.name } : e,
          ),
          audioLayers: current.audioLayers.map((a) =>
            a.clipId === target.id ? { ...a, clipId: fresh.id } : a,
          ),
        },
      });
      setNotice(`${file.name} replaced — timing and effects kept`);
      endJob("Image replaced", file.name);
    } catch (cause) {
      abortJob();
      setError(cause instanceof Error ? cause.message : "Could not replace that image.");
    }
  }

  // A "Use" link from /templates applies after the saved project is restored,
  // so it rebuilds the clips you actually have rather than the empty starter.
  useEffect(() => {
    if (!hydrated || appliedTemplateRef.current) return;
    appliedTemplateRef.current = true;
    const id = new URLSearchParams(window.location.search).get("template");
    if (!id) return;
    // Land in the assistant so the user can keep directing the edit in words.
    openTool("assistant");
    const template = loadTemplates().find((item) => item.id === id);
    if (!template) {
      setNotice("That template is no longer in this browser");
      return;
    }
    const recipe = templateToStyleRecipe(template);
    const result = applyStyle(recipe, coreRef.current, null);
    if (!result) {
      // Nothing to cut yet: match the frame now and apply on the first import.
      pendingTemplateRef.current = recipe;
      dispatch({
        type: "replaceCore",
        core: {
          ...coreRef.current,
          aspect: recipe.aspect,
          projectName: `${template.name} — Cue edit`,
        },
      });
      setNotice(`${template.name} ready — add a clip to apply the cuts`);
      return;
    }
    dispatch({ type: "replaceCore", core: result.core });
    setNotice(`Applied ${template.name}`);
  }, [hydrated]);

  // A saved timeline template opened from /templates?cue=<id>.
  useEffect(() => {
    if (!hydrated || appliedCueRef.current) return;
    const id = new URLSearchParams(window.location.search).get("cue");
    if (!id) return;
    appliedCueRef.current = true;
    void getTimelineTemplate(id)
      .then((record) => {
        if (!record) {
          setNotice("That template is no longer in this browser");
          return;
        }
        const file = new File([record.blob], `${record.name}.cue`, { type: "application/json" });
        return openProjectFile(file);
      })
      .catch(() => setNotice("Couldn't open that template"));
  }, [hydrated]);

  useEffect(() => {
    if (!pendingTemplateRef.current) return;
    const recipe = pendingTemplateRef.current;
    const result = applyStyle(recipe, core, null);
    if (!result) return;
    pendingTemplateRef.current = null;
    dispatch({ type: "replaceCore", core: result.core });
    setNotice(`Applied ${recipe.name}`);
  }, [core]);

  // Debounced autosave of the edit itself (media bytes live in IndexedDB).
  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      void saveProject(core).then(setSavedAt);
    }, 700);
    return () => window.clearTimeout(timer);
  }, [core, hydrated]);

  useEffect(() => {
    return () => {
      if (jobTimerRef.current !== null) window.clearTimeout(jobTimerRef.current);
      if (bootTimerRef.current !== null) window.clearTimeout(bootTimerRef.current);
      mediaRef.current.forEach((el) => {
        if (el instanceof HTMLMediaElement) {
          el.pause();
          el.removeAttribute("src");
          el.load();
        }
      });
      overlayMediaRef.current.forEach((el) => {
        if (el instanceof HTMLMediaElement) {
          el.pause();
          el.removeAttribute("src");
          el.load();
        }
      });
      layerMediaRef.current.forEach((el) => {
        el.pause();
        el.removeAttribute("src");
        el.load();
      });
      clipsRef.current.forEach((c) => URL.revokeObjectURL(c.url));
    };
  }, []);

  const ensureMedia = useCallback(
    (clip: QClip): MediaEl => {
      let el = mediaRef.current.get(clip.id);
      if (!el) {
        if (clip.kind === "image") {
          const img = new Image();
          img.src = clip.url;
          el = img;
        } else {
          const m = document.createElement(clip.kind === "video" ? "video" : "audio");
          m.src = clip.url;
          m.preload = "auto";
          (m as HTMLVideoElement).playsInline = true;
          (m as HTMLMediaElement).muted = core.muted;
          el = m;
        }
        mediaRef.current.set(clip.id, el);
      }
      return el;
    },
    [core.muted],
  );

  const ensureOverlayMedia = useCallback((element: EditorElement): MediaEl | undefined => {
    if (!element.clipId || (element.kind !== "video" && element.kind !== "image")) return undefined;
    const clip = coreRef.current.clips.find((c) => c.id === element.clipId);
    if (!clip) return undefined;
    let el = overlayMediaRef.current.get(element.id);
    if (!el) {
      if (clip.kind === "image") {
        const img = new Image();
        img.src = clip.url;
        el = img;
      } else {
        const v = document.createElement("video");
        v.src = clip.url;
        v.preload = "auto";
        v.muted = true;
        v.playsInline = true;
        el = v;
      }
      overlayMediaRef.current.set(element.id, el);
    }
    return el;
  }, []);

  const ensureLayerMedia = useCallback((layer: AudioLayer, clips: Map<string, QClip>) => {
    let el = layerMediaRef.current.get(layer.id);
    if (!el) {
      const clip = clips.get(layer.clipId);
      if (!clip) return undefined;
      el = document.createElement("audio");
      el.src = clip.url;
      el.preload = "auto";
      attachAudioChain(el);
      layerMediaRef.current.set(layer.id, el);
    }
    return el;
  }, []);

  const overlayLookup = useCallback(
    (clipId: string): MediaEl | undefined => {
      const element = coreRef.current.elements.find((e) => e.clipId === clipId);
      return element ? overlayMediaRef.current.get(element.id) : undefined;
    },
    [],
  );

  const pauseAll = useCallback(() => {
    mediaRef.current.forEach((el) => {
      if (el instanceof HTMLMediaElement && !el.paused) el.pause();
    });
    overlayMediaRef.current.forEach((el) => {
      if (el instanceof HTMLMediaElement && !el.paused) el.pause();
    });
    layerMediaRef.current.forEach((el) => {
      if (!el.paused) el.pause();
    });
  }, []);

  const drawAt = useCallback(
    (t: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const { w, h } = frame;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#111214";
      ctx.fillRect(0, 0, w, h);

      if (previewClipId) {
        const clip = byId.get(previewClipId);
        if (clip?.kind === "video") {
          const el = ensureMedia(clip);
          if (el instanceof HTMLVideoElement && el.readyState >= 2) {
            drawCover(ctx, el, el.videoWidth, el.videoHeight, w, h);
          }
        } else if (clip) {
          const el = ensureMedia(clip);
          if (el instanceof HTMLImageElement && el.complete && el.naturalWidth) {
            drawCover(ctx, el, el.naturalWidth, el.naturalHeight, w, h);
          }
        }
        return;
      }

      const item = itemAt(items, t);
      const mainTrack = core.tracks.find((tr) => tr.kind === "main");
      if (item && !mainTrack?.hidden) {
        ensureMedia(item.clip);
        // A live transform gesture overrides the clip's own keyframes on the
        // dragged properties, so the preview shows the drag, not the animation.
        const previewSeg = previewSegmentRef.current;
        const previewItem =
          previewSeg && item.seg.id === previewSeg.id
            ? { ...item, seg: { ...item.seg, fx: { ...item.seg.fx, ...previewSeg.patch } } }
            : item;
        const previewKeyframes = previewSeg
          ? core.keyframes.filter(
              (k) => !(k.targetId === previewSeg.id && Object.keys(previewSeg.patch).includes(k.property)),
            )
          : core.keyframes;
        const drawn = drawBaseClip(ctx, previewItem, t, (id) => mediaRef.current.get(id), w, h, {
          keyframes: previewKeyframes,
          transitions: core.transitions,
        });
        if (!drawn) {
          if (item.clip.kind === "audio") {
            drawAudioCard(ctx, w, h, item.clip.name, t - item.start);
          } else {
            ctx.fillStyle = "rgba(255,255,255,0.6)";
            ctx.font = `500 ${Math.round(w * 0.024)}px ui-sans-serif, system-ui, sans-serif`;
            ctx.textAlign = "center";
            ctx.fillText(item.clip.name.slice(0, 28), w / 2, h / 2);
          }
        }
        for (const transition of core.transitions) {
          if (transition.enabled === false || transition.duration <= 0) continue;
          const incoming = transition.toId === item.seg.id;
          const outgoing = transition.fromId === item.seg.id;
          if (!incoming && !outgoing) continue;
          const progress = incoming
            ? (t - item.start) / transition.duration
            : 1 - (item.start + item.duration - t) / transition.duration;
          drawTransitionOverlay(ctx, transition, progress, w, h);
        }
      } else {
        ctx.strokeStyle = "rgba(255,255,255,0.06)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 80) {
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
        }
        for (let y = 0; y <= h; y += 80) {
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
        }
        ctx.stroke();
        ctx.strokeStyle = "rgba(255,255,255,0.22)";
        ctx.lineWidth = Math.max(2, Math.round(w * 0.002));
        ctx.strokeRect(w * 0.16, h * 0.28, w * 0.68, h * 0.44);
        ctx.fillStyle = "rgba(255,255,255,0.82)";
        ctx.font = `600 ${Math.round(w * 0.038)}px ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(items.length ? "End of timeline" : "Your edit appears here", w / 2, h / 2);
      }

      for (const element of core.elements) {
        // A hidden element or a hidden lane is never drawn to the canvas.
        if (isElementHidden(element, core.tracks)) continue;
        // Direct canvas dragging paints through a draft patch so a drag is one
        // undoable action instead of one action per pointer-move event.
        const preview = previewRef.current?.id === element.id ? previewRef.current.patch : null;
        const drawn = preview ? { ...element, ...preview } : element;
        if (drawn.kind === "video" || drawn.kind === "image") ensureOverlayMedia(drawn);
        drawElement(ctx, drawn, t, (id) => overlayLookup(id), w, h, { keyframes: core.keyframes });
      }
    },
    [frame, core.tracks, core.elements, core.keyframes, core.transitions, items, byId, previewClipId, ensureMedia, ensureOverlayMedia, overlayLookup],
  );

  const syncMedia = useCallback(
    (t: number) => {
      const active = itemAt(items, t);
      mediaRef.current.forEach((el, id) => {
        if (!(el instanceof HTMLMediaElement)) return;
        const isActive = !!active && active.clip.id === id && !previewClipId;
        if (!isActive) {
          if (!el.paused) el.pause();
          return;
        }
        const target = sourceTime(active, t);
        if (Math.abs(el.currentTime - target) > 0.25 / (active.seg.fx?.speed ?? 1)) {
          try {
            el.currentTime = target;
          } catch {
            /* not seekable yet */
          }
        }
        el.playbackRate = Math.max(0.25, Math.min(4, Math.abs(active.seg.fx?.speed ?? 1)));
        el.volume = Math.max(0, Math.min(1, active.seg.fx?.volume ?? 1));
        if (playingRef.current && previewSpeed > 0 && el.paused) el.play().catch(() => undefined);
        else if (previewSpeed < 0 && !el.paused) el.pause();
      });

      for (const element of core.elements) {
        if (element.kind !== "video" || !element.clipId) continue;
        if (isElementHidden(element, core.tracks)) {
          const hidden = overlayMediaRef.current.get(element.id);
          if (hidden instanceof HTMLVideoElement && !hidden.paused) hidden.pause();
          continue;
        }
        const el = overlayMediaRef.current.get(element.id);
        if (!(el instanceof HTMLVideoElement)) continue;
        const inWindow = t >= element.start && t < element.start + element.duration;
        if (!inWindow) {
          if (!el.paused) el.pause();
          continue;
        }
        const target = (element.sourceIn ?? 0) + (t - element.start);
        if (Math.abs(el.currentTime - target) > 0.3) {
          try {
            el.currentTime = target;
          } catch {
            /* not seekable */
          }
        }
        el.volume = element.opacity;
        if (playingRef.current && previewSpeed > 0 && el.paused) el.play().catch(() => undefined);
        else if (previewSpeed < 0 && !el.paused) el.pause();
      }

      for (const layer of core.audioLayers) {
        const el = ensureLayerMedia(layer, byId);
        if (!el) continue;
        // A hidden lane (or a muted track) never plays in preview.
        if (isAudioLayerHidden(layer, core.tracks)) {
          if (!el.paused) el.pause();
          continue;
        }
        const inWindow = t >= layer.start && t < layer.start + layer.duration;
        if (!inWindow) {
          if (!el.paused) el.pause();
          continue;
        }
        const target = layer.sourceIn + (t - layer.start);
        if (Math.abs(el.currentTime - target) > 0.28) {
          try {
            el.currentTime = target;
          } catch {
            /* not seekable */
          }
        }
        const gain = core.muted ? 0 : audioLayerGain(layer, t, core.keyframes) * audioTrackGain(layer, core.tracks);
        const peaks = byId.get(layer.clipId)?.peaks;
        const averagePeak = peaks?.length
          ? peaks.reduce((sum, value) => sum + value, 0) / peaks.length
          : undefined;
        const processed = configureAudioChain(el, {
          noiseReduction: layer.noiseReduction ?? 0,
          normalize: Boolean(layer.normalize),
          averagePeak,
          gain,
        });
        // Elements without a Web Audio chain fall back to plain media volume.
        if (!processed) el.volume = gain;
        if (layer.pitch) el.playbackRate = Math.max(0.5, Math.min(2, layer.pitch));
        if (playingRef.current && previewSpeed > 0 && el.paused) {
          resumeAudio();
          el.play().catch(() => undefined);
        }
        else if (previewSpeed < 0 && !el.paused) el.pause();
      }
    },
    [items, core.audioLayers, core.elements, core.keyframes, core.tracks, core.muted, byId, previewClipId, previewSpeed, ensureLayerMedia],
  );

  useEffect(() => {
    mediaRef.current.forEach((el) => {
      if (el instanceof HTMLMediaElement) el.muted = core.muted;
    });
  }, [core.muted]);

  useEffect(() => {
    drawAt(playheadRef.current);
    paintPlayhead(playheadRef.current);
    // Track flags (hidden/locked) change what is drawn, so they repaint too.
  }, [core.aspect, core.tracks, items, core.selectedId, core.elements, previewClipId, isMobile, drawAt, paintPlayhead]);

  useEffect(() => {
    if (!core.playing || total <= 0) {
      pauseAll();
      return;
    }
    const range = playbackRange(core, total);
    // An in/out range only confines playback when the playhead starts inside
    // it. Otherwise a stray in-point would trap playback in a short loop.
    const hasRange = core.inPoint !== null || core.outPoint !== null;
    const insideRange =
      playheadRef.current >= range.start - 0.01 && playheadRef.current <= range.end + 0.01;
    const useRange = hasRange && insideRange;
    const start = useRange ? range.start : 0;
    const end = useRange ? range.end : total;
    const loop = useRange && prefs.playback.loopRange;
    let raf = 0;
    let last: number | null = null;
    const step = (now: number) => {
      // The first rAF timestamp can be earlier than performance.now() when the
      // effect runs after the frame started. A negative delta used to send the
      // playhead below 0 and stop playback on the first frame.
      if (last === null) last = now;
      const elapsed = Math.max(0, Math.min(0.1, (now - last) / 1000));
      last = now;
      const dt = elapsed * previewSpeed;
      let t = playheadRef.current + dt;
      if (t > end || t < start) {
        if (loop) {
          t = t > end ? start : end;
        } else {
          t = dt >= 0 ? end : start;
          playheadRef.current = t;
          syncMedia(t);
          drawAt(t);
          paintPlayhead(t);
          act({ type: "batch", actions: [{ type: "seek", time: t }, { type: "playing", value: false }] });
          return;
        }
      }
      playheadRef.current = t;
      syncMedia(t);
      drawAt(t);
      paintPlayhead(t);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [core, core.playing, total, previewSpeed, prefs.playback.loopRange, syncMedia, drawAt, pauseAll, paintPlayhead, act]);

  const seekTo = useCallback(
    (t: number) => {
      const next = Math.max(0, t);
      playheadRef.current = next;
      act({ type: "seek", time: next });
      pauseAll();
      syncMedia(next);
      drawAt(next);
      paintPlayhead(next);
    },
    [act, pauseAll, syncMedia, drawAt, paintPlayhead],
  );

  /**
   * Selecting a timeline clip brings the playhead inside it — the way
   * selecting an overlay already does — so the preview shows that clip and
   * its transform handles. Scrubbing away afterwards stays free: this only
   * reacts to the selected clip CHANGING, not to playhead movement.
   */
  const followedSelectionRef = useRef<string | null>(null);
  useEffect(() => {
    if (core.selectedId === followedSelectionRef.current) return;
    followedSelectionRef.current = core.selectedId;
    if (!core.selectedId) return;
    const item = buildTimeline(core.segments, clipMap(core.clips)).find((i) => i.seg.id === core.selectedId);
    if (!item) return;
    if (core.playhead < item.start || core.playhead >= item.start + item.duration) {
      seekTo(item.start + Math.min(0.2, item.duration / 3));
    }
  }, [core.selectedId, core.segments, core.clips, core.playhead, seekTo]);

  const prepareClip = useCallback(
    async (file: File, knownDuration?: number): Promise<QClip> => prepareMediaFile(file, knownDuration),
    [],
  );

  /**
   * Effects on cuts: decode the file once, then drop one copy on audio lane 2
   * at every cut boundary as a single undoable batch.
   */
  const addSfxOnCuts = useCallback(
    async (files: File[], times: number[]) => {
      const file = files[0];
      if (!file || times.length === 0) return;
      setError("");
      beginJob("Placing effects", `${times.length} cut${times.length === 1 ? "" : "s"}`);
      try {
        const clip = await prepareClip(file);
        const actions: EditorAction[] = [
          { type: "addMedia", clips: [clip], segments: [] },
          ...times.map((time) => ({
            type: "addAudioLayer" as const,
            layer: { ...makeAudioLayer(clip.id, Math.max(0, time), clip.duration, 2), fadeIn: 0, fadeOut: Math.min(0.4, clip.duration / 2) },
          })),
        ];
        dispatch({ type: "batch", actions });
        setNotice(`${clip.name} placed on ${times.length} cut${times.length === 1 ? "" : "s"} (A2)`);
        patchPanels({ timelineOpen: true });
        setMobileTab("timeline");
        endJob("Effects placed", `${times.length} hits on A2`);
      } catch (cause) {
        abortJob();
        setError(cause instanceof Error ? cause.message : "Could not place that effect.");
      }
    },
    [prepareClip, beginJob, endJob, abortJob, patchPanels],
  );

  const addFiles = useCallback(
    async (files: FileList | File[] | null, mode: "sequence" | "layers" | "library" = "sequence") => {
      const list = Array.from(files ?? []);
      if (list.length === 0) return;
      setError("");
      const usable = list.filter(supported);
      if (usable.length === 0) {
        setError("Those files are not video, photo or audio media.");
        return;
      }
      if (usable.length < list.length) {
        setError(`Skipped ${list.length - usable.length} unsupported file${list.length - usable.length === 1 ? "" : "s"}.`);
      }
      beginJob(mode === "layers" ? "Importing audio" : "Importing media", `${usable.length} file${usable.length === 1 ? "" : "s"}`);
      try {
        const incoming: QClip[] = [];
        for (let i = 0; i < usable.length; i++) {
          const file = usable[i];
          setJob((current) =>
            current ? { ...current, label: `Reading ${file.name}`, detail: `${i + 1} of ${usable.length}` } : current,
          );
          incoming.push(await prepareClip(file));
        }
        if (mode === "layers") {
          const actions: EditorAction[] = [
            { type: "addMedia", clips: incoming, segments: [] },
            ...incoming.map((clip) => ({
              type: "addAudioLayer" as const,
              layer: makeAudioLayer(clip.id, playheadRef.current, clip.duration, 1),
            })),
          ];
          dispatch({ type: "batch", actions });
          setNotice(`${incoming.length} audio file${incoming.length === 1 ? "" : "s"} added to A1`);
          patchPanels({ timelineOpen: true });
          setMobileTab("timeline");
        } else if (mode === "library") {
          // Search and library imports belong in the media library. The user
          // decides where they go by dragging them to a lane or preview.
          dispatch({ type: "addMedia", clips: incoming, segments: [] });
          setNotice(`${incoming.length} file${incoming.length === 1 ? "" : "s"} added to the library`);
        } else {
          dispatch({
            type: "addMedia",
            clips: incoming,
            segments: incoming.map((c) => ({
              id: uid("seg"),
              clipId: c.id,
              in: 0,
              out: c.duration,
            })),
          });
          setNotice(`${incoming.length} clip${incoming.length === 1 ? "" : "s"} added to the timeline`);
          patchPanels({ timelineOpen: true });
          setMobileTab("timeline");
        }
        endJob("Import complete", `${incoming.length} file${incoming.length === 1 ? "" : "s"} ready`);
      } catch (cause) {
        abortJob();
        setError(cause instanceof Error ? cause.message : "Could not import those files.");
      }
    },
    [prepareClip, beginJob, endJob, abortJob],
  );

  /** Files dropped on the preview become positioned overlays at the drop point. */
  const addFilesAtPoint = useCallback(
    async (files: File[], x: number, y: number) => {
      const usable = files.filter(supported);
      if (usable.length === 0) {
        setError("Those files are not video, photo or audio media.");
        return;
      }
      setError("");
      beginJob("Placing media on frame", `${usable.length} file${usable.length === 1 ? "" : "s"}`);
      try {
        const clips: QClip[] = [];
        const elements: EditorElement[] = [];
        const audios: EditorAction[] = [];
        for (let i = 0; i < usable.length; i++) {
          const file = usable[i];
          setJob((current) =>
            current ? { ...current, label: `Reading ${file.name}`, detail: `${i + 1} of ${usable.length}` } : current,
          );
          const clip = await prepareClip(file);
          clips.push(clip);
          if (clip.kind === "audio") {
            audios.push({
              type: "addAudioLayer",
              layer: makeAudioLayer(clip.id, playheadRef.current, clip.duration, 1),
            });
          } else {
            const offset = i * 0.04;
            elements.push(overlayElement(clip, playheadRef.current, {
              x: x + offset,
              y: y + offset,
            }));
          }
        }
        dispatch({
          type: "batch",
          actions: [
            { type: "addMedia", clips, segments: [] },
            ...audios,
            ...elements.map((element): EditorAction => ({ type: "addElement", element })),
          ],
        });
        patchPanels({ propsOpen: true });
        setNotice(
          elements.length > 0
            ? "Media placed on the frame — drag to move or resize it"
            : "Audio added at the playhead",
        );
        endJob("Media placed", `${elements.length} on frame${audios.length ? ` · ${audios.length} audio` : ""}`);
      } catch (cause) {
        abortJob();
        setError(cause instanceof Error ? cause.message : "Could not place those files.");
      }
    },
    [prepareClip, beginJob, endJob, abortJob],
  );

  /**
   * Files dropped straight onto a timeline lane. They are imported exactly like
   * a picker import, then placed on the lane that was dropped on — V1 gets a
   * sequence clip, V2/T1 a canvas overlay, A-lanes an audio layer.
   */
  const addFilesToLane = useCallback(
    async (
      files: File[],
      lane: { kind: TrackKind; id: string; label: string },
      at: number,
      beforeId: string | null,
    ) => {
      const usable = files.filter(supported);
      if (usable.length === 0) {
        // A .cue project is not media; open it like any other project drop.
        const project = files.find((file) => isCueProjectFile(file.name));
        if (project) {
          void openProjectFile(project);
          return;
        }
        setError("Those files are not video, photo or audio media.");
        return;
      }
      setError("");
      beginJob("Importing media", `${usable.length} file${usable.length === 1 ? "" : "s"}`);
      try {
        const clips: QClip[] = [];
        for (const file of usable) {
          setJob((current) =>
            current ? { ...current, label: `Reading ${file.name}`, detail: `${clips.length + 1} of ${usable.length}` } : current,
          );
          clips.push(await prepareClip(file));
        }
        const laneNumber = Number(lane.label.slice(1)) || 1;
        const actions: EditorAction[] = [{ type: "addMedia", clips, segments: [] }];
        // Reversed so each clip still lands in front of the same neighbour: the
        // first file ends up leftmost in the drop order.
        for (const clip of [...clips].reverse()) {
          if (lane.kind === "main" && clip.kind !== "audio") {
            actions.push({
              type: "insertSegment",
              clipId: clip.id,
              beforeId,
              duration: DEFAULT_CLIP_SECONDS,
            });
          } else if (clip.kind === "audio") {
            const targetLane = lane.kind === "audio" ? laneNumber : 1;
            actions.push({
              type: "addAudioLayer",
              layer: makeAudioLayer(clip.id, at, Math.min(clip.duration, 30), targetLane),
            });
          } else {
            actions.push({
              type: "addElement",
              element: overlayElement(clip, at, { x: 0.5, y: 0.5 }, lane.kind === "main" ? undefined : lane.id),
            });
          }
        }
        dispatch({ type: "batch", actions });
        patchPanels({ timelineOpen: true });
        setMobileTab("timeline");
        const shortened =
          lane.kind === "main" && clips.some((clip) => clip.kind !== "audio" && clip.duration > DEFAULT_CLIP_SECONDS);
        setNotice(
          shortened
            ? `Added to ${lane.label} as ${DEFAULT_CLIP_SECONDS}s clips — drag a clip's right edge to lengthen it`
            : `${clips.length} file${clips.length === 1 ? "" : "s"} added to ${lane.label}`,
        );
        endJob("Import complete", `${clips.length} file${clips.length === 1 ? "" : "s"} ready`);
      } catch (cause) {
        abortJob();
        setError(cause instanceof Error ? cause.message : "Could not import those files.");
      }
    },
    [prepareClip, beginJob, endJob, abortJob],
  );

  /** Web images dropped on the preview become placed media, just like local files. */
  const addImageUrlAtPoint = useCallback(
    async (rawUrl: string, x: number, y: number) => {
      const url = normalizeDroppedUrl(rawUrl);
      if (!url) {
        setError("That drop wasn't a usable image link.");
        return;
      }
      setError("");
      try {
        let response: Response | null = null;
        if (url.startsWith("data:")) {
          response = await fetch(url);
        } else {
          // Direct CORS fetch first; fall back to the local image proxy for
          // sites that don't send permissive CORS headers.
          try {
            response = await fetch(url, { mode: "cors" });
          } catch {
            response = null;
          }
          if (!response || !response.ok) {
            response = await fetch(`/api/media/image?url=${encodeURIComponent(url)}`);
          }
        }
        if (!response.ok) {
          throw new Error(
            response.status === 415
              ? "That link isn't an image."
              : "Couldn't load that image. Save it first, then drop the file.",
          );
        }
        const blob = await response.blob();
        if (!blob.type.startsWith("image/")) throw new Error("That link isn't an image.");
        const ext = blob.type.split("/")[1]?.replace(/[^a-z0-9]/gi, "").slice(0, 5) || "png";
        const file = new File([blob], `web-sticker-${Date.now()}.${ext}`, { type: blob.type });
        await addFilesAtPoint([file], x, y);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Couldn't add that image.");
      }
    },
    [addFilesAtPoint],
  );

  const importSpeech = useCallback(
    async (speech: SpeechImport) => {
      setError("");
      beginJob("Preparing speech", "Reading generated audio");
      try {
        const file = new File(
          [speech.blob],
          speechFileName(`${speech.providerLabel}-${speech.voiceLabel}`, speech.extension),
          { type: speech.mime || "audio/mpeg" },
        );
        const clip = await prepareClip(file, speech.duration);
        const actions: EditorAction[] = [{ type: "addMedia", clips: [clip], segments: [] }];
        let captionStart = 0;

        if (speech.placement === "audio") {
          captionStart = Math.max(0, playheadRef.current);
          actions.push({
            type: "addAudioLayer",
            layer: makeAudioLayer(clip.id, captionStart, clip.duration, 1),
          });
        } else if (speech.placement === "timeline") {
          captionStart = projectDuration(coreRef.current);
          actions.push({ type: "addSegment", clipId: clip.id });
        }

        if (speech.captions && speech.placement !== "library" && speech.text.trim()) {
          const lines = captionLines(speech.text, speech.alignment ?? null, clip.duration);
          for (const element of captionElements(lines, captionStart, captionStart + clip.duration)) {
            actions.push({ type: "addElement", element });
          }
        }

        dispatch({ type: "batch", actions });
        patchPanels({ timelineOpen: true });
        setMobileTab("timeline");
        endJob("Speech ready", clip.name);
      } catch (cause) {
        abortJob();
        setError(cause instanceof Error ? cause.message : "Could not add the generated speech.");
      }
    },
    [prepareClip, beginJob, endJob, abortJob],
  );

  /** BYOK model results are ordinary local media: one clip, one undo step. */
  const importCloudMedia = useCallback(
    async (result: CloudMediaResult) => {
      setError("");
      beginJob("Preparing AI media", result.label);
      try {
        const file = new File([result.blob], result.name, { type: result.mime || "image/png" });
        const clip = await prepareClip(file);
        dispatch({
          type: "batch",
          actions: [
            {
              type: "addMedia",
              clips: [clip],
              segments: [{ id: uid("seg"), clipId: clip.id, in: 0, out: clip.duration }],
            },
          ],
        });
        patchPanels({ timelineOpen: true });
        setMobileTab("timeline");
        endJob("AI media ready", clip.name);
      } catch (cause) {
        abortJob();
        setError(cause instanceof Error ? cause.message : "Could not add the generated image.");
      }
    },
    [prepareClip, beginJob, endJob, abortJob],
  );

  /** Shared plan+fetch+dispatch for both brief entry points (topic or script). */
  const runBriefPlan = useCallback(
    async (payload: Record<string, unknown>, workingLabel: string) => {
      setBriefError("");
      setBriefBusy("Planning the beats…");
      try {
        const res = await fetch("/api/brief", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...payload, aspect: coreRef.current.aspect }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Brief planning failed.");
        const plan = data.plan as BriefPlan | undefined;
        if (!plan?.beats?.length) throw new Error("The planner returned no beats.");

        const built = await buildBrief(plan, coreRef.current, (stage, done, total) =>
          setBriefBusy(`${stage} (${Math.min(done, total)}/${total})`),
        );
        if (built.action.type !== "batch" || built.action.actions.length === 0) {
          throw new Error("No free media was found for this topic.");
        }
        dispatch(built.action);
        setNotice(built.summary.join(" "));
        patchPanels({ timelineOpen: true });
        setMobileTab("timeline");
      } catch (cause) {
        setBriefError(cause instanceof Error ? cause.message : "Could not build that cut.");
      } finally {
        setBriefBusy(null);
      }
    },
    [patchPanels],
  );

  /**
   * Brief → cut: plan the beats (AI when a key exists, deterministic
   * otherwise), fetch freely licensed media beat by beat, then dispatch the
   * whole cut as ONE batch so a single undo removes it.
   */
  const buildBriefCut = useCallback(
    async (request: BriefRequest) => {
      await runBriefPlan({ topic: request.topic, runtime: request.runtime, music: request.music }, "Planning");
    },
    [runBriefPlan],
  );

  /** Script mode: the pasted narration IS the plan — deterministic, instant. */
  const buildBriefFromScript = useCallback(
    async (script: string, music: boolean) => {
      setBriefBusy("Reading the script…");
      await runBriefPlan({ script, music }, "Reading");
    },
    [runBriefPlan],
  );

  const addAiTitle = useCallback(
    (title: string) => {
      act({ type: "addElement", element: makeTextElement(title, coreRef.current.playhead, "title") });
      setNotice("Title added at the playhead");
    },
    [act],
  );

  // Files can be dropped anywhere in the window, as before.
  useEffect(() => {
    let depth = 0;
    let lastMove = 0;
    // Every path that ends a drag must clear the overlay. Preview/library drops
    // call stopPropagation (and invalid files never call an importer at all),
    // so a bubble-only reset used to leave the dark "Drop media anywhere"
    // overlay stuck over the editor.
    const clear = () => {
      depth = 0;
      lastMove = 0;
      setDraggingFiles(false);
    };
    const typesOf = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []);
    const hasFiles = (e: DragEvent) => typesOf(e).includes("Files");
    // Web image drags carry a URL rather than a File. Prevent the browser from
    // navigating when one is dropped outside the preview.
    const hasUrl = (e: DragEvent) => typesOf(e).includes("text/uri-list");
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e) && !hasUrl(e)) return;
      e.preventDefault();
      depth += 1;
      lastMove = Date.now();
      setDraggingFiles(true);
    };
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e) && !hasUrl(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      lastMove = Date.now();
    };
    const onLeave = (e: DragEvent) => {
      if (depth === 0) return;
      // Some browsers clear dataTransfer.types on dragleave, and leaving the
      // window has no relatedTarget. Only ignore events still inside the page.
      if (!hasFiles(e) && !hasUrl(e) && e.relatedTarget !== null) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) clear();
    };
    const onDropEnd = () => clear();
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e) && !hasUrl(e) && !(e.dataTransfer?.files?.length ?? 0)) return;
      // A targeted drop (library, canvas, timeline lane) already handled this
      // file list. Without this guard it would be imported a second time.
      if (e.defaultPrevented) return;
      e.preventDefault();
      const dropped = Array.from(e.dataTransfer?.files ?? []);
      const project = dropped.find((item) => isCueProjectFile(item.name));
      if (project) {
        void openProjectFile(project);
        return;
      }
      // A drop with no specific target fills the library, never the timeline.
      if (dropped.length) void addFiles(dropped, "library");
    };
    // Capture phase runs before a drop target can stop propagation.
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("dragend", onDropEnd, true);
    window.addEventListener("drop", onDropEnd, true);
    window.addEventListener("drop", onDrop);
    window.addEventListener("blur", onDropEnd);
    // Cancelling an OS-file drag with Escape may not fire drop or dragend in
    // this document. dragover repeats while a drag is live, so a short idle
    // timeout is a safe last resort against a stuck overlay.
    const watchdog = window.setInterval(() => {
      if (depth > 0 && Date.now() - lastMove > 2000) clear();
    }, 500);
    return () => {
      window.clearInterval(watchdog);
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("dragend", onDropEnd, true);
      window.removeEventListener("drop", onDropEnd, true);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("blur", onDropEnd);
    };
  }, [addFiles]);

  // Remappable desktop shortcuts. Every binding flows through the same editor
  // actions as the mouse and panel controls.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Modal keyboard handling runs before the shortcut guard so it works while
      // focus is inside a checkbox, field or remap control.
      if (settingsOpen) {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          if (remapAction) setRemapAction(null);
          else setSettingsOpen(false);
          return;
        }
        if (e.key === "Tab") {
          const focusable = Array.from(
            settingsDialogRef.current?.querySelectorAll<HTMLElement>(
              'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
            ) ?? [],
          ).filter((el) => el.offsetParent !== null);
          if (focusable.length) {
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (e.shiftKey && (document.activeElement === first || document.activeElement === settingsDialogRef.current)) {
              e.preventDefault();
              last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first.focus();
            }
          }
          return;
        }
      }
      const target = e.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable) return;
      const map = prefs.shortcuts;
      const hit = (action: ShortcutAction) => matchesShortcut(e, map[action] ?? "");

      if (remapAction) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Escape") {
          setRemapAction(null);
          return;
        }
        const combo = comboFromEvent(e);
        if (!combo) return;
        const next = { ...map, [remapAction]: combo };
        const clash = conflicts(next).find(([a, b]) => a === remapAction || b === remapAction);
        if (clash) {
          setNotice("That shortcut is already assigned — choose another.");
          return;
        }
        patchPrefs({ shortcuts: next });
        setRemapAction(null);
        setNotice(`${SHORTCUT_LABELS[remapAction]} is now ${formatCombo(combo, isMac)}`);
        return;
      }

      const c = coreRef.current;
      const fps = prefs.playback.frameRate;

      if (hit("playPause")) {
        e.preventDefault();
        togglePlay();
      } else if (hit("reverse")) {
        e.preventDefault();
        setPreviewSpeed(-1);
      } else if (hit("pause")) {
        e.preventDefault();
        setPreviewSpeed(1);
        if (c.playing) {
          act({ type: "batch", actions: [{ type: "seek", time: playheadRef.current }, { type: "playing", value: false }] });
        }
      } else if (hit("forward")) {
        e.preventDefault();
        setPreviewSpeed(2);
      } else if (hit("previousFrame")) {
        e.preventDefault();
        seekTo(playheadRef.current - 1 / fps);
      } else if (hit("nextFrame")) {
        e.preventDefault();
        seekTo(playheadRef.current + 1 / fps);
      } else if (hit("goStart")) {
        e.preventDefault();
        seekTo(0);
      } else if (hit("goEnd")) {
        e.preventDefault();
        seekTo(total);
      } else if (hit("split")) {
        e.preventDefault();
        act({ type: "split", at: playheadRef.current });
      } else if (hit("bladeTool")) {
        e.preventDefault();
        patchPrefs({ tool: "blade" });
        setNotice("Blade tool — click a clip to cut it");
      } else if (hit("selectTool")) {
        e.preventDefault();
        patchPrefs({ tool: "select" });
      } else if (hit("handTool")) {
        e.preventDefault();
        patchPrefs({ tool: "hand" });
        setNotice("Hand tool — the preview will not move objects until you switch back (V)");
      } else if (hit("zoomTool")) {
        e.preventDefault();
        patchPrefs({ tool: "zoom" });
        setNotice("Zoom tool — click the ruler to zoom in");
      } else if (hit("markerTool")) {
        e.preventDefault();
        patchPrefs({ tool: "marker" });
        setNotice("Marker tool — click the ruler to add a marker");
      } else if (hit("showShortcuts")) {
        e.preventDefault();
        setSettingsOpen(true);
      } else if (hit("cancel")) {
        selectElementRef.current(null);
      } else if (hit("undo")) {
        e.preventDefault();
        act({ type: "undo" });
      } else if (hit("redo")) {
        e.preventDefault();
        act({ type: "redo" });
      } else if (hit("duplicate")) {
        e.preventDefault();
        if (c.selectedElementId) act({ type: "duplicateElement", id: c.selectedElementId });
        else if (c.selectedId) act({ type: "duplicate", id: c.selectedId });
      } else if (hit("copy") || hit("cut")) {
        e.preventDefault();
        if (c.selectedElementId) {
          const el = c.elements.find((item) => item.id === c.selectedElementId);
          if (el) clipboardRef.current = { kind: "element", data: { ...el } };
        } else if (c.selectedId) {
          const segment = c.segments.find((s) => s.id === c.selectedId);
          if (segment) clipboardRef.current = { kind: "segment", data: { ...segment } };
        } else if (c.selectedAudioId) {
          const layer = c.audioLayers.find((a) => a.id === c.selectedAudioId);
          if (layer) clipboardRef.current = { kind: "audio", data: { ...layer } };
        }
        if (hit("cut") && clipboardRef.current) deleteSelection();
      } else if (hit("paste")) {
        e.preventDefault();
        const copied = clipboardRef.current;
        if (!copied) return;
        if (copied.kind === "element") {
          const el = copied.data as EditorElement;
          act({ type: "addElement", element: { ...el, id: `${el.id}_copy_${Date.now().toString(36)}`, start: playheadRef.current } });
        } else if (copied.kind === "audio") {
          const layer = copied.data as AudioLayer;
          act({ type: "addAudioLayer", layer: { ...layer, id: `${layer.id}_copy_${Date.now().toString(36)}`, start: playheadRef.current } });
        } else {
          const segment = copied.data as import("@/lib/quick").QSegment;
          act({ type: "addSegment", clipId: segment.clipId });
        }
        setNotice("Pasted at the playhead");
      } else if (hit("selectAll")) {
        e.preventDefault();
        if (total > 0) act({ type: "selectInRange", from: 0, to: total });
      } else if (hit("save")) {
        e.preventDefault();
        void saveProject(c).then(setSavedAt);
        void saveProjectFile();
      } else if (hit("delete")) {
        e.preventDefault();
        deleteSelection();
      } else if (hit("zoomIn")) {
        e.preventDefault();
        timelineRef.current?.zoomIn();
      } else if (hit("zoomOut")) {
        e.preventDefault();
        timelineRef.current?.zoomOut();
      } else if (hit("zoomFit")) {
        e.preventDefault();
        timelineRef.current?.zoomFit();
      } else if (hit("fullscreen")) {
        e.preventDefault();
        if (document.fullscreenElement) void document.exitFullscreen();
        else void viewerRef.current?.requestFullscreen?.();
      } else if (hit("toggleTimeline")) {
        e.preventDefault();
        toggleTimeline();
      } else if (hit("jumpNextClip") || hit("jumpPrevClip")) {
        e.preventDefault();
        seekTo(jumpTime(c, items, playheadRef.current, hit("jumpNextClip") ? 1 : -1, "clip"));
      } else if (hit("jumpNextEdit") || hit("jumpPrevEdit")) {
        e.preventDefault();
        seekTo(jumpTime(c, items, playheadRef.current, hit("jumpNextEdit") ? 1 : -1, "edit"));
      } else if (hit("jumpNextMarker") || hit("jumpPrevMarker")) {
        e.preventDefault();
        seekTo(jumpTime(c, items, playheadRef.current, hit("jumpNextMarker") ? 1 : -1, "marker"));
      } else if (hit("markIn")) {
        e.preventDefault();
        act({ type: "setRange", in: playheadRef.current });
        setNotice("Play-in set");
      } else if (hit("markOut")) {
        e.preventDefault();
        act({ type: "setRange", out: playheadRef.current });
        setNotice("Play-out set");
      } else if (hit("bringForward") || hit("sendBackward")) {
        const elementId = c.selectedElementId;
        if (!elementId) return;
        e.preventDefault();
        act({ type: "elementLayer", id: elementId, dir: hit("bringForward") ? 1 : -1 });
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const step = e.shiftKey ? 0.1 : 1;
        const dir = e.key === "ArrowLeft" ? -1 : 1;
        const elementId = c.selectedElementId;
        if (elementId && !(e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          const el = c.elements.find((item) => item.id === elementId);
          if (el && !isElementLocked(el, c.tracks)) {
            act({
              type: "updateElement",
              id: elementId,
              patch: { x: Math.min(1 + CANVAS_OVERSCROLL, Math.max(-CANVAS_OVERSCROLL, el.x + dir * (e.shiftKey ? 0.005 : 0.02))) },
            });
          }
        } else {
          seekTo(playheadRef.current + dir * step);
        }
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        const elementId = c.selectedElementId;
        if (!elementId || e.metaKey || e.ctrlKey) return;
        e.preventDefault();
        const el = c.elements.find((item) => item.id === elementId);
        if (el && !isElementLocked(el, c.tracks)) {
          const dir = e.key === "ArrowUp" ? -1 : 1;
          act({
            type: "updateElement",
            id: elementId,
            patch: { y: Math.min(1 + CANVAS_OVERSCROLL, Math.max(-CANVAS_OVERSCROLL, el.y + dir * (e.shiftKey ? 0.005 : 0.02))) },
          });
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [act, deleteSelection, isMac, items, patchPrefs, prefs.playback.frameRate, prefs.shortcuts, remapAction, seekTo, setNotice, settingsOpen, togglePlay, toggleTimeline, total]);

  const removeClip = (id: string) => {
    const clip = core.clips.find((c) => c.id === id);
    if (clip) {
      URL.revokeObjectURL(clip.url);
      void deleteMediaFile(id);
    }
    mediaRef.current.delete(id);
    overlayMediaRef.current.forEach((el, key) => {
      const element = core.elements.find((e) => e.id === key);
      if (element?.clipId === id) overlayMediaRef.current.delete(key);
      if (el instanceof HTMLMediaElement) el.pause();
    });
    layerMediaRef.current.forEach((el, key) => {
      const layer = core.audioLayers.find((a) => a.id === key);
      if (layer?.clipId === id) layerMediaRef.current.delete(key);
      el.pause();
    });
    if (previewClipId === id) setPreviewClipId(null);
    act({ type: "removeClip", clipId: id });
  };

  const sendChat = useCallback(
    async (text: string) => {
      setMessages((prev) => [...prev, { id: uid("msg"), role: "user", content: text }]);
      setChatBusy(true);
      setError("");
      try {
        // A style request is decoded into an exact editing recipe, not treated
        // as a list of small commands. Local catalog first, model for the rest.
        const finishStyle = (decoded: DecodedStyle): boolean => {
          const result = applyStyle(decoded.recipe, coreRef.current, decoded.topic);
          if (!result) {
            setMessages((prev) => [
              ...prev,
              {
                id: uid("msg"),
                role: "assistant",
                content: "Add a video or image clip first — then I can rebuild it in that style.",
                error: true,
              },
            ]);
            return true;
          }
          dispatch({ type: "replaceCore", core: result.core });
          // The Style mode mirrors whatever recipe the chat just applied, so it
          // can re-apply it later without asking again.
          referenceStudioRef.current?.setDecodedStyle(decoded);
          setNotice(`Rebuilt the edit in ${decoded.recipe.name} style`);
          if (isMobile) setMobileTab("timeline");
          setMessages((prev) => [
            ...prev,
            {
              id: uid("msg"),
              role: "assistant",
              content: `Decoded ${decoded.recipe.name}: ${decoded.readout.slice(1).join(" · ")}. Rebuilt ${result.core.segments.length} shots on your clips.`,
              actions: result.steps.slice(0, 6),
            },
          ]);
          return true;
        };

        const localStyle = decodeStyle(text);
        if (localStyle && finishStyle(localStyle)) return;

        if (!localStyle && assistantMode === "ai" && looksLikeStyleRequest(text)) {
          try {
            const styleRes = await fetch("/api/style/decode", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ prompt: text }),
            });
            const styleData = await styleRes.json();
            const recipe = sanitizeRecipe(styleData.recipe);
            if (styleRes.ok && recipe && finishStyle(decodedFromRecipe(recipe, [], null))) return;
          } catch {
            /* Fall through to the normal assistant for this request. */
          }
        }

        // Link-in-chat: "copy this yt short" becomes a real decode+rebuild. An
        // import request ("import this tiktok", "add this clip") is not a copy
        // of an editing style — it goes to the assistant's importClip command.
        const linkMatch = text.match(/https?:\/\/[^\s)]+/i);
        if (
          linkMatch &&
          /\b(copy|recreate|remake|like this|same as|do this|watch|apply|replicate)\b/i.test(text) &&
          !/\b(import|add|download|grab|pull)\b/i.test(text)
        ) {
          try {
            const studio = referenceStudioRef.current;
            if (!studio) throw new Error("Reference tools aren't ready yet. Try again.");
            const result = await studio.copyFromLink(linkMatch[0]);
            setMessages((prev) => [
              ...prev,
              { id: uid("msg"), role: "assistant", content: result, actions: ["Decoded the reference video", "Rebuilt the style onto your clips"] },
            ]);
            if (isMobile) setMobileTab("timeline");
            return;
          } catch (err) {
            setMessages((prev) => [
              ...prev,
              {
                id: uid("msg"),
                role: "assistant",
                content: err instanceof Error ? err.message : "I could not copy that reference.",
                error: true,
              },
            ]);
            return;
          }
        }

        const snapshot = buildSnapshot(coreRef.current);
        const res = await fetch("/api/assistant", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt: text,
            timeline: snapshot,
            messages: messagesRef.current.map((m) => ({ role: m.role, content: m.content })),
          }),
        });
        const data = (await res.json()) as AssistantResponse & { error?: string };
        if (!res.ok) throw new Error(data.error || "Assistant request failed");
        const reply: AssistantReply = data.reply;
        const commands = reply.commands ?? [];
        const usesAssets = commands.some((command) => command?.type === "useAsset");
        if (usesAssets) beginJob("Preparing media", "Finding and importing stock assets");

        // Stock clips are downloaded into the browser before the edit is
        // dispatched, so the whole plan — import, placement and FX — is one
        // undoable batch against the live editor state.
        const prepared = await resolveAssistantCommands(
          commands,
          coreRef.current,
          data.assets ?? [],
          (label) => setJob((current) => (current ? { ...current, label, detail: "Free media" } : current)),
          { geminiKey: clipVisionKey },
        );
        const { resolved, newClips, attributions, failures } = prepared;
        if (usesAssets) {
          if (failures.length === 0) endJob("Media ready", `${newClips.length} asset${newClips.length === 1 ? "" : "s"} imported`);
          else abortJob();
        }
        if (resolved.length > 0) {
          dispatch({
            type: "batch",
            actions: [
              ...(newClips.length ? [{ type: "addMedia" as const, clips: newClips, segments: [] }] : []),
              ...resolved.map((r) => r.action),
            ],
          });
          setNotice(`${resolved.length} edit${resolved.length === 1 ? "" : "s"} applied`);
          if (isMobile) setMobileTab("timeline");
        }
        setAssistantMode(data.mode);
        setAssistantProvider(data.provider ?? null);
        if (resolved.some((r) => r.effect === "export")) exportRef.current();
        const content = failures.length
          ? `${reply.message || "Done."} ${failures.join(" ")}`
          : reply.message || "Done.";
        setMessages((prev) => [
          ...prev,
          {
            id: uid("msg"),
            role: "assistant",
            content,
            actions: resolved.map((r) => r.label),
            plan: reply.plan?.length ? reply.plan : undefined,
            assets: attributions.length ? attributions : undefined,
          },
        ]);
      } catch (e) {
        setMessages((prev) => [
          ...prev,
          {
            id: uid("msg"),
            role: "assistant",
            content: e instanceof Error ? e.message : "Something went wrong.",
            error: true,
          },
        ]);
      } finally {
        setChatBusy(false);
      }
    },
    [assistantMode, isMobile, beginJob, endJob, abortJob],
  );

  async function exportFile() {
    if (items.length === 0 || total <= 0) {
      setError("Add at least one clip before exporting.");
      return;
    }
    if (typeof MediaRecorder === "undefined" || !HTMLCanvasElement.prototype.captureStream) {
      setError("This browser can't render video here. Try a recent Chrome or Edge.");
      return;
    }
    act({ type: "playing", value: false });
    pauseAll();
    setExporting(true);
    setProgress(0);
    setError("");
    const noticeTimer = window.setTimeout(() => setNotice("Rendering in real time — keep this tab open."), 200);

    const { w, h } = frame;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setExporting(false);
      setError("Could not start the renderer.");
      return;
    }

    let audioCtx: AudioContext | null = null;
    let recorder: MediaRecorder | null = null;
    const rv = document.createElement("video");
    rv.preload = "auto";
    rv.playsInline = true;
    const ra = document.createElement("audio");
    ra.preload = "auto";
    const overlayVideos = new Map<string, HTMLVideoElement>();
    const layerNodes = new Map<string, HTMLAudioElement>();

    try {
      audioCtx = new AudioContext();
      await audioCtx.resume();
      const dest = audioCtx.createMediaStreamDestination();
      audioCtx.createMediaElementSource(rv).connect(dest);
      audioCtx.createMediaElementSource(ra).connect(dest);

      const canvasStream = canvas.captureStream(30);
      const mixed = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...dest.stream.getAudioTracks(),
      ]);
      const mime = pickMimeType();
      recorder = new MediaRecorder(mixed, mime ? { mimeType: mime } : undefined);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      const done = new Promise<void>((resolve, reject) => {
        if (recorder) {
          recorder.onstop = () => resolve();
          recorder.onerror = () => reject(new Error("Video recording failed."));
        }
      });

      const getMediaForExport = (clipId: string): MediaEl | undefined => {
        if (rv.getAttribute("src") === coreRef.current.clips.find((c) => c.id === clipId)?.url) return rv;
        if (ra.getAttribute("src") === coreRef.current.clips.find((c) => c.id === clipId)?.url) return ra;
        for (const v of overlayVideos.values()) {
          if (v.getAttribute("src") === coreRef.current.clips.find((c) => c.id === clipId)?.url) return v;
        }
        return undefined;
      };
      const getOverlayForExport = (clipId: string): MediaEl | undefined => {
        const element = coreRef.current.elements.find((e) => e.clipId === clipId);
        if (!element) return undefined;
        const clip = coreRef.current.clips.find((c) => c.id === clipId);
        if (clip?.kind === "image") {
          const cached = exportImages.get(clipId);
          if (cached) return cached;
          const img = new Image();
          img.src = clip.url;
          exportImages.set(clipId, img);
          return img;
        }
        return overlayVideos.get(element.id);
      };
      const exportImages = new Map<string, HTMLImageElement>();

      ctx.fillStyle = "#111214";
      ctx.fillRect(0, 0, w, h);
      recorder.start(250);

      let doneDuration = 0;
      const activeLayers = new Set<string>();
      // Overlays and audio can outlive the main sequence, so layer rendering is
      // shared by every clip frame and by the tail after the last clip.
      const drawLayers = (globalTime: number) => {
        // Leave the last 30% of the progress bar for the MP4 conversion.
        setProgress(Math.round(Math.min(1, globalTime / total) * 70));
        for (const element of coreRef.current.elements) {
          // Hidden lanes are left out of the exported file, matching the preview.
          if (isElementHidden(element, coreRef.current.tracks)) continue;
          if (element.kind === "video" && element.clipId) {
            let node = overlayVideos.get(element.id);
            if (!node) {
              node = document.createElement("video");
              node.src = coreRef.current.clips.find((c) => c.id === element.clipId)?.url ?? "";
              node.muted = true;
              node.playsInline = true;
              overlayVideos.set(element.id, node);
            }
          }
          if (element.kind === "image" && element.clipId) {
            const clipForImage = coreRef.current.clips.find((c) => c.id === element.clipId);
            if (clipForImage && !exportImages.has(clipForImage.id)) {
              const img = new Image();
              img.src = clipForImage.url;
              exportImages.set(clipForImage.id, img);
            }
          }
          drawElement(ctx, element, globalTime, getOverlayForExport, w, h);
        }
        for (const layer of coreRef.current.audioLayers) {
          // Hidden lanes are left out of the exported file, matching the preview.
          if (isAudioLayerHidden(layer, coreRef.current.tracks)) continue;
          const inWindow = globalTime >= layer.start && globalTime < layer.start + layer.duration;
          let node = layerNodes.get(layer.id);
          if (inWindow && !node) {
            const audioClip = coreRef.current.clips.find((c) => c.id === layer.clipId);
            if (!audioClip) continue;
            node = document.createElement("audio");
            node.src = audioClip.url;
            node.currentTime = layer.sourceIn;
            audioCtx!.createMediaElementSource(node).connect(dest);
            layerNodes.set(layer.id, node);
            void node.play().catch(() => undefined);
          }
          if (node) {
            node.volume = audioLayerGain(layer, globalTime) * audioTrackGain(layer, coreRef.current.tracks);
            if (!inWindow && !node.paused) node.pause();
            if (inWindow && node.paused && node.readyState >= 2) void node.play().catch(() => undefined);
          }
          if (inWindow) activeLayers.add(layer.id);
        }
      };

      // A hidden main lane exports only its overlays, never the base sequence.
      const mainHidden = Boolean(
        coreRef.current.tracks.find((tr) => tr.kind === "main")?.hidden,
      );

      for (const item of items) {
        const { clip, seg, duration } = item;
        const speed = seg.fx?.speed ?? 1;
        if (clip.kind === "video") {
          if (rv.getAttribute("src") !== clip.url) rv.src = clip.url;
          rv.playbackRate = speed;
          rv.volume = seg.fx?.volume ?? 1;
          if (rv.readyState < 1) {
            await new Promise<void>((resolve) => {
              rv.onloadedmetadata = () => resolve();
              rv.onerror = () => resolve();
            });
          }
          await waitForSeek(rv, seg.in);
          void rv.play().catch(() => undefined);
          const started = performance.now();
          await new Promise<void>((resolve) => {
            const loop = () => {
              const elapsed = (performance.now() - started) / 1000;
              const globalTime = doneDuration + elapsed;
              if (rv.readyState >= 2 && rv.videoWidth && !mainHidden) {
                const drawCtx = ctx;
                drawCtx.save();
                const fx = seg.fx ?? {};
                drawCtx.filter = filterCss(fx.filter);
                const fakeItem = { index: item.index, seg, clip, start: doneDuration, end: doneDuration + duration, duration };
                const drawn = drawBaseClip(drawCtx, fakeItem, globalTime, (id) => (id === clip.id ? rv : undefined), w, h);
                drawCtx.restore();
                if (!drawn) drawCover(drawCtx, rv, rv.videoWidth, rv.videoHeight, w, h);
              } else if (!mainHidden) {
                drawAudioCard(ctx, w, h, clip.name, elapsed);
              }
              drawLayers(globalTime);
              if (rv.currentTime >= seg.out - 0.03 || elapsed >= duration + 2) resolve();
              else requestAnimationFrame(loop);
            };
            loop();
          });
          rv.pause();
        } else if (clip.kind === "audio") {
          if (ra.getAttribute("src") !== clip.url) ra.src = clip.url;
          ra.playbackRate = speed;
          ra.volume = seg.fx?.volume ?? 1;
          if (ra.readyState < 1) {
            await new Promise<void>((resolve) => {
              ra.onloadedmetadata = () => resolve();
              ra.onerror = () => resolve();
            });
          }
          await waitForSeek(ra, seg.in);
          void ra.play().catch(() => undefined);
          const started = performance.now();
          await new Promise<void>((resolve) => {
            const loop = () => {
              const elapsed = (performance.now() - started) / 1000;
              if (!mainHidden) drawAudioCard(ctx, w, h, clip.name, elapsed);
              drawLayers(doneDuration + elapsed);
              if (elapsed >= duration || ra.currentTime >= seg.out - 0.03) resolve();
              else requestAnimationFrame(loop);
            };
            loop();
          });
          ra.pause();
        } else {
          const img = new Image();
          img.src = clip.url;
          await img.decode().catch(() => undefined);
          const started = performance.now();
          await new Promise<void>((resolve) => {
            const loop = () => {
              const elapsed = (performance.now() - started) / 1000;
              ctx.fillStyle = "#111214";
              ctx.fillRect(0, 0, w, h);
              const fakeItem = { index: item.index, seg, clip, start: doneDuration, end: doneDuration + duration, duration };
              const drawn = mainHidden ? false : drawBaseClip(ctx, fakeItem, doneDuration + elapsed, () => img, w, h);
              if (!drawn && !mainHidden) drawCover(ctx, img, img.naturalWidth, img.naturalHeight, w, h);
              drawLayers(doneDuration + elapsed);
              if (elapsed >= duration) resolve();
              else requestAnimationFrame(loop);
            };
            loop();
          });
        }
        doneDuration += duration;
      }

      // A layer can start past the last clip or outlive it. Keep recording a
      // plain frame for that tail so the overlay/audio is not cut off.
      if (doneDuration < total - 0.01) {
        const tail = total - doneDuration;
        const started = performance.now();
        await new Promise<void>((resolve) => {
          const loop = () => {
            const elapsed = Math.min(tail, (performance.now() - started) / 1000);
            const globalTime = doneDuration + elapsed;
            ctx.fillStyle = "#111214";
            ctx.fillRect(0, 0, w, h);
            drawLayers(globalTime);
            if (elapsed >= tail) resolve();
            else requestAnimationFrame(loop);
          };
          loop();
        });
      }

      if (recorder.state === "inactive") {
        throw new Error("Video recording stopped early. Try exporting again.");
      }
      recorder.requestData();
      recorder.stop();
      await done;
      const intermediate = new Blob(chunks, { type: recorder.mimeType || mime || "video/webm" });
      if (intermediate.size === 0) {
        throw new Error("The browser recorder produced an empty video. Try exporting again.");
      }

      setProgress(72);
      setNotice("Converting to MP4 — keep this tab open.");
      const mp4 = await convertToMp4(intermediate, (percent) => {
        setProgress(Math.min(100, 72 + Math.round(percent * 0.28)));
      });
      const videoBase = (coreRef.current.projectName || "cue-export")
        .trim()
        .replace(/[^a-zA-Z0-9._-]+/g, "-")
        .replace(/^[-.]+|[-.]+$/g, "")
        .slice(0, 80) || "cue-export";
      downloadBlob(mp4, `${videoBase}.mp4`);
      setNotice("MP4 export ready — check your downloads.");
      void activeLayers.size;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Export failed. Please try again.");
    } finally {
      window.clearTimeout(noticeTimer);
      rv.pause();
      ra.pause();
      overlayVideos.forEach((v) => v.pause());
      layerNodes.forEach((n) => n.pause());
      rv.removeAttribute("src");
      ra.removeAttribute("src");
      layerNodes.forEach((n) => n.removeAttribute("src"));
      rv.load();
      ra.load();
      if (recorder && recorder.state !== "inactive") recorder.stop();
      if (audioCtx) await audioCtx.close().catch(() => undefined);
      setExporting(false);
      setProgress(0);
    }
  }

  // Keeps the chat callback pointing at the newest export closure.
  exportRef.current = () => {
    void exportFile();
  };

  const openPicker = (accept: "all" | "audio") => {
    if (accept === "audio") audioRef.current?.click();
    else fileRef.current?.click();
  };

  const addElementAction = (element: EditorElement) => {
    act({ type: "addElement", element });
    patchPanels({ propsOpen: true });
  };

  // Live canvas drags update the drawing directly, then commit one editor action.
  const previewElement = useCallback(
    (id: string, patch: Partial<EditorElement>) => {
      const previous = previewRef.current?.id === id ? previewRef.current.patch : {};
      previewRef.current = { id, patch: { ...previous, ...patch } };
      drawAt(playheadRef.current);
    },
    [drawAt],
  );
  const cancelPreview = useCallback(() => {
    previewRef.current = null;
    drawAt(playheadRef.current);
  }, [drawAt]);
  /** Live patch of the selected main clip, painted without history. */
  const previewSegment = useCallback(
    (id: string, patch: Partial<ClipTransform>) => {
      const previous = previewSegmentRef.current?.id === id ? previewSegmentRef.current.patch : {};
      previewSegmentRef.current = { id, patch: { ...previous, ...patch } };
      drawAt(playheadRef.current);
    },
    [drawAt],
  );
  /** One transform gesture on the main clip = one undo step. */
  const commitSegment = useCallback(
    (id: string, patch: Partial<ClipTransform>) => {
      previewSegmentRef.current = null;
      if (!coreRef.current.segments.some((s) => s.id === id)) return;
      // The manual transform wins: drop keyframes on the dragged properties
      // so an old animation can't yank the clip back.
      const dragged = Object.keys(patch) as KeyframeProperty[];
      const doomed = coreRef.current.keyframes
        .filter((k) => k.targetId === id && dragged.includes(k.property))
        .map((k) => k.id);
      act({
        type: "batch",
        actions: [
          { type: "segmentFX", id, patch },
          ...(doomed.length ? [{ type: "removeKeyframes" as const, ids: doomed }] : []),
        ],
      });
    },
    [act],
  );
  const commitElement = useCallback(
    (id: string, patch: Partial<EditorElement>) => {
      previewRef.current = null;
      act({ type: "updateElement", id, patch });
    },
    [act],
  );

  const selectElement = useCallback(
    (id: string | null) => {
      act({ type: "selectElement", id });
      if (!id) return;
      const el = coreRef.current.elements.find((e) => e.id === id);
      // Bring the playhead inside the element so the selection is visible on canvas.
      if (el && (playheadRef.current < el.start || playheadRef.current >= el.start + el.duration)) {
        seekTo(el.start + Math.min(0.15, el.duration / 3));
      }
      patchPanels({ propsOpen: true });
    },
    [act, seekTo],
  );
  selectElementRef.current = selectElement;

  const placeText = useCallback(
    (x: number, y: number) => {
      const el = makeTextElement("Your text here", Math.max(0, playheadRef.current), "title");
      act({
        type: "addElement",
        element: {
          ...el,
          x: Math.min(1, Math.max(0, x)),
          y: Math.min(1, Math.max(0, y)),
        },
      });
      patchPanels({ propsOpen: true });
      setNotice("Text placed — drag to move, double-click to edit");
    },
    [act],
  );

  const addCanvasKeyframe = useCallback(
    (id: string) => {
      const element = coreRef.current.elements.find((e) => e.id === id);
      if (!element) return;
      act({
        type: "addKeyframe",
        keyframe: {
          id: uid("kf"),
          targetId: id,
          property: "opacity",
          time: Math.max(0, playheadRef.current),
          value: element.opacity,
          interpolation: "linear",
        },
      });
      setNotice(`Opacity keyframe added at ${fmtTime(playheadRef.current)}`);
    },
    [act],
  );
  const toggleViewerScale = useCallback(() => setViewerScale((scale) => (scale === 1 ? 1.35 : 1)), []);
  const applyWorkspace = (preset: WorkspacePreset) => {
    patchPanels({ ...workspacePreset(preset), preset });
    setNotice(`${preset[0].toUpperCase()}${preset.slice(1)} workspace applied`);
  };
  const resetAllPrefs = () => {
    setPrefs(resetPrefs());
    setRemapAction(null);
    setNotice("Editor preferences reset");
  };

  const addOverlay = (
    clipId: string,
    at = playheadRef.current,
    posOrTrack?: { x: number; y: number } | string,
  ) => {
    const clip = byId.get(clipId);
    if (!clip || clip.kind === "audio") return;
    const pos = typeof posOrTrack === "object" ? posOrTrack : { x: 0.5, y: 0.5 };
    const trackId = typeof posOrTrack === "string" ? posOrTrack : undefined;
    const element = overlayElement(clip, at, pos, trackId);
    act({ type: "addElement", element });
    patchPanels({ propsOpen: true });
    setNotice(pos ? "Overlay placed — drag or resize it on the canvas" : "Overlay added — set its timing in the timeline");
  };
  const addAudio = (layer: AudioLayer) => act({ type: "addAudioLayer", layer });

  const detectBeatsForClip = useCallback(
    (clipId: string) => {
      const clip = byId.get(clipId);
      const beats = detectBeats(clip?.peaks ?? [], clip?.duration ?? 0);
      if (!beats.length) {
        setNotice("No clear beat found in that clip.");
        return;
      }
      const actions: EditorAction[] = beats.map((time, index) => ({
        type: "addMarker",
        marker: {
          id: uid("beat"),
          time,
          label: `Beat ${index + 1}`,
          color: "#d8ff4a",
        },
      }));
      act({ type: "batch", actions });
      setNotice(`Added ${beats.length} beat markers from “${clip?.name ?? "audio"}”.`);
    },
    [act, byId],
  );

  const extractAudio = useCallback(
    (segmentId: string) => {
      const seg = core.segments.find((s) => s.id === segmentId);
      if (!seg) return;
      const clip = byId.get(seg.clipId);
      if (!clip) return;
      const start = items.find((item) => item.seg.id === segmentId)?.start ?? 0;
      const duration = Math.max(0.2, (seg.out - seg.in) / (seg.fx?.speed ?? 1));
      const layer: AudioLayer = {
        ...makeAudioLayer(clip.id, start, duration),
        sourceIn: seg.in,
      };
      act({ type: "addAudioLayer", layer });
      setNotice(`Extracted audio from “${clip.name}” onto an audio lane.`);
    },
    [act, byId, core.segments, items],
  );

  /** Music tool fallback: put a clip's sound on A1, trimmed segment first. */
  const extractAudioFromClip = useCallback(
    (clipId: string) => {
      const clip = byId.get(clipId);
      if (!clip) return;
      const segment =
        core.segments.find((item) => item.clipId === clipId && item.id === core.selectedId) ??
        core.segments.find((item) => item.clipId === clipId);
      if (segment) {
        extractAudio(segment.id);
        return;
      }
      const layer: AudioLayer = makeAudioLayer(
        clipId,
        playheadRef.current,
        Math.max(0.2, clip.duration),
        1,
      );
      act({ type: "addAudioLayer", layer });
      setNotice(`Extracted audio from “${clip.name}” onto A1.`);
    },
    [act, byId, core.segments, core.selectedId, extractAudio, playheadRef],
  );

  const insertSegment = (clipId: string, beforeId: string | null, duration?: number) =>
    act({ type: "insertSegment", clipId, beforeId, duration });

  const applyFilter = (preset: Parameters<typeof filterCss>[0]) => {
    if (core.selectedId) act({ type: "segmentFX", id: core.selectedId, patch: { filter: preset } });
    else if (core.selectedElementId) act({ type: "updateElement", id: core.selectedElementId, patch: { filter: preset } });
  };
  const applyFade = (which: "in" | "out" | "reset", seconds: number) => {
    if (core.selectedId) {
      act({
        type: "segmentFX",
        id: core.selectedId,
        patch: which === "reset" ? { fadeIn: 0, fadeOut: 0 } : which === "in" ? { fadeIn: seconds } : { fadeOut: seconds },
      });
    } else if (core.selectedElementId) {
      const el = core.elements.find((e) => e.id === core.selectedElementId);
      if (el) {
        act({
          type: "updateElement",
          id: el.id,
          patch: {
            animation: which === "reset" ? "none" : el.animation === "none" ? "fade" : el.animation,
          },
        });
      }
    }
  };

  const currentSelectionName =
    selectedItem && selectedClip ? selectedClip.name : core.elements.find((e) => e.id === core.selectedElementId)?.label ?? "";

  const applyGeneratedCore = useCallback(
    (next: EditorCore, label: string) => {
      act({ type: "replaceCore", core: next });
      setNotice(label);
    },
    [act],
  );

  /** Import the reference file as a real clip, then replay it as one undo step. */
  const replayReference = useCallback(
    (file: File, recipe: ReplayRecipe, options: ReplayOptions) => {
      beginJob("Preparing exact replay", file.name);
      void (async () => {
        try {
          const clip = await prepareMediaFile(file, recipe.source.duration);
          const current = coreRef.current;
          const withClip: EditorCore = { ...current, clips: [...current.clips, clip] };
          const result = buildReplayCore({
            recipe,
            core: withClip,
            referenceClipId: clip.id,
            options,
          });
          if (!result) throw new Error("The reference clip could not be prepared for replay.");
          act({ type: "replaceCore", core: result.core });
          setNotice(result.steps.join(" · "));
          patchPanels({ timelineOpen: true });
          setMobileTab("timeline");
          endJob("Replay ready", `${recipe.source.duration.toFixed(1)}s`);
        } catch (cause) {
          abortJob();
          setError(cause instanceof Error ? cause.message : "Could not replay that reference.");
        }
      })();
    },
    [act, patchPanels],
  );

  const referenceStudio = useReferenceStudio({
    core,
    aiConfigured: assistantMode === "ai",
    onApply: applyGeneratedCore,
    onReplay: replayReference,
    onNotice: setNotice,
  });
  referenceStudioRef.current = referenceStudio;

  // In-memory vision key shared by the Assistant panel's Clips mode and the
  // chat's importClip command: it never reaches a Cue route or disk.
  const [clipVisionKey, setClipVisionKey] = useState("");
  const clipImporter = useClipImporter({
    core,
    geminiKey: clipVisionKey,
    onApply: (actions, label) => {
      act({ type: "batch", actions });
      setNotice(label);
    },
    onNotice: setNotice,
    onError: setError,
  });

  const library = (
    <>
      {ASSISTANT_SECTIONS.has(activeTool) ? (
        <AssistantPanel
          surface={assistantSurfaceOf(activeTool)}
          core={core}
          messages={messages}
          busy={chatBusy}
          mode={assistantMode}
          provider={assistantProvider}
          keyConfigured={providerStatus?.configured ?? false}
          studio={referenceStudio}
          clips={clipImporter}
          clipVisionKey={clipVisionKey}
          onClipVisionKey={setClipVisionKey}
          aiConfigured={assistantMode === "ai"}
          onSend={sendChat}
          onUndo={() => act({ type: "undo" })}
          onBuild={buildBriefCut}
          onBuildFromScript={buildBriefFromScript}
          briefBusy={briefBusy}
          briefError={briefError}
          inputRef={chatInputRef}
        />
      ) : activeTool === "assets" ? (
        <AssetSearch
          initialKind={assetKind}
          onAdd={(files) => void addFiles(files, "library")}
          onAddAudio={(files) => void addFiles(files, "layers")}
        />
      ) : activeTool === "music" ? (
        <MusicLibrary
          core={core}
          onAddAudio={(files) => void addFiles(files, "layers")}
          onAddSfx={(files, times) => void addSfxOnCuts(files, times)}
          onExtractAudio={extractAudioFromClip}
        />
      ) : activeTool === "media" || activeTool === "audio" ? (
        <MediaLibraryPanel
          section={activeTool === "audio" ? "audio" : "media"}
          core={core}
          onOpenPicker={openPicker}
          onFindMusic={() => {
            setAssetKind("audio");
            openTool("assets");
          }}
          onImport={(files) => void addFiles(files, "library")}
          onAddToTimeline={(clipId) => act({ type: "addSegment", clipId })}
          onAddAudioLayer={(clipId) => {
            const clip = byId.get(clipId);
            if (clip) addAudio(makeAudioLayer(clipId, playheadRef.current, clip.duration, 1));
          }}
          onAddOverlay={(clipId) => addOverlay(clipId)}
          onRemoveClip={removeClip}
          onPreviewClip={(clipId) => setPreviewClipId((id) => (id === clipId ? null : clipId))}
          previewClipId={previewClipId}
        />
      ) : activeTool === "voice" ? (
        <VoicePanel
          status={providerStatus}
          core={core}
          onImport={importSpeech}
          onAddTitle={addAiTitle}
        />
      ) : activeTool === "effects" || activeTool === "transitions" || activeTool === "filters" ? (
        <LookToolsPanel section={activeTool} core={core} onAction={act} onFilter={applyFilter} onFade={applyFade} />
      ) : activeTool === "aimedia" ? (
        <AIMediaPanel
          core={core}
          getFrame={() => canvasRef.current}
          onImport={importCloudMedia}
          onDescribe={(clipId, description) =>
            act({ type: "updateClip", id: clipId, patch: { description: description ?? undefined } })
          }
          onNotice={setNotice}
          onError={setError}
        />
      ) : activeTool === "cutout" ? (
        <CutoutPanel
          core={core}
          getFrame={() => canvasRef.current}
          onSegmentPatch={(patch) => core.selectedId && act({ type: "segmentFX", id: core.selectedId, patch })}
          onElementPatch={(patch) => core.selectedElementId && act({ type: "updateElement", id: core.selectedElementId, patch })}
        />
      ) : activeTool === "color" ? (
        <ColorPanel
          core={core}
          onSegmentPatch={(patch) => core.selectedId && act({ type: "segmentFX", id: core.selectedId, patch })}
          onElementPatch={(patch) => core.selectedElementId && act({ type: "updateElement", id: core.selectedElementId, patch })}
        />
      ) : activeTool === "reframe" ? (
        <FrameToolsPanel
          core={core}
          onSegmentPatch={(patch) => core.selectedId && act({ type: "segmentFX", id: core.selectedId, patch })}
          onAspect={(aspect) => act({ type: "aspect", value: aspect })}
        />
      ) : activeTool === "text" || activeTool === "stickers" || activeTool === "captions" ? (
        <TextToolsPanel
          section={activeTool}
          core={core}
          onAddElement={addElementAction}
          onSelectElement={selectElement}
          onRemoveElement={(id) => act({ type: "removeElement", id })}
        />
      ) : null}
    </>
  );

  const properties = (
    <PropertiesPanel
      core={core}
      item={selectedItem}
      clipName={currentSelectionName}
      clipDuration={selectedClip?.duration ?? 0}
      onSegmentFX={(patch) => core.selectedId && act({ type: "segmentFX", id: core.selectedId, patch })}
      onTrimSegment={(patch) => core.selectedId && act({ type: "trim", id: core.selectedId, ...patch })}
      onElementPatch={(patch) => core.selectedElementId && act({ type: "updateElement", id: core.selectedElementId, patch })}
      onElementLayer={(dir) => core.selectedElementId && act({ type: "elementLayer", id: core.selectedElementId, dir })}
      onDuplicateElement={() => core.selectedElementId && act({ type: "duplicateElement", id: core.selectedElementId })}
      onAudioPatch={(patch) => core.selectedAudioId && act({ type: "updateAudioLayer", id: core.selectedAudioId, patch })}
      onDelete={deleteSelection}
      onSplit={() => act({ type: "split", at: playheadRef.current })}
      onDuplicate={() => core.selectedId && act({ type: "duplicate", id: core.selectedId })}
      onToggleTrack={() => {
        if (core.selectedId) act({ type: "segmentToElement", id: core.selectedId });
        else if (core.selectedElementId) act({ type: "elementToSegment", id: core.selectedElementId });
      }}
      onAction={act}
      onSeek={seekTo}
      onDetectBeats={detectBeatsForClip}
      onExtractAudio={extractAudio}
      onCollapse={isMobile ? undefined : () => patchPanels({ propsOpen: false })}
    />
  );

  const timeline = (
    <EditorTimeline
      ref={timelineRef}
      core={core}
      items={items}
      total={total}
      playheadRef={playheadRef as RefObject<number>}
      tool={prefs.tool}
      onToolChange={(tool) => patchPrefs({ tool })}
      snapping={prefs.snapping.enabled}
      snapThreshold={prefs.snapping.thresholdPx}
      showSnapGuides={prefs.snapping.showGuides}
      autoScroll={prefs.playback.autoScroll}
      onAction={act}
      onDeleteSelection={deleteSelection}
      onSeek={seekTo}
      onSelectElement={selectElement}
      onAddElement={addElementAction}
      onAddAudio={addAudio}
      onAddOverlay={(clipId, start, trackId) => addOverlay(clipId, start, trackId)}
      onInsertSegment={insertSegment}
      onDropFiles={(files, lane, at, beforeId) => void addFilesToLane(files, lane, at, beforeId)}
      onNotice={setNotice}
    />
  );

  const viewer = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-app">
      <div
        ref={viewerRef}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-viewer p-2 sm:p-3"
      >
        <div
          className="relative h-full max-h-full max-w-full overflow-hidden rounded-sm bg-black shadow-2xl"
          style={{
            aspectRatio: `${frame.w} / ${frame.h}`,
            width: `min(100%, calc((100dvh - 220px) * ${viewerScale} * ${frame.w} / ${frame.h}))`,
          }}
        >
          <canvas ref={canvasRef} className="h-full w-full object-contain" />
          {prefs.tool !== "select" && !previewClipId && (
            <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between bg-black/70 px-2 py-1 text-[10px] text-white">
              <span>
                {prefs.tool === "hand"
                  ? "Hand tool — the preview will not move objects"
                  : prefs.tool === "blade"
                    ? "Blade tool — click a clip to cut it"
                    : prefs.tool === "zoom"
                      ? "Zoom tool — click the ruler to zoom"
                      : prefs.tool === "marker"
                        ? "Marker tool — click the ruler to add a marker"
                        : "Text tool — click the frame to add text"}
              </span>
              <button
                type="button"
                className="ml-2 rounded-sm border border-white/40 px-1.5 py-0.5 text-[10px] hover:bg-white/20"
                onClick={() => patchPrefs({ tool: "select" })}
              >
                Back to Select
              </button>
            </div>
          )}
          {!previewClipId && (
            <CanvasStage
              core={core}
              canvasRef={canvasRef}
              onSelect={selectElement}
              onPreview={previewElement}
              onCancelPreview={cancelPreview}
              onCommit={commitElement}
              onSegmentPreview={previewSegment}
              onSegmentCommit={commitSegment}
              onPlaceText={placeText}
              onDropClip={(clipId, x, y) => addOverlay(clipId, playheadRef.current, { x, y })}
              onDropFiles={(files, x, y) => void addFilesAtPoint(files, x, y)}
              onDropImageUrl={(url, x, y) => void addImageUrlAtPoint(url, x, y)}
              tool={prefs.tool}
              canvasPrefs={prefs.canvas}
              snapThresholdPx={prefs.snapping.thresholdPx}
              onAddKeyframe={addCanvasKeyframe}
              onZoom={toggleViewerScale}
              onNotice={setNotice}
            />
          )}
          {previewClipId && (
            <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between bg-black/65 px-2 py-1.5 text-[10px] text-white">
              <span className="truncate">Source preview · {previewClip?.name}</span>
              <button
                type="button"
                onClick={() => setPreviewClipId(null)}
                className="flex h-5 w-5 items-center justify-center hover:bg-white/20"
                aria-label="Close source preview"
              >
                <X size={12} />
              </button>
            </div>
          )}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-between px-3 pb-2 pt-10">
            <span className="rounded bg-black/45 px-1.5 py-0.5 font-mono text-[9px] text-white/70">
              {canvasRatio(frame.w, frame.h)} · {frame.w}×{frame.h}
            </span>
          </div>
        </div>
      </div>

      <div className="flex h-12 shrink-0 items-center gap-1.5 border-t border-line bg-surface px-3">
        <IconButton
          icon={core.playing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}
          label={core.playing ? "Pause" : "Play"}
          onClick={togglePlay}
          disabled={total <= 0}
          className="!bg-ink !text-onactive hover:!bg-secondary"
        />
        <IconButton icon={<SkipBack size={13} />} label="Back to start" onClick={() => seekTo(0)} className="" />
        <IconButton
          icon={<ChevronLeft size={14} />}
          label="Previous frame"
          onClick={() => seekTo(playheadRef.current - 1 / 30)}
          className="hidden! sm:inline-flex!"
        />
        <IconButton
          icon={<ChevronRight size={14} />}
          label="Next frame"
          onClick={() => seekTo(playheadRef.current + 1 / 30)}
          className="hidden! sm:inline-flex!"
        />
        <IconButton
          icon={<SkipForward size={13} />}
          label="Next clip"
          onClick={() => {
            const next = items.find((i) => i.start > playheadRef.current + 0.05);
            seekTo(next ? next.start : total);
          }}
          className="hidden! sm:inline-flex!"
        />
        <span className="ml-1 font-mono text-[10px] tabular-nums text-secondary">
          <span ref={currentTimeRef} className="text-ink">{fmtTime(playheadRef.current)}</span>{" / "}{fmtTime(total)}
        </span>
        <div className="flex-1" />
        {exporting && (
          <div className="hidden! w-24 sm:block!" role="status" aria-live="polite">
            <ProgressBar value={progress} detail={`${progress}%`} />
          </div>
        )}
        <select
          value={previewSpeed}
          onChange={(e) => setPreviewSpeed(Number(e.target.value))}
          className="field hidden! !w-[68px] font-mono !text-[11px] sm:block!"
          aria-label="Playback speed"
        >
          {[0.25, 0.5, 1, 1.5, 2].map((v) => (
            <option key={v} value={v}>{v}×</option>
          ))}
        </select>
        <IconButton
          icon={core.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
          label={core.muted ? "Unmute" : "Mute"}
          onClick={() => act({ type: "muted", value: !core.muted })}
          className="hidden! sm:inline-flex!"
        />
        <IconButton
          icon={<Grid3X3 size={13} />}
          label={prefs.canvas.grid ? "Hide grid" : "Show grid"}
          active={prefs.canvas.grid}
          onClick={() => patchPrefs({ canvas: { ...prefs.canvas, grid: !prefs.canvas.grid } })}
          className="hidden! md:inline-flex!"
        />
        <IconButton
          icon={<Magnet size={13} />}
          label={prefs.canvas.snapToGrid ? "Disable snap to grid" : "Enable snap to grid"}
          active={prefs.canvas.snapToGrid}
          onClick={() =>
            patchPrefs({ canvas: { ...prefs.canvas, snapToGrid: !prefs.canvas.snapToGrid } })
          }
          className="hidden! sm:inline-flex!"
        />
        <IconButton
          icon={<PanelBottom size={13} />}
          label={timelineOpen ? "Hide timeline (T)" : "Show timeline (T)"}
          onClick={toggleTimeline}
          active={timelineOpen}
          className="hidden! sm:inline-flex!"
        />
        <IconButton
          icon={<Expand size={13} />}
          label="Fullscreen preview"
          onClick={() => void viewerRef.current?.requestFullscreen?.()}
          className="hidden! sm:inline-flex!"
        />
        <button
          type="button"
          onClick={() => setViewerScale((s) => (s === 1 ? 1.35 : 1))}
          className="btn btn-outline btn-xs hidden! sm:inline-flex!"
          title="Toggle preview scale"
        >
          {viewerScale === 1 ? "Fit" : "Large"}
        </button>
      </div>
      {!timelineOpen && !isMobile && (
        <button
          type="button"
          onClick={toggleTimeline}
          className="flex h-6 shrink-0 items-center justify-center gap-1.5 border-t border-line bg-panel text-[10px] text-secondary transition-colors hover:bg-subtle hover:text-ink"
        >
          <PanelBottom size={11} /> Timeline <span className="font-mono text-[9px] opacity-60">T</span>
        </button>
      )}
    </div>
  );

  /**
   * One navbar button. The editor navbar is two groups of labelled items — the
   * manual tools, then the AI surfaces — because a rail of icons (or a strip of
   * a strip) is what made this editor feel unusable at 272px.
   */
  const navItem = (tool: { id: ToolSection; label: string; icon: typeof Sparkles; group: string }, dividersBefore?: Set<string>) => {
    const Icon = tool.icon;
    const active = activeTool === tool.id;
    const ai = ASSISTANT_SECTIONS.has(tool.id);
    return (
      <span key={tool.id} className="flex shrink-0 items-center">
        {dividersBefore?.has(tool.id) && (
          <span aria-hidden className={`mx-1 h-4 w-px shrink-0 ${ai ? "bg-ink/40" : "bg-line"}`} />
        )}
        <button
          type="button"
          title={tool.label}
          aria-label={tool.label}
          aria-pressed={active}
          onClick={() => openTool(tool.id)}
          className={`flex min-h-9 shrink-0 items-center gap-2 rounded px-2.5 text-[12px] font-medium transition-[background-color,color,box-shadow] duration-100 ease-out active:scale-[0.97] ${
            active
              ? "bg-subtle text-ink shadow-[inset_0_-2px_0_0_var(--color-ink)]"
              : ai
                ? "text-accent/80 hover:bg-subtle hover:text-accent"
                : "text-secondary hover:bg-subtle hover:text-ink"
          }`}
        >
          <Icon size={13} strokeWidth={1.8} className="shrink-0" />
          <span className="hidden! whitespace-nowrap leading-none 2xl:inline!">{tool.label}</span>
        </button>
      </span>
    );
  };

  const navTools: Array<{ id: ToolSection; label: string; icon: typeof Sparkles; group: string }> = [
    ...TOOLS.map((tool) => ({ ...tool, group: "tools" })),
    ...ASSISTANT_TOOLS.map((tool) => ({ ...tool, group: "ai" })),
  ];
  const NAV_DIVIDERS = new Set<string>([...TOOL_DIVIDERS_BEFORE, ...ASSISTANT_TOOLS.map((t) => t.id)]);

  return (
    <>
      <main className="app-frame text-ink">
        <section hidden aria-hidden="true"><span className="wrap" /></section>
        <section className="app-content">
          {/* compact top toolbar */}
          <header className="shrink-0 border-b border-line bg-surface">
            <div className="flex min-h-12 flex-wrap items-center gap-2.5 px-3 py-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <Link
                  href="/"
                  aria-label="Cue home"
                  className="focus-ring flex shrink-0 items-center gap-2 rounded-[2px] px-1 py-0.5 hover:bg-subtle"
                >
                  <span className="flex shrink-0 items-end gap-[2px]" aria-hidden>
                    {[7, 14, 9, 17, 8].map((height, i) => (
                      <span key={i} className="w-[2px] bg-ink" style={{ height }} />
                    ))}
                  </span>
                  <span className="hidden text-[13px] font-bold tracking-[-0.04em] sm:block">Cue</span>
                </Link>
                <span className="hidden h-4 w-px bg-line sm:block" aria-hidden />
                <input
                  value={core.projectName}
                  onChange={(e) => act({ type: "setProjectName", value: e.target.value })}
                  aria-label="Project name"
                  className="w-[110px] min-w-0 rounded px-1 py-0.5 text-[12px] font-semibold text-ink outline-none hover:bg-subtle focus:bg-subtle sm:w-[170px]"
                />
              </div>
  
              <div className="flex items-center gap-0.5 border-l border-line pl-2">
                <IconButton icon={<Undo2 size={14} />} label="Undo (⌘Z)" onClick={() => act({ type: "undo" })} disabled={state.past.length === 0} className="" />
                <IconButton icon={<Redo2 size={14} />} label="Redo (⌘⇧Z)" onClick={() => act({ type: "redo" })} disabled={state.future.length === 0} className="" />
              </div>
  
              <IconButton
                icon={<Sparkles size={14} />}
                label="Assistant"
                active={activeTool === "assistant"}
                onClick={() => openTool("assistant")}
                className=""
              />
  
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const value = ask.trim();
                  if (!value || chatBusy) return;
                  setAsk("");
                  openTool("assistant");
                  void sendChat(value);
                }}
                className="hidden! min-w-[160px] max-w-[460px] flex-1 items-center gap-2 rounded-full bg-[#161616] px-3 py-1.5 shadow-none transition-colors focus-within:bg-[#1f1f1f] sm:flex!"
                role="search"
                aria-label="Ask Cue assistant"
              >
                <Sparkles size={13} className="shrink-0 text-neutral-400" />
                <input
                  value={ask}
                  onChange={(event) => setAsk(event.target.value)}
                  placeholder="Ask Cue to edit..."
                  aria-label="Ask Cue assistant"
                  className="min-w-0 flex-1 bg-transparent text-[12px] text-ink outline-none placeholder:text-neutral-500"
                />
                <button
                  type="submit"
                  disabled={!ask.trim() || chatBusy}
                  aria-label="Send prompt"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-black transition-opacity hover:opacity-90 disabled:bg-neutral-700 disabled:text-neutral-400 disabled:opacity-100"
                >
                  <CornerDownLeft size={12} />
                </button>
              </form>
  
              <div className="ml-auto flex shrink-0 items-center gap-1">
                {selectedImageClip && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        replaceTargetRef.current = selectedImageClip.id;
                        replaceImageRef.current?.click();
                      }}
                      className="btn btn-outline btn-xs hidden! !min-h-7 lg:inline-flex!"
                      title="Swap this image without losing its timing or effects"
                    >
                      <ImagePlus size={12} /> Replace image
                    </button>
                    <IconButton
                      icon={<Trash2 size={13} />}
                      label="Remove image"
                      onClick={() => removeClip(selectedImageClip.id)}
                      className=""
                    />
                  </>
                )}
                <IconButton
                  icon={<FolderOpen size={14} />}
                  label="Open .cue timeline template"
                  onClick={() => projectFileRef.current?.click()}
                  className="hidden! sm:inline-flex!"
                />
                <IconButton
                  icon={<Save size={14} />}
                  label="Save timeline as .cue file"
                  onClick={() => void saveProjectFile()}
                  disabled={items.length === 0}
                  className="hidden! sm:inline-flex!"
                />
                <span className="hidden! font-mono text-[9px] text-secondary xl:inline!">
                  MP4 H.264/AAC · {savedAt ? "saved locally" : "autosave on"}
                </span>
                <IconButton
                  icon={<PanelLeft size={14} />}
                  label={libraryOpen ? "Hide library" : "Show library"}
                  onClick={() => patchPanels({ libraryOpen: !libraryOpen })}
                  className="hidden! sm:inline-flex!"
                />
                <IconButton
                  icon={<PanelRight size={14} />}
                  label={propsOpen ? "Hide properties panel" : "Show properties panel"}
                  onClick={() => patchPanels({ propsOpen: !propsOpen })}
                  className="hidden! sm:inline-flex!"
                />
                <IconButton icon={<Upload size={14} />} label="Import media" onClick={() => openPicker("all")} className="" />
                <IconButton icon={<Settings2 size={14} />} label="Editor settings" onClick={() => setSettingsOpen(true)} className="" />
                <button
                  type="button"
                  onClick={() => void exportFile()}
                  disabled={exporting || items.length === 0}
                  className="btn btn-primary !min-h-7 !px-2 sm:!px-2.5"
                >
                  {exporting ? <Loader2 size={12} className="spin" /> : <Download size={12} />}
                  <span>{exporting ? `${progress}%` : "Export"}</span>
                </button>
              </div>
            </div>
            <nav
              className="editor-scroll flex min-h-11 shrink-0 items-center gap-0.5 overflow-x-auto border-t border-line bg-surface px-2 py-1"
              aria-label="Editor"
            >
              {navTools.map((tool) => navItem(tool, NAV_DIVIDERS))}
            </nav>
          </header>

      {(boot || job) && (
        <div className="shrink-0 border-b border-line bg-surface px-3 py-1.5" role="status" aria-live="polite">
          <ProgressBar
            value={job?.value ?? boot?.value ?? 0}
            label={job?.label ?? boot?.label ?? "Loading"}
            detail={job?.detail ?? `${boot?.value ?? 0}%`}
          />
        </div>
      )}
      {error && (
        <div className="flex shrink-0 items-center gap-2 border-b border-danger/20 bg-danger/5 px-3 py-1.5 text-[11px] text-danger">
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" onClick={() => setError("")} aria-label="Dismiss error" className="icon-btn">
            <X size={12} />
          </button>
        </div>
      )}
      {notice && !error && (
        <div className={`fade-in pointer-events-none absolute left-1/2 z-50 -translate-x-1/2 rounded border border-line bg-panel px-3 py-1.5 text-[11px] shadow-lg ${boot || job ? "top-[76px]" : "top-12"}`}>
          {notice}
        </div>
      )}
      {draggingFiles && (
        <div className="pointer-events-none absolute inset-0 z-[70] flex items-center justify-center bg-black/75 p-6">
          <div className="flex max-w-sm flex-col items-center gap-2 border border-line bg-panel px-10 py-8 text-center shadow-xl">
            <Upload size={24} />
            <p className="text-[15px] font-semibold">Drop media anywhere</p>
            <p className="text-[11px] text-secondary">Drop on the frame to place it there, or elsewhere to add it to the timeline. Files never leave your device.</p>
          </div>
        </div>
      )}

      <div data-ui className="flex min-h-0 flex-1 flex-col">
      {isMobile ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex h-[min(44vh,380px)] shrink-0 flex-col border-b border-line">{viewer}</div>
          <nav className="grid h-12 shrink-0 grid-cols-4 border-b border-line bg-panel" aria-label="Mobile editor sections">
            {([
              ["media", "Media"],
              ["timeline", "Timeline"],
              ["properties", "Properties"],
              ["assistant", "Assistant"],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setMobileTab(id);
                  if (id === "media" && !["media", "audio", "music"].includes(activeTool)) setActiveTool("media");
                }}
                aria-pressed={mobileTab === id}
                className={`text-[11px] font-medium transition-colors ${mobileTab === id ? "bg-ink text-onactive" : "text-secondary hover:bg-subtle"}`}
              >
                {label}
              </button>
            ))}
          </nav>
          <div className="min-h-0 flex-1 overflow-hidden">
            {mobileTab === "media" ? (
              <div className="flex min-h-0 flex-1 flex-col">
                {/* A labelled, scrollable row: the icon-only rail left Music,
                    Effects and Transitions indetectable on a phone. */}
                <div
                  className="editor-scroll flex h-11 shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-panel px-1"
                  role="toolbar"
                  aria-label="Editor tools"
                  aria-orientation="horizontal"
                >
                  {navTools.map((tool) => {
                    const Icon = tool.icon;
                    const ai = ASSISTANT_SECTIONS.has(tool.id);
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        title={tool.label}
                        aria-label={tool.label}
                        aria-pressed={activeTool === tool.id}
                        onClick={() => openTool(tool.id)}
                        className={`flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[2px] px-2 text-[10px] font-medium transition-colors ${
                          activeTool === tool.id
                            ? "bg-ink text-onactive"
                            : ai
                              ? "text-accent hover:bg-subtle"
                              : "text-secondary hover:bg-subtle hover:text-ink"
                        }`}
                        data-active={activeTool === tool.id}
                      >
                        <Icon size={14} strokeWidth={1.8} className="shrink-0" />
                        {tool.label}
                      </button>
                    );
                  })}
                </div>
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">{library}</div>
              </div>
            ) : mobileTab === "timeline" ? (
              <div className="h-full">{timeline}</div>
            ) : mobileTab === "properties" ? (
              <div className="h-full min-h-0">{properties}</div>
            ) : (
              <AssistantPanel
                surface={assistantSurfaceOf(activeTool)}
                core={core}
                messages={messages}
                busy={chatBusy}
                mode={assistantMode}
                provider={assistantProvider}
                keyConfigured={providerStatus?.configured ?? false}
                studio={referenceStudio}
                clips={clipImporter}
                clipVisionKey={clipVisionKey}
                onClipVisionKey={setClipVisionKey}
                aiConfigured={assistantMode === "ai"}
                onSend={sendChat}
                onUndo={() => act({ type: "undo" })}
                onBuild={buildBriefCut}
                onBuildFromScript={buildBriefFromScript}
                briefBusy={briefBusy}
                briefError={briefError}
                inputRef={chatInputRef}
              />
            )}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1">
            {libraryOpen && (
              <aside className="flex shrink-0 flex-col border-r border-line bg-panel" style={{ width: libraryWidth }}>
                <div className="flex min-h-0 flex-1 flex-col">{library}</div>
              </aside>
            )}
            {!libraryOpen && (
              <button
                type="button"
                title="Show media library"
                aria-label="Show media library"
                onClick={() => { patchPanels({ libraryOpen: true }); setActiveTool("media"); }}
                className="flex w-8 shrink-0 items-center justify-center border-r border-line bg-panel text-secondary hover:bg-subtle hover:text-ink"
              >
                <PanelLeft size={14} />
              </button>
            )}

            <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-app">
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">{viewer}</div>
            </div>

            {propsOpen ? (
              <aside className="flex shrink-0 flex-col border-l border-line bg-panel" style={{ width: propsWidth }}>
                <div className="flex min-h-0 flex-1 flex-col">{properties}</div>
              </aside>
            ) : (
              <button
                type="button"
                title="Show properties"
                aria-label="Show properties"
                onClick={() => patchPanels({ propsOpen: true })}
                className="flex w-8 shrink-0 items-center justify-center border-l border-line bg-panel text-secondary hover:bg-subtle hover:text-ink"
              >
                <PanelRight size={14} />
              </button>
            )}
          </div>

          {timelineOpen && (
            <div
              className="relative shrink-0 border-t border-line bg-surface"
              style={{ height: effectiveTimelineHeight, maxHeight: "50vh" }}
            >
              <div
                role="separator"
                aria-label="Resize timeline"
                aria-orientation="horizontal"
                aria-controls="timeline-panel"
                aria-valuemin={170}
                aria-valuenow={Math.round(effectiveTimelineHeight)}
                title="Drag up or down to resize the timeline · arrow keys also work"
                tabIndex={0}
                className="group absolute -top-2 left-0 right-0 z-30 flex h-4 cursor-row-resize touch-none select-none items-center justify-center focus-visible:bg-subtle"
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.preventDefault();
                  e.currentTarget.focus();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  resizeRef.current = {
                    y: e.clientY,
                    height:
                      e.currentTarget.parentElement?.getBoundingClientRect().height ??
                      effectiveTimelineHeight,
                  };
                }}
                onPointerMove={(e) => {
                  const drag = resizeRef.current;
                  if (!drag) return;
                  e.preventDefault();
                  const max = Math.max(180, window.innerHeight * 0.5);
                  patchPanels({
                    timelineHeight: Math.round(
                      Math.max(170, Math.min(max, drag.height + drag.y - e.clientY)),
                    ),
                  });
                }}
                onPointerUp={(e) => {
                  resizeRef.current = null;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }}
                onPointerCancel={(e) => {
                  resizeRef.current = null;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }}
                onLostPointerCapture={() => {
                  resizeRef.current = null;
                }}
                onKeyDown={(e) => {
                  const max = Math.max(180, window.innerHeight * 0.5);
                  const step = e.shiftKey ? 40 : 16;
                  let next: number;
                  if (e.key === "ArrowUp") next = effectiveTimelineHeight + step;
                  else if (e.key === "ArrowDown") next = effectiveTimelineHeight - step;
                  else if (e.key === "Home") next = 170;
                  else if (e.key === "End") next = max;
                  else return;
                  e.preventDefault();
                  patchPanels({
                    timelineHeight: Math.round(Math.max(170, Math.min(max, next))),
                  });
                }}
              >
                <span className="block h-px w-12 bg-line transition-all group-hover:w-16 group-hover:bg-secondary group-focus-visible:w-16 group-focus-visible:bg-ink" />
              </div>
              {timeline}
            </div>
          )}
        </div>
      )}
        </div>
        </section>
      </main>

      <input
        ref={fileRef}
        type="file"
        multiple
        accept="video/*,image/*,audio/*"
        className="hidden"
        onChange={(e) => {
          void addFiles(e.target.files, "library");
          e.target.value = "";
        }}
      />
      <input
        ref={audioRef}
        type="file"
        multiple
        accept="audio/*"
        className="hidden"
        onChange={(e) => {
          void addFiles(e.target.files, "layers");
          e.target.value = "";
        }}
      />
      <input
        ref={projectFileRef}
        type="file"
        accept=".cue,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void openProjectFile(file);
          e.target.value = "";
        }}
      />
      <input
        ref={replaceImageRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void replaceImage(file);
          e.target.value = "";
        }}
      />

      {settingsOpen && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/30 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setSettingsOpen(false);
              setRemapAction(null);
            }
          }}
        >
          <div
            ref={settingsDialogRef}
            tabIndex={-1}
            className="flex max-h-[86dvh] w-full max-w-[560px] flex-col border border-line bg-surface shadow-xl outline-none"
            role="dialog"
            aria-modal="true"
            aria-label="Editor settings"
          >
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
              <span className="text-[13px] font-semibold">Editor settings</span>
              <div className="flex items-center gap-1">
                <button type="button" className="btn btn-quiet btn-xs" onClick={resetAllPrefs}>
                  Reset preferences
                </button>
                <IconButton icon={<X size={14} />} label="Close settings" onClick={() => { setSettingsOpen(false); setRemapAction(null); }} />
              </div>
            </div>
            <div className="editor-scroll min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
              <label className="block">
                <span className="label">Project name</span>
                <input
                  className="field"
                  value={core.projectName}
                  onChange={(e) => act({ type: "setProjectName", value: e.target.value })}
                  aria-label="Project name"
                />
              </label>
              <a
                href="/settings"
                className="focus-ring flex items-center justify-between gap-2 border border-line bg-panel px-3 py-2 text-[11px] text-secondary hover:border-ink hover:text-ink"
              >
                <span>AI provider, API keys &amp; model</span>
                <span className="font-mono text-[10px]">Settings →</span>
              </a>
              <div className="border border-line bg-panel p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="label !mb-0">Canvas</span>
                  <span className="font-mono text-[10px] text-secondary">
                    {canvasPreset(core.aspect).label} · {frame.w}×{frame.h}
                  </span>
                </div>
                <div className="segmented mt-2 max-w-full overflow-x-auto" role="group" aria-label="Canvas size category">
                  {CANVAS_CATEGORIES.map((category) => (
                    <button
                      key={category.id}
                      type="button"
                      data-active={canvasCategory === category.id}
                      onClick={() => setCanvasCategory(category.id)}
                    >
                      {category.label}
                    </button>
                  ))}
                </div>
                <div className="mt-2 grid grid-cols-2 gap-1.5" role="group" aria-label="Canvas size preset">
                  {CANVAS_PRESETS.filter((preset) => preset.category === canvasCategory).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.hint}
                      aria-pressed={core.aspect === preset.id}
                      onClick={() => act({ type: "aspect", value: preset.id })}
                      className={`flex min-h-0 flex-col items-start gap-0.5 border px-2 py-1.5 text-left transition-colors ${
                        core.aspect === preset.id
                          ? "border-ink bg-subtle text-ink"
                          : "border-line bg-surface text-ink hover:border-ink hover:bg-subtle"
                      }`}
                    >
                      <span className="w-full truncate text-[11px] font-semibold">{preset.label}</span>
                      <span className="font-mono text-[9px] text-secondary">
                        {preset.id === "custom"
                          ? `${core.customWidth}×${core.customHeight}`
                          : `${preset.w}×${preset.h}`}
                      </span>
                    </button>
                  ))}
                </div>
                {core.aspect === "custom" && (
                  <div className="mt-2 flex items-end gap-2 border border-line bg-surface p-2">
                    <label className="min-w-0 flex-1">
                      <span className="label">Width (px)</span>
                      <input
                        className="field"
                        type="number"
                        min={64}
                        max={7680}
                        step={2}
                        value={core.customWidth}
                        aria-label="Custom canvas width"
                        onChange={(e) => {
                          const width = Number(e.target.value);
                          if (Number.isFinite(width) && width > 0)
                            act({ type: "setCustomResolution", width, height: core.customHeight });
                        }}
                      />
                    </label>
                    <span className="pb-2 text-secondary">×</span>
                    <label className="min-w-0 flex-1">
                      <span className="label">Height (px)</span>
                      <input
                        className="field"
                        type="number"
                        min={64}
                        max={7680}
                        step={2}
                        value={core.customHeight}
                        aria-label="Custom canvas height"
                        onChange={(e) => {
                          const height = Number(e.target.value);
                          if (Number.isFinite(height) && height > 0)
                            act({ type: "setCustomResolution", width: core.customWidth, height });
                        }}
                      />
                    </label>
                  </div>
                )}
                <p className="mt-1.5 font-mono text-[10px] text-secondary">
                  {frame.w} × {frame.h} ({canvasRatio(frame.w, frame.h)}) · export MP4 (H.264/AAC)
                </p>
              </div>
              <div className="border border-line bg-panel p-3">
                <p className="label !mb-2">Workspace</p>
                <div className="segmented w-fit">
                  {(["standard", "compact", "focus"] as WorkspacePreset[]).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      data-active={prefs.panels.preset === preset}
                      onClick={() => applyWorkspace(preset)}
                    >
                      {preset[0].toUpperCase() + preset.slice(1)}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 font-mono text-[9px] text-secondary">
                  Presets control panel visibility and size; individual panels stay adjustable.
                </p>
              </div>

              <div className="border border-line bg-panel p-3">
                <p className="label !mb-2">Active tool</p>
                <div className="grid grid-cols-3 gap-1">
                  {EDITOR_TOOLS.map((tool) => (
                    <button
                      key={tool.id}
                      type="button"
                      title={tool.hint}
                      aria-pressed={prefs.tool === tool.id}
                      className={`chip !justify-center !px-1 !text-[10px] ${
                        prefs.tool === tool.id ? "!border-ink !text-ink" : ""
                      }`}
                      onClick={() => patchPrefs({ tool: tool.id })}
                    >
                      {tool.label}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[10px] text-secondary">
                  {EDITOR_TOOLS.find((tool) => tool.id === prefs.tool)?.hint}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 border border-line bg-panel p-3">
                <div>
                  <p className="label !mb-1.5">Snapping</p>
                  <ToggleRow
                    label="Snap edits"
                    detail="Align clips, markers and playhead"
                    checked={prefs.snapping.enabled}
                    onChange={(enabled) => patchPrefs({ snapping: { ...prefs.snapping, enabled } })}
                  />
                  <ToggleRow
                    label="Show guides"
                    checked={prefs.snapping.showGuides}
                    onChange={(showGuides) => patchPrefs({ snapping: { ...prefs.snapping, showGuides } })}
                  />
                  <label className="mt-1 block">
                    <span className="mb-1 flex justify-between font-mono text-[9px] text-secondary">
                      <span>Tolerance</span>
                      <span>{prefs.snapping.thresholdPx}px</span>
                    </span>
                    <input
                      type="range"
                      min={2}
                      max={24}
                      value={prefs.snapping.thresholdPx}
                      onChange={(e) => patchPrefs({ snapping: { ...prefs.snapping, thresholdPx: Number(e.target.value) } })}
                      aria-label="Snapping tolerance"
                    />
                  </label>
                </div>
                <div>
                  <p className="label !mb-1.5">Playback</p>
                  <ToggleRow
                    label="Auto-scroll timeline"
                    checked={prefs.playback.autoScroll}
                    onChange={(autoScroll) => patchPrefs({ playback: { ...prefs.playback, autoScroll } })}
                  />
                  <ToggleRow
                    label="Loop playback range"
                    checked={prefs.playback.loopRange}
                    onChange={(loopRange) => patchPrefs({ playback: { ...prefs.playback, loopRange } })}
                  />
                  <label className="mt-1 block">
                    <span className="label">Frame rate</span>
                    <select
                      className="field"
                      value={prefs.playback.frameRate}
                      onChange={(e) => patchPrefs({ playback: { ...prefs.playback, frameRate: Number(e.target.value) } })}
                      aria-label="Frame rate"
                    >
                      {[24, 25, 30, 60].map((fps) => (
                        <option key={fps} value={fps}>
                          {fps} fps
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="mt-2 block">
                    <span className="mb-1 flex justify-between font-mono text-[9px] text-secondary">
                      <span>Default speed</span>
                      <span>{prefs.playback.speed.toFixed(2)}×</span>
                    </span>
                    <input
                      type="range"
                      min={0.25}
                      max={2}
                      step={0.25}
                      value={prefs.playback.speed}
                      onChange={(e) => {
                        const speed = Number(e.target.value);
                        patchPrefs({ playback: { ...prefs.playback, speed } });
                        setPreviewSpeed(speed);
                      }}
                      aria-label="Default playback speed"
                    />
                  </label>
                </div>
                <p className="text-[10px] leading-relaxed text-secondary">
                  Timeline zoom is relative to the length of the edit: 1× shows the whole
                  project across the panel, and the slider, <span className="font-mono">+</span>/
                  <span className="font-mono">−</span>, <span className="font-mono">0</span> to fit and
                  scroll-zoom all scale from there.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 border border-line bg-panel p-3">
                <div>
                  <p className="label !mb-1.5">Canvas overlays</p>
                  <ToggleRow label="Grid" checked={prefs.canvas.grid} onChange={(grid) => patchPrefs({ canvas: { ...prefs.canvas, grid } })} />
                  <ToggleRow label="Rulers" checked={prefs.canvas.rulers} onChange={(rulers) => patchPrefs({ canvas: { ...prefs.canvas, rulers } })} />
                  <ToggleRow label="Safe areas" checked={prefs.canvas.safeAreas} onChange={(safeAreas) => patchPrefs({ canvas: { ...prefs.canvas, safeAreas } })} />
                </div>
                <div>
                  <p className="label !mb-1.5">Alignment</p>
                  <ToggleRow
                    label="Alignment guides"
                    checked={prefs.canvas.alignmentGuides}
                    onChange={(alignmentGuides) => patchPrefs({ canvas: { ...prefs.canvas, alignmentGuides } })}
                  />
                  <ToggleRow
                    label="Snap to guides"
                    detail="Align objects with centres and other objects. Alt bypasses."
                    checked={prefs.canvas.snapping}
                    onChange={(snapping) => patchPrefs({ canvas: { ...prefs.canvas, snapping } })}
                  />
                  <ToggleRow
                    label="Snap to grid"
                    detail="Round movement to grid steps. Alt gives free movement."
                    checked={prefs.canvas.snapToGrid}
                    onChange={(snapToGrid) => patchPrefs({ canvas: { ...prefs.canvas, snapToGrid } })}
                  />
                  <NumberSetting
                    label="Grid size"
                    value={Math.round(prefs.canvas.gridSize * 100)}
                    min={1}
                    max={25}
                    suffix="%"
                    onChange={(size) =>
                      patchPrefs({ canvas: { ...prefs.canvas, gridSize: size / 100 } })
                    }
                  />
                  <ToggleRow label="Adaptive ruler" checked={prefs.zoom.autoRuler} onChange={(autoRuler) => patchPrefs({ zoom: { ...prefs.zoom, autoRuler } })} />
                </div>
              </div>

              <div className="border border-line bg-panel p-3">
                <p className="label !mb-1.5">Accessibility</p>
                <div className="grid grid-cols-2 gap-x-3">
                  <ToggleRow
                    label="High contrast"
                    checked={prefs.accessibility.highContrast}
                    onChange={(highContrast) => patchPrefs({ accessibility: { ...prefs.accessibility, highContrast } })}
                  />
                  <ToggleRow
                    label="Reduced motion"
                    checked={prefs.accessibility.reducedMotion}
                    onChange={(reducedMotion) => patchPrefs({ accessibility: { ...prefs.accessibility, reducedMotion } })}
                  />
                  <ToggleRow
                    label="Tooltips"
                    checked={prefs.accessibility.tooltips}
                    onChange={(tooltips) => patchPrefs({ accessibility: { ...prefs.accessibility, tooltips } })}
                  />
                  <ToggleRow
                    label="Announcements"
                    checked={prefs.accessibility.announcements}
                    onChange={(announcements) => patchPrefs({ accessibility: { ...prefs.accessibility, announcements } })}
                  />
                </div>
                <label className="mt-2 block">
                  <span className="mb-1 flex justify-between font-mono text-[9px] text-secondary">
                    <span>Interface scale</span>
                    <span>{Math.round(prefs.accessibility.scale * 100)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0.85}
                    max={1.3}
                    step={0.05}
                    value={prefs.accessibility.scale}
                    onChange={(e) => patchPrefs({ accessibility: { ...prefs.accessibility, scale: Number(e.target.value) } })}
                    aria-label="Interface scale"
                  />
                </label>
              </div>

              <div className="border border-line bg-panel p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="label !mb-0">Keyboard shortcuts</p>
                  <span className="font-mono text-[9px] text-secondary">
                    {remapAction ? "Press a combination · Esc cancels" : "Click a binding to remap"}
                  </span>
                </div>
                {shortcutClashes.size > 0 && (
                  <p className="mb-2 border border-danger/40 bg-danger/10 p-1.5 text-[10px] text-danger">
                    Some shortcuts share a key combination. Click either binding to change it.
                  </p>
                )}
                <div className="editor-scroll grid max-h-[210px] grid-cols-1 gap-x-4 gap-y-0.5 overflow-y-auto pr-1 sm:grid-cols-2">
                  {(Object.entries(SHORTCUT_LABELS) as [ShortcutAction, string][]).map(([action, label]) => (
                    <div key={action} className="flex items-center justify-between gap-2 border-b border-line/60 py-0.5">
                      <span className="truncate text-[10px] text-secondary" title={label}>
                        {label}
                      </span>
                      <button
                        type="button"
                        className={`chip !min-w-[64px] !justify-center font-mono !text-[10px] ${
                          remapAction === action ? "!border-ink !text-ink" : ""
                        } ${shortcutClashes.has(action) ? "!border-danger !text-danger" : ""}`}
                        onClick={() => setRemapAction(remapAction === action ? null : action)}
                        aria-label={`Remap ${label}`}
                      >
                        {remapAction === action ? "Press keys…" : formatCombo(prefs.shortcuts[action], isMac)}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between border-t border-line pt-3">
                <span className="font-mono text-[9px] text-secondary">
                  {savedAt ? `autosaved ${new Date(savedAt).toLocaleTimeString()}` : "autosave on"}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => {
                      setSettingsOpen(false);
                      void saveProjectFile(true);
                    }}
                    title="Store this timeline in the Templates library"
                  >
                    <FolderOpen size={12} /> Save as template
                  </button>
                <button
                  type="button"
                  className="btn btn-outline !text-danger"
                  onClick={() => {
                    void clearProject().then(() => {
                      clipsRef.current.forEach((c) => URL.revokeObjectURL(c.url));
                      dispatch({
                        type: "replaceCore",
                        core: { ...emptyCore(), aspect: core.aspect },
                      });
                      setSavedAt(0);
                      setSettingsOpen(false);
                      setNotice("Project cleared");
                    });
                  }}
                >
                  <Trash2 size={12} /> Clear project
                </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
