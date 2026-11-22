/**
 * Manual colour grading: tonal colour wheels, exposure/contrast/temperature,
 * HSL channel controls and a vignette. Like the cutout tools these are plain
 * data plus a deterministic canvas pass, so preview and export match.
 */

export type HueChannel = "red" | "yellow" | "green" | "cyan" | "blue" | "magenta";

export const HUE_CHANNELS: HueChannel[] = ["red", "yellow", "green", "cyan", "blue", "magenta"];

export type WheelName = "shadows" | "midtones" | "highlights";

export interface ColorGrade {
  /** -1..1 → brightness multiplier. */
  exposure: number;
  /** -1..1 → contrast multiplier. */
  contrast: number;
  /** -1..1 → saturation multiplier. */
  saturation: number;
  /** -1..1 → warm/cool. */
  temperature: number;
  /** -1..1 → magenta/green. */
  tint: number;
  /** -1..1 → lift/lower bright tones. */
  highlights: number;
  /** -1..1 → lift/lower dark tones. */
  shadows: number;
  /** 0..1 → darken frame edges. */
  vignette: number;
  hue: Record<HueChannel, number>;
  sat: Record<HueChannel, number>;
  light: Record<HueChannel, number>;
  /** x: green↔magenta, y: yellow↔blue, each -1..1. */
  wheels: Record<WheelName, [number, number]>;
}

const emptyChannels = (value = 0): Record<HueChannel, number> => ({
  red: value,
  yellow: value,
  green: value,
  cyan: value,
  blue: value,
  magenta: value,
});

export const DEFAULT_COLOR_GRADE: ColorGrade = {
  exposure: 0,
  contrast: 0,
  saturation: 0,
  temperature: 0,
  tint: 0,
  highlights: 0,
  shadows: 0,
  vignette: 0,
  hue: emptyChannels(),
  sat: emptyChannels(),
  light: emptyChannels(),
  wheels: { shadows: [0, 0], midtones: [0, 0], highlights: [0, 0] },
};

export function normaliseGrade(value: ColorGrade | undefined): ColorGrade {
  if (!value) return DEFAULT_COLOR_GRADE;
  return {
    ...DEFAULT_COLOR_GRADE,
    ...value,
    hue: { ...DEFAULT_COLOR_GRADE.hue, ...(value.hue ?? {}) },
    sat: { ...DEFAULT_COLOR_GRADE.sat, ...(value.sat ?? {}) },
    light: { ...DEFAULT_COLOR_GRADE.light, ...(value.light ?? {}) },
    wheels: { ...DEFAULT_COLOR_GRADE.wheels, ...(value.wheels ?? {}) },
  };
}

export function isGradeActive(value: ColorGrade | undefined): boolean {
  if (!value) return false;
  const base = ["exposure", "contrast", "saturation", "temperature", "tint", "highlights", "shadows", "vignette"] as const;
  if (base.some((key) => Math.abs(value[key] ?? 0) > 0.001)) return true;
  for (const channel of HUE_CHANNELS) {
    if (
      Math.abs(value.hue?.[channel] ?? 0) > 0.5 ||
      Math.abs(value.sat?.[channel] ?? 0) > 0.001 ||
      Math.abs(value.light?.[channel] ?? 0) > 0.001
    ) return true;
  }
  return (Object.keys(value.wheels ?? {}) as WheelName[]).some(
    (wheel) => Math.abs(value.wheels[wheel][0]) > 0.01 || Math.abs(value.wheels[wheel][1]) > 0.01,
  );
}

/** Cheap CSS approximation used for the live filter string; the exact grade is applied per pixel. */
export function gradeCss(value: ColorGrade | undefined): string {
  if (!value || !isGradeActive(value)) return "";
  return [
    value.exposure ? `brightness(${(1 + value.exposure).toFixed(3)})` : "",
    value.contrast ? `contrast(${(1 + value.contrast).toFixed(3)})` : "",
    value.saturation ? `saturate(${(1 + value.saturation).toFixed(3)})` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 1e-6) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return [h, s, l];
}

function hue2rgb(p: number, q: number, t: number): number {
  let x = t;
  if (x < 0) x += 1;
  if (x > 1) x -= 1;
  if (x < 1 / 6) return p + (q - p) * 6 * x;
  if (x < 1 / 2) return q;
  if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s < 1e-6) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue2rgb(p, q, h + 1 / 3) * 255, hue2rgb(p, q, h) * 255, hue2rgb(p, q, h - 1 / 3) * 255];
}

