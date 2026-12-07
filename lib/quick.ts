export type QKind = "video" | "image" | "audio";

export interface QClip {
  id: string;
  name: string;
  kind: QKind;
  url: string;
  duration: number;
  width: number;
  height: number;
  size: number;
  thumb?: string;
  /** Real waveform peaks (0..1), decoded from the file when it is imported. */
  peaks?: number[];
  /**
   * Short plain-language description of the clip's contents, written by the
   * user's own provider key from the AI Media panel (or edited by hand). It is
   * metadata, not media: it persists in storage, project files and the
   * assistant's media inventory so the planner can reason about what a clip
   * actually shows. Never set automatically.
   */
  description?: string;
  /**
   * Plain-language shot sheet written by the link importer: the clip's own
   * shot boundaries, the cut points, and (with a vision key) what each sampled
   * frame shows. The assistant reads it to cut where the original editor cut
   * and to avoid splitting a shot mid-action. Metadata, like `description`.
   */
  shotSheet?: string;
}

/** Optional per-clip adjustments. Defaults keep the original cut untouched. */
export interface SegmentFX {
  x?: number;
  y?: number;
  scale?: number;
  rotation?: number;
  opacity?: number;
  volume?: number;
  fadeIn?: number;
  fadeOut?: number;
  filter?: import("@/lib/editor/presets").FilterPreset;
  speed?: number;
  crop?: number;
  /** Colour adjustments that can be animated independently of presets. */
  brightness?: number;
  contrast?: number;
  saturation?: number;
  blur?: number;
  /** CSS compositing mode against the layers underneath. */
  blend?: import("@/lib/editor/effects").BlendMode;
  /** Stackable effects, applied in array order. */
  effects?: import("@/lib/editor/effects").ClipEffect[];
  /** Editing flags shared by clips, links and groups. */
  locked?: boolean;
  linkId?: string;
  groupId?: string;
  reverse?: boolean;
  loop?: boolean;
  speedRamp?: { start: number; end: number };
  /** Named speed-curve shape used by the ramp (linear + two eased presets). */
  rampCurve?: "montage" | "hero" | "bullet";
  /** Hold the first frame of the cut for its whole duration. */
  freeze?: boolean;
  /** Chroma key / brush removal / shape mask applied to this clip. */
  cutout?: import("./editor/cutout").CutoutSettings;
  /** Manual colour grade applied after the filter and effects stack. */
  grade?: import("./editor/color").ColorGrade;
  /** Subject-aware crop to the project's aspect ratio. */
  reframe?: import("./editor/frameTools").ReframeSettings;
  /** Motion-based shake reduction for video clips. */
  stabilize?: import("./editor/frameTools").StabilizeSettings;
}

export interface QSegment {
  id: string;
  clipId: string;
  in: number;
  out: number;
  fx?: SegmentFX;
}

/** Groups shown in the canvas-size picker. */
export type CanvasCategory = "video" | "youtube" | "mobile" | "cover" | "custom";

export interface CanvasPreset {
  id: string;
  label: string;
  category: CanvasCategory;
  w: number;
  h: number;
  hint?: string;
}

export const CANVAS_CATEGORIES: { id: CanvasCategory; label: string }[] = [
  { id: "video", label: "Video" },
  { id: "youtube", label: "YouTube" },
  { id: "mobile", label: "Mobile" },
  { id: "cover", label: "Covers" },
  { id: "custom", label: "Custom" },
];

/**
 * Canvas sizes available in the editor. `id` is persisted as `EditorCore.aspect`,
 * so these are stable identifiers rather than display labels.
 */
