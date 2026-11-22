import type { EditorElement } from "./types";
import { elementEnvelope, mediaBoxSize, textFont, wrapLines } from "./render";

/** Visual bounds of an element in frame pixels, before CSS transforms are applied. */
export interface ElementBox {
  cx: number;
  cy: number;
  width: number;
  height: number;
  scale: number;
  rotation: number;
}

/**
 * Mirrors `drawElement` so the selection outline, hit testing and the rendered
 * pixels all agree on where an element actually is.
 */
export function elementBox(
  ctx: CanvasRenderingContext2D,
  el: EditorElement,
  time: number,
  w: number,
  h: number,
  clipSize?: { width: number; height: number },
): ElementBox | null {
  if (time < el.start || time >= el.start + el.duration) return null;
  const env = elementEnvelope(el, Math.max(0, time - el.start));
  const isMedia = (el.kind === "video" || el.kind === "image") && Boolean(el.clipId);

  let width: number;
  let height: number;
  let cx = (el.x + env.dx) * w;
  if (isMedia) {
    const size = clipSize && clipSize.width > 0 && clipSize.height > 0
      ? mediaBoxSize(clipSize.width, clipSize.height, w, h)
      : { width: w * 0.36, height: h * 0.36 };
    width = size.width;
    height = size.height;
  } else {
    const size = Math.max(1, Math.round((el.fontSize ?? 0.08) * h));
    const maxWidth = w * 0.82;
    ctx.save();
    ctx.font = textFont(el, h);
    const lines = wrapLines(ctx, el.text ?? el.label, maxWidth);
    const measured = Math.max(size, ...lines.map((line) => ctx.measureText(line).width));
    ctx.restore();
    const padX = el.background ? size * 0.72 : 0;
    width = Math.min(maxWidth, Math.max(size, measured + padX));
    height = lines.length * size * 1.22 + (el.background ? size * 0.48 : 0);
    // Text is laid out from an edge when left/right aligned; shift the box with it.
    if (el.align === "left" || el.align === "right") {
      cx += (el.align === "left" ? -1 : 1) * (maxWidth - width) / 2;
    }
  }

  return {
    cx,
    cy: (el.y + env.dy) * h,
    width,
    height,
    scale: Math.max(0.01, el.scale * env.scale),
    rotation: el.rotation ?? 0,
  };
}

/** Whether a frame-space point falls inside a transformed element box. */
export function hitElement(box: ElementBox, x: number, y: number, pad = 8): boolean {
  const dx = x - box.cx;
  const dy = y - box.cy;
  const rad = (box.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const lx = (dx * cos + dy * sin) / box.scale;
  const ly = (-dx * sin + dy * cos) / box.scale;
  return (
    Math.abs(lx) <= box.width / 2 + pad / box.scale &&
    Math.abs(ly) <= box.height / 2 + pad / box.scale
  );
}

/** Topmost visible element under a point, in paint order. */
export function elementAtPoint(
  ctx: CanvasRenderingContext2D,
  elements: EditorElement[],
  time: number,
  w: number,
  h: number,
  x: number,
  y: number,
  clips?: Map<string, { width: number; height: number }>,
): EditorElement | null {
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i];
    const box = elementBox(ctx, el, time, w, h, el.clipId ? clips?.get(el.clipId) : undefined);
    if (box && hitElement(box, x, y)) return el;
  }
  return null;
}