const CHANNEL_INDEX: Record<HueChannel, number> = {
  red: 0,
  yellow: 1,
  green: 2,
  cyan: 3,
  blue: 4,
  magenta: 5,
};

/** Apply the full grade to a canvas in place. */
export function applyColorGrade(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  value: ColorGrade | undefined,
): void {
  const grade = normaliseGrade(value);
  if (!isGradeActive(grade)) return;
  let image: ImageData;
  try {
    image = ctx.getImageData(0, 0, w, h);
  } catch {
    return;
  }
  const data = image.data;
  const cx = w / 2;
  const cy = h / 2;
  const maxRadius = Math.hypot(cx, cy) || 1;
  const hasHsl = HUE_CHANNELS.some(
    (c) => grade.hue[c] || grade.sat[c] || grade.light[c],
  );

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] === 0) continue;
      let r = data[i];
      let g = data[i + 1];
      let b = data[i + 2];
      let luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

      // Three-way colour wheels, weighted by the tonal range of the pixel.
      const wShadow = Math.pow(1 - luma, 2);
      const wHigh = luma * luma;
      const wMid = Math.max(0, 1 - Math.abs(luma - 0.5) * 2);
      const total = wShadow + wMid + wHigh || 1;
      let balanceR = 0;
      let balanceG = 0;
      let balanceB = 0;
      for (const wheel of ["shadows", "midtones", "highlights"] as const) {
        const [wx, wy] = grade.wheels[wheel];
        const weight = wheel === "shadows" ? wShadow : wheel === "midtones" ? wMid : wHigh;
        // x<0 green, x>0 magenta; y<0 yellow, y>0 blue.
        balanceR += weight * (wx * 26 - wy * 6);
        balanceG += weight * (-wx * 26 - wy * 12);
        balanceB += weight * (wy * 30);
      }
      r += balanceR / total;
      g += balanceG / total;
      b += balanceB / total;

      r += grade.temperature * 28;
      b -= grade.temperature * 28;
      g += grade.tint * 18;
      r -= grade.tint * 7;
      b -= grade.tint * 7;

      // Tonal lift: shadows/highlights move pixels toward their target level.
      if (grade.shadows && luma < 0.6) {
        const amount = grade.shadows * 70 * (1 - luma / 0.6);
        r += amount;
        g += amount;
        b += amount;
      }
      if (grade.highlights && luma > 0.4) {
        const amount = grade.highlights * 70 * ((luma - 0.4) / 0.6);
        r += amount;
        g += amount;
        b += amount;
      }

      if (hasHsl) {
        const [h, s, l] = rgbToHsl(
          Math.max(0, Math.min(255, r)),
          Math.max(0, Math.min(255, g)),
          Math.max(0, Math.min(255, b)),
        );
        const channel = HUE_CHANNELS.reduce<HueChannel>((best, candidate) => {
          const target = CHANNEL_INDEX[candidate] / 6;
          let d = Math.abs(h - target);
          d = Math.min(d, 1 - d);
          const bestTarget = CHANNEL_INDEX[best] / 6;
          let bestD = Math.abs(h - bestTarget);
          bestD = Math.min(bestD, 1 - bestD);
          return d < bestD ? candidate : best;
        }, "red");
        const nh = (h + grade.hue[channel] / 360 + 1) % 1;
        const ns = Math.max(0, Math.min(1, s * (1 + grade.sat[channel])));
        const nl = Math.max(0, Math.min(1, l + grade.light[channel] * 0.35));
        [r, g, b] = hslToRgb(nh, ns, nl);
        luma = nl;
      }

      if (grade.vignette > 0) {
        const dist = Math.hypot(x - cx, y - cy) / maxRadius;
        const falloff = Math.max(0, Math.min(1, (dist - 0.35) / 0.65));
        const factor = 1 - grade.vignette * falloff * falloff;
        r *= factor;
        g *= factor;
        b *= factor;
      }

      data[i] = Math.max(0, Math.min(255, r));
      data[i + 1] = Math.max(0, Math.min(255, g));
      data[i + 2] = Math.max(0, Math.min(255, b));
    }
  }
  ctx.putImageData(image, 0, 0);
}
