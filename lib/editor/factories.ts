import { uid } from "@/lib/quick";
import type { AudioLayer, EditorElement } from "./types";

export function makeTextElement(
  text: string,
  start: number,
  variant: "title" | "subtitle" | "lower" | "caption" = "title",
): EditorElement {
  const common = {
    id: uid("el"),
    start: Math.max(0, start),
    duration: 3,
    scale: 1,
    opacity: 1,
    rotation: 0,
    animation: "fade" as const,
    filter: "none" as const,
    text,
    bold: variant === "title",
    background: variant === "caption" || variant === "lower",
  };
  if (variant === "title") {
    return { ...common, kind: "text", label: "Title", x: 0.5, y: 0.42, fontSize: 0.1, color: "#ffffff", align: "center", font: "sans" };
  }
  if (variant === "subtitle") {
    return { ...common, kind: "text", label: "Subtitle", x: 0.5, y: 0.78, fontSize: 0.055, color: "#ffffff", align: "center", font: "sans" };
  }
  if (variant === "lower") {
    return { ...common, kind: "text", label: "Lower third", x: 0.24, y: 0.78, fontSize: 0.055, color: "#ffffff", align: "left", font: "sans" };
  }
  return { ...common, kind: "caption", label: "Caption", x: 0.5, y: 0.86, fontSize: 0.05, color: "#ffffff", align: "center", font: "sans", duration: 2.5 };
}

export function makeStickerElement(glyph: string, start: number): EditorElement {
  return {
    id: uid("el"),
    kind: "sticker",
    label: `Sticker ${glyph}`,
    text: glyph,
    start: Math.max(0, start),
    duration: 2.5,
    x: 0.5,
    y: 0.5,
    scale: 1,
    opacity: 1,
    rotation: 0,
    animation: "zoom",
    filter: "none",
    fontSize: 0.16,
    color: "#ffffff",
    align: "center",
    bold: true,
  };
}

export function makeAudioLayer(
  clipId: string,
  start: number,
  duration: number,
  lane: number = 1,
): AudioLayer {
  return {
    id: uid("audio"),
    clipId,
    start: Math.max(0, start),
    duration: Math.max(0.2, duration),
    sourceIn: 0,
    volume: 0.8,
    fadeIn: 0.2,
    fadeOut: 0.4,
    lane,
  };
}
