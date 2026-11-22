/**
 * Cutout & background tools.
 *
 * Everything here is plain, browser-side canvas work: chroma keying, spill
 * suppression, painted eraser strokes and feathered shape masks. The settings
 * are ordinary editor data, so applying or changing a cutout stays undoable and
 * the exact same routines run in the preview and in the canvas export path.
 */

export type MaskShape = "none" | "circle" | "rectangle" | "split" | "filmstrip" | "star";

export interface EraserPoint {
  x: number;
  y: number;
}

export interface EraserStroke {
  /** Points in normalised 0..1 source-image coordinates. */
  points: EraserPoint[];
  /** Radius as a fraction of the smaller image edge. */
  radius: number;
  soft: boolean;
  /** `erase` removes, `restore` paints the subject back in. */
  mode: "erase" | "restore";
}

export interface CutoutSettings {
  mode: "off" | "chroma" | "auto";
  /** Key colour as #rrggbb. */
  color: string;
  /** How aggressively near-key pixels are removed (0..1). */
  strength: number;
  /** Green/spill suppression on surviving edge pixels (0..1). */
  spill: number;
  /** Extra tolerance for dark shadow pixels around hair (0..1). */
  shadow: number;
  /** Softens the key edge (0..1). */
  feather: number;
  mask: MaskShape;
  maskFeather: number;
  invertMask?: boolean;
  strokes?: EraserStroke[];
}

export const DEFAULT_CUTOUT: CutoutSettings = {
  mode: "off",
  color: "#00b140",
  strength: 0.55,
  spill: 0.6,
  shadow: 0.2,
  feather: 0.35,
  mask: "none",
  maskFeather: 0.2,
  strokes: [],
};

export const MASKS: { id: MaskShape; label: string; hint: string }[] = [
  { id: "none", label: "None", hint: "No mask" },
  { id: "circle", label: "Circle", hint: "Circle / oval vignette" },
  { id: "rectangle", label: "Rect", hint: "Rounded rectangle" },
  { id: "split", label: "Split", hint: "Half-frame split screen" },
  { id: "filmstrip", label: "Film", hint: "Filmstrip frames" },
  { id: "star", label: "Star", hint: "Five-point star" },
];

export function normaliseCutout(value: CutoutSettings | undefined): CutoutSettings {
  return { ...DEFAULT_CUTOUT, ...(value ?? {}), strokes: value?.strokes ?? [] };
}

export function isCutoutActive(value: CutoutSettings | undefined): boolean {
  if (!value) return false;
  return (
    value.mode !== "off" ||
    value.mask !== "none" ||
    Boolean(value.strokes?.length)
  );
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const value = Number.parseInt(full.slice(0, 6), 16);
  if (!Number.isFinite(value)) return [0, 177, 64];
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const part = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

const scratch = new Map<string, HTMLCanvasElement>();

function canvasFor(key: string, w: number, h: number): HTMLCanvasElement {
  const width = Math.max(1, Math.round(w));
  const height = Math.max(1, Math.round(h));
  let canvas = scratch.get(key);
  if (!canvas) {
    canvas = document.createElement("canvas");
    scratch.set(key, canvas);
  }
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  return canvas;
}

/** Average colour of the four frame corners — a good estimate of a solid backdrop. */
export function detectBackgroundColor(source: CanvasImageSource, sw: number, sh: number): string {
  if (!sw || !sh) return DEFAULT_CUTOUT.color;
  const w = 64;
  const h = 64;
  const canvas = canvasFor("sample", w, h);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return DEFAULT_CUTOUT.color;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, sw, sh, 0, 0, w, h);
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, w, h).data;
  } catch {
    return DEFAULT_CUTOUT.color;
  }
  const samples: [number, number][] = [];
  const inset = 4;
  const step = 2;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const edgeX = x < inset || x >= w - inset;
      const edgeY = y < inset || y >= h - inset;
      if (edgeX || edgeY) samples.push([x, y]);
    }
  }
  let r = 0;
  let g = 0;
  let b = 0;
  for (const [x, y] of samples) {
    const i = (y * w + x) * 4;
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
  }
  const n = Math.max(1, samples.length);
  return rgbToHex(r / n, g / n, b / n);
}