export const CANVAS_PRESETS = [
  // Video editing
  { id: "16:9", label: "HD widescreen", category: "video", w: 1280, h: 720, hint: "Standard 16:9" },
  { id: "1:1", label: "Square", category: "video", w: 1080, h: 1080, hint: "Standard 1:1" },
  { id: "9:16", label: "Portrait", category: "video", w: 720, h: 1280, hint: "Standard 9:16" },
  { id: "4:3", label: "Classic 4:3", category: "video", w: 1440, h: 1080, hint: "Classic frame" },
  { id: "21:9", label: "Ultrawide", category: "video", w: 2560, h: 1080, hint: "Cinematic 21:9" },

  // YouTube
  { id: "yt-1080p", label: "Full HD", category: "youtube", w: 1920, h: 1080, hint: "1080p upload" },
  { id: "yt-4k", label: "4K Ultra HD", category: "youtube", w: 3840, h: 2160, hint: "2160p upload" },
  { id: "yt-shorts", label: "Shorts", category: "youtube", w: 1080, h: 1920, hint: "Vertical 9:16" },

  // Mobile & social
  { id: "ig-post", label: "Instagram post", category: "mobile", w: 1080, h: 1080, hint: "Square feed" },
  { id: "ig-story", label: "Instagram story", category: "mobile", w: 1080, h: 1920, hint: "Vertical story" },
  { id: "tiktok", label: "TikTok", category: "mobile", w: 1080, h: 1920, hint: "For You feed" },
  { id: "snapchat", label: "Snapchat", category: "mobile", w: 1080, h: 1920, hint: "Vertical snap" },
  { id: "x-post", label: "X / Twitter", category: "mobile", w: 1280, h: 720, hint: "Landscape post" },

  // Covers & thumbnails
  { id: "yt-thumb", label: "YouTube thumbnail", category: "cover", w: 1280, h: 720, hint: "Video thumbnail" },
  { id: "album-cover", label: "Album art", category: "cover", w: 1400, h: 1400, hint: "Square cover" },
  { id: "podcast-cover", label: "Podcast cover", category: "cover", w: 3000, h: 3000, hint: "Square artwork" },
  { id: "book-cover", label: "Book cover", category: "cover", w: 1600, h: 2400, hint: "2:3 portrait" },
  { id: "fb-cover", label: "Facebook cover", category: "cover", w: 1640, h: 924, hint: "Timeline banner" },
  { id: "x-header", label: "X header", category: "cover", w: 1500, h: 500, hint: "Profile banner" },
  { id: "linkedin-cover", label: "LinkedIn cover", category: "cover", w: 1584, h: 396, hint: "Profile banner" },

  // Custom
  { id: "custom", label: "Custom size", category: "custom", w: 1920, h: 1080, hint: "Set width and height" },
] as const satisfies readonly CanvasPreset[];

export type CanvasId = (typeof CANVAS_PRESETS)[number]["id"];
export const CANVAS_PRESET_IDS = CANVAS_PRESETS.map((preset) => preset.id) as CanvasId[];

/** Fast lookup used by the renderer and exporter. */
export const ASPECTS = Object.fromEntries(
  CANVAS_PRESETS.map((preset) => [preset.id, { w: preset.w, h: preset.h }]),
) as Record<CanvasId, { w: number; h: number }>;

export type QAspect = CanvasId;

export const CUSTOM_CANVAS = { w: 1920, h: 1080 };
export const MIN_CANVAS_EDGE = 64;
export const MAX_CANVAS_EDGE = 7680;

const clampCanvasEdge = (value: number | undefined, fallback: number): number =>
  Number.isFinite(value)
    ? Math.round(Math.min(MAX_CANVAS_EDGE, Math.max(MIN_CANVAS_EDGE, value as number)))
    : fallback;

/** Metadata (label, group, hint) for an aspect id, with a safe fallback. */
export function canvasPreset(aspect: QAspect): CanvasPreset {
  return CANVAS_PRESETS.find((preset) => preset.id === aspect) ?? CANVAS_PRESETS[0];
}

/** Resolve the frame size, including user-defined custom dimensions. */
export function canvasSize(
  aspect: QAspect,
  customWidth?: number,
  customHeight?: number,
): { w: number; h: number } {
  if (aspect === "custom") {
    return {
      w: clampCanvasEdge(customWidth, CUSTOM_CANVAS.w),
      h: clampCanvasEdge(customHeight, CUSTOM_CANVAS.h),
    };
  }
  return ASPECTS[aspect] ?? ASPECTS["16:9"];
}

/** Reduced ratio for display (e.g. 1920×1080 → "16:9"). */
export function canvasRatio(w: number, h: number): string {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const divisor = gcd(Math.round(w), Math.round(h)) || 1;
  return `${Math.round(w) / divisor}:${Math.round(h) / divisor}`;
}

export interface TimelineItem {
  index: number;
  seg: QSegment;
  clip: QClip;
  start: number;
  end: number;
  duration: number;
}

export function uid(prefix = "id"): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function clipMap(clips: QClip[]): Map<string, QClip> {
  return new Map(clips.map((c) => [c.id, c]));
}

export function totalDuration(
  segments: QSegment[],
  clips: Map<string, QClip>,
): number {
  let total = 0;
  for (const seg of segments) {
    const clip = clips.get(seg.clipId);
    if (clip) total += Math.max(0, seg.out - seg.in) / (seg.fx?.speed ?? 1);
  }
  return total;
}

export function buildTimeline(
  segments: QSegment[],
  clips: Map<string, QClip>,
): TimelineItem[] {
  const items: TimelineItem[] = [];
  let start = 0;
  segments.forEach((seg, index) => {
    const clip = clips.get(seg.clipId);
    if (!clip) return;
    const duration = Math.max(0, seg.out - seg.in) / (seg.fx?.speed ?? 1);
    items.push({ index, seg, clip, start, end: start + duration, duration });
    start += duration;
  });
  return items;
}

export function itemAt(
  items: TimelineItem[],
  t: number,
): TimelineItem | null {
  if (items.length === 0) return null;
  for (const item of items) {
    if (t >= item.start && t < item.end) return item;
  }
  return null;
}