/** Colour under a point on a canvas, used by the eyedropper. */
export function sampleCanvasColor(canvas: HTMLCanvasElement | null, x: number, y: number): string | null {
  if (!canvas || !canvas.width || !canvas.height) return null;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const px = Math.max(0, Math.min(canvas.width - 1, Math.round(x)));
  const py = Math.max(0, Math.min(canvas.height - 1, Math.round(y)));
  try {
    const [r, g, b] = ctx.getImageData(px, py, 1, 1).data;
    return rgbToHex(r, g, b);
  } catch {
    return null;
  }
}

function paintStroke(
  ctx: CanvasRenderingContext2D,
  stroke: EraserStroke,
  w: number,
  h: number,
  composite: "erase" | "mask" = "erase",
): void {
  const radius = Math.max(1, stroke.radius * Math.min(w, h));
  const opaque = composite === "erase" ? "rgba(0,0,0,1)" : "rgba(255,255,255,1)";
  const transparent = composite === "erase" ? "rgba(0,0,0,0)" : "rgba(255,255,255,0)";
  ctx.save();
  ctx.globalCompositeOperation = composite === "erase" ? "destination-out" : "source-over";
  const points = stroke.points;
  const draw = (p: EraserPoint) => {
    const cx = p.x * w;
    const cy = p.y * h;
    if (stroke.soft) {
      const gradient = ctx.createRadialGradient(cx, cy, radius * 0.15, cx, cy, radius);
      gradient.addColorStop(0, opaque);
      gradient.addColorStop(1, transparent);
      ctx.fillStyle = gradient;
    } else {
      ctx.fillStyle = composite === "erase" ? "#000" : "#fff";
    }
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  };
  if (points.length === 0) return draw({ x: 0.5, y: 0.5 });
  // Interpolate between pointer samples so fast strokes stay continuous.
  for (let i = 0; i < points.length; i++) {
    draw(points[i]);
    if (i > 0) {
      const a = points[i - 1];
      const b = points[i];
      const dist = Math.hypot((b.x - a.x) * w, (b.y - a.y) * h);
      const steps = Math.min(64, Math.floor(dist / Math.max(2, radius * 0.35)));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        draw({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
  }
  ctx.restore();
}

/** Trace a mask shape into the current path (in pixel coordinates). */
export function maskShapePath(
  ctx: CanvasRenderingContext2D,
  shape: MaskShape,
  w: number,
  h: number,
  invert = false,
): void {
  ctx.beginPath();
  const cx = w / 2;
  const cy = h / 2;
  switch (shape) {
    case "circle":
      ctx.ellipse(cx, cy, w * 0.44, h * 0.44, 0, 0, Math.PI * 2);
      break;
    case "rectangle": {
      const x = w * 0.08;
      const y = h * 0.08;
      const rw = w * 0.84;
      const rh = h * 0.84;
      const r = Math.min(w, h) * 0.06;
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + rw, y, x + rw, y + rh, r);
      ctx.arcTo(x + rw, y + rh, x, y + rh, r);
      ctx.arcTo(x, y + rh, x, y, r);
      ctx.arcTo(x, y, x + rw, y, r);
      ctx.closePath();
      break;
    }
    case "split":
      if (invert) ctx.rect(cx, 0, w / 2, h);
      else ctx.rect(0, 0, w / 2, h);
      break;
    case "filmstrip": {
      const bands = 3;
      const gap = h * 0.045;
      const band = (h - gap * (bands + 1)) / bands;
      for (let i = 0; i < bands; i++) {
        ctx.rect(0, gap + i * (band + gap), w, band);
      }
      break;
    }
    case "star": {
      const outer = Math.min(w, h) * 0.46;
      const inner = outer * 0.44;
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 === 0 ? outer : inner;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      break;
    }
    default:
      ctx.rect(0, 0, w, h);
  }
}

/**
 * Apply chroma key, spill suppression, painted strokes and a feathered mask to
 * a canvas that already contains the source image. Mutates that canvas.
 */
export function applyCutout(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  settings: CutoutSettings,
): void {
  const cutout = normaliseCutout(settings);
  const strokes = cutout.strokes ?? [];
  const restoring = strokes.filter((stroke) => stroke.mode === "restore");
  // A snapshot is needed so "restore" can put original pixels back instead of
  // simply painting a black hole underneath the erased area.
  let original: HTMLCanvasElement | null = null;
  if (restoring.length) {
    original = canvasFor("cutout-original", w, h);
    const octx = original.getContext("2d");
    if (octx) {
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.clearRect(0, 0, w, h);
      octx.drawImage(ctx.canvas, 0, 0);
    }
  }

  if (cutout.mode !== "off") {
    let image: ImageData;
    try {
      image = ctx.getImageData(0, 0, w, h);
    } catch {
      image = null as unknown as ImageData;
    }
    if (image) {
      const data = image.data;
      const [kr, kg, kb] = hexToRgb(cutout.color);
      const dominant: 0 | 1 | 2 = kr >= kg && kr >= kb ? 0 : kg >= kb ? 1 : 2;
      const threshold = 0.06 + cutout.strength * 0.46;
      const softness = 0.01 + cutout.feather * 0.16;
      const spill = Math.max(0, Math.min(1, cutout.spill));
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const dr = (r - kr) / 255;
        const dg = (g - kg) / 255;
        const db = (b - kb) / 255;
        let distance = Math.sqrt(dr * dr + dg * dg + db * db) / Math.sqrt(3);
        const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        // Dark green/magenta fringe around hair needs a little more tolerance.
        if (luma < 0.4) distance -= (0.4 - luma) * cutout.shadow * 0.55;
        const lo = Math.max(0, threshold - softness);
        const hi = threshold + softness;
        if (distance <= lo) {
          data[i + 3] = 0;
          continue;
        }
        if (distance < hi) data[i + 3] = Math.round(255 * ((distance - lo) / (hi - lo)));

        // Suppress colour spill on surviving edge pixels.
        if (spill > 0 && distance < hi * 2.2) {
          const other1 = dominant === 0 ? data[i + 1] : dominant === 1 ? data[i] : data[i];
          const other2 = dominant === 0 ? data[i + 2] : dominant === 1 ? data[i + 2] : data[i + 1];
          const channel = dominant === 0 ? 0 : dominant === 1 ? 1 : 2;
          const maxOther = Math.max(other1, other2);
          if (data[i + channel] > maxOther) {
            data[i + channel] = Math.round(maxOther + (data[i + channel] - maxOther) * (1 - spill));
          }
        }
      }
      ctx.putImageData(image, 0, 0);
    }
  }

  for (const stroke of strokes) {
    if (stroke.mode !== "restore") paintStroke(ctx, stroke, w, h);
  }

  if (restoring.length && original) {
    const maskCanvas = canvasFor("cutout-restore-mask", w, h);
    const restored = canvasFor("cutout-restored", w, h);
    for (const stroke of restoring) {
      const mctx = maskCanvas.getContext("2d");
      const rctx = restored.getContext("2d");
      if (!mctx || !rctx) continue;
      mctx.setTransform(1, 0, 0, 1, 0, 0);
      mctx.clearRect(0, 0, w, h);
      paintStroke(mctx, stroke, w, h, "mask");
      rctx.setTransform(1, 0, 0, 1, 0, 0);
      rctx.globalCompositeOperation = "source-over";
      rctx.clearRect(0, 0, w, h);
      rctx.drawImage(original, 0, 0);
      rctx.globalCompositeOperation = "destination-in";
      rctx.drawImage(maskCanvas, 0, 0);
      rctx.globalCompositeOperation = "source-over";
      ctx.save();
      ctx.globalCompositeOperation = "destination-over";
      ctx.drawImage(restored, 0, 0);
      ctx.restore();
    }
  }

  if (cutout.mask !== "none") {
    const maskCanvas = canvasFor("mask", w, h);
    const mctx = maskCanvas.getContext("2d");
    if (mctx) {
      mctx.setTransform(1, 0, 0, 1, 0, 0);
      mctx.clearRect(0, 0, w, h);
      mctx.filter = `blur(${(0.004 + cutout.maskFeather * 0.045) * Math.min(w, h)}px)`;
      mctx.fillStyle = "#fff";
      maskShapePath(mctx, cutout.mask, w, h, Boolean(cutout.invertMask));
      mctx.fill("nonzero");
      mctx.filter = "none";
      ctx.save();
      ctx.globalCompositeOperation = "destination-in";
      ctx.drawImage(maskCanvas, 0, 0);
      ctx.restore();
    }
  }
}