export function fmtTime(t: number): string {
  const safe = Math.max(0, t);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const d = Math.floor((safe % 1) * 10);
  return `${m}:${String(s).padStart(2, "0")}.${d}`;
}

export function drawCover(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): void {
  if (!sw || !sh) return;
  const scale = Math.max(dw / sw, dh / sh);
  const w = sw * scale;
  const h = sh * scale;
  ctx.drawImage(source, (dw - w) / 2, (dh - h) / 2, w, h);
}

export function drawAudioPlaceholder(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  label: string,
  t: number,
): void {
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#16191e");
  g.addColorStop(1, "#0a0b0d");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  const bars = 42;
  const gap = w / bars;
  ctx.fillStyle = "rgba(216,255,74,0.55)";
  for (let i = 0; i < bars; i++) {
    const wave =
      Math.abs(Math.sin(i * 0.55 + t * 2.1)) * 0.5 +
      Math.abs(Math.cos(i * 0.21 - t * 1.3)) * 0.5;
    const bh = Math.max(4, wave * h * 0.28);
    ctx.fillRect(i * gap + gap * 0.22, (h - bh) / 2, gap * 0.5, bh);
  }

  ctx.fillStyle = "rgba(242,243,244,0.85)";
  ctx.font = `600 ${Math.round(w * 0.028)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.fillText(label.slice(0, 32), w / 2, h * 0.78);
}

export function pickMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const options = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm;codecs=vp9",
    "video/webm",
  ];
  for (const type of options) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return "";
}

export function measureClip(
  file: File,
  url: string,
  kind: QKind,
): Promise<Pick<QClip, "duration" | "width" | "height" | "thumb">> {
  if (kind === "image") {
    return new Promise((resolve) => {
      let settled = false;
      let timer = 0;
      const finish = (value: Pick<QClip, "duration" | "width" | "height" | "thumb">) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(value);
      };
      const fallback = { duration: 5, width: 1920, height: 1080 };
      timer = window.setTimeout(() => finish(fallback), 8000);
      const img = new Image();
      img.onload = () =>
        finish({
          duration: 5,
          width: img.naturalWidth || 1920,
          height: img.naturalHeight || 1080,
          thumb: url,
        });
      img.onerror = () => finish(fallback);
      img.src = url;
    });
  }

  return new Promise((resolve) => {
    let settled = false;
    let timer = 0;
    const fallback = { duration: 10, width: 1920, height: 1080 };
    const finish = (value: Pick<QClip, "duration" | "width" | "height">) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(value);
    };
    // Some codecs never fire an error event; never leave an import spinning.
    timer = window.setTimeout(() => finish(fallback), 8000);
    const el = document.createElement(kind === "video" ? "video" : "audio");
    el.preload = "metadata";
    el.onloadedmetadata = () => {
      const v = el as HTMLVideoElement;
      finish({
        duration: Number.isFinite(el.duration) ? el.duration : 10,
        width: v.videoWidth || 1920,
        height: v.videoHeight || 1080,
      });
    };
    el.onerror = () => finish(fallback);
    el.src = url;
  });
}

export function videoThumb(url: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    v.playsInline = true;
    let settled = false;
    let timer = 0;
    const done = (value?: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      v.removeAttribute("src");
      v.load();
      resolve(value);
    };
    timer = window.setTimeout(() => done(), 6000);
    v.onloadeddata = () => {
      try {
        v.currentTime = Math.min(0.1, (v.duration || 1) / 2);
      } catch {
        done();
      }
    };
    v.onseeked = () => {
      try {
        const c = document.createElement("canvas");
        c.width = 160;
        c.height = 90;
        const ctx = c.getContext("2d");
        if (!ctx) return done();
        drawCover(ctx, v, v.videoWidth || 16, v.videoHeight || 9, 160, 90);
        done(c.toDataURL("image/jpeg", 0.7));
      } catch {
        done();
      }
    };
    v.onerror = () => done();
    v.src = url;
  });
}

/** Decode an imported audio file into real waveform peaks (best effort). */
export async function audioPeaks(file: File): Promise<number[] | undefined> {
  try {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return undefined;
    const ctx = new Ctor();
    const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
    const channel = buffer.getChannelData(0);
    const buckets = 240;
    const step = Math.max(1, Math.floor(channel.length / buckets));
    const peaks: number[] = [];
    for (let i = 0; i < buckets; i++) {
      let max = 0;
      const from = i * step;
      const to = Math.min(channel.length, from + step);
      for (let j = from; j < to; j += 4) max = Math.max(max, Math.abs(channel[j]));
      peaks.push(Math.min(1, max));
    }
    void ctx.close();
    return peaks;
  } catch {
    return undefined;
  }
}

export function waitForSeek(el: HTMLMediaElement, time: number): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      el.removeEventListener("seeked", finish);
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, 4000);
    el.addEventListener("seeked", finish);
    try {
      el.currentTime = time;
    } catch {
      finish();
    }
  });
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
