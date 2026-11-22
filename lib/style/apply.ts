import { MIN_CLIP } from "@/lib/editor/constants";
import { makeStickerElement, makeTextElement } from "@/lib/editor/factories";
import type { EditorCore, EditorElement } from "@/lib/editor/types";
import type { QSegment, SegmentFX } from "@/lib/quick";
import { uid } from "@/lib/quick";
import type { StyleRecipe } from "./types";

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);

export interface StyleApplyResult {
  core: EditorCore;
  steps: string[];
}

/**
 * One style recipe → ordinary editor state. The result goes through the same
 * `replaceCore` action as manual edits, so a whole style rebuild is one undo.
 */
export function applyStyle(
  recipe: StyleRecipe,
  core: EditorCore,
  topic: string | null,
): StyleApplyResult | null {
  const pool = core.clips.filter((clip) => clip.kind !== "audio" && clip.duration > MIN_CLIP);
  if (pool.length === 0) return null;

  const available = pool.reduce((sum, clip) => sum + clip.duration, 0);
  const pattern = recipe.shots.lengths;
  const patternAvg = pattern.reduce((sum, n) => sum + n, 0) / Math.max(1, pattern.length);
  const shotCount = clamp(Math.round((available * 0.92) / patternAvg), 4, 48);
  const raw = Array.from({ length: shotCount }, (_, i) => pattern[i % pattern.length]);
  const rawSum = raw.reduce((sum, n) => sum + n, 0) || 1;
  const scale = (available * 0.92) / rawSum;

  const segments: QSegment[] = [];
  const windows: { start: number; duration: number }[] = [];
  let cursor = 0;

  for (let i = 0; i < shotCount; i += 1) {
    const clip = pool[i % pool.length];
    const frac = Math.abs(Math.sin((i + 1) * 12.9898) * 43758.5453) % 1;
    const jitter = 1 + (frac * 2 - 1) * recipe.shots.jitter;
    const wanted = clamp(raw[i] * scale * jitter, 0.35, Math.max(0.35, clip.duration / recipe.speed));
    const span = clamp(wanted * recipe.speed, MIN_CLIP, clip.duration);
    const maxIn = Math.max(0, clip.duration - span);
    const inPoint = maxIn > 0 ? (i * 0.381966) % maxIn : 0;

    const fx: SegmentFX = {};
    if (recipe.grade !== "none") fx.filter = recipe.grade;
    if (recipe.speed !== 1) fx.speed = recipe.speed;
    if (recipe.punchIn > 1 && i % 3 === 1) fx.scale = recipe.punchIn;
    if (recipe.cut !== "hard" && i > 0) {
      const length = recipe.cut === "fade" ? 0.22 : 0.15;
      fx.fadeIn = length;
      const previous = segments[segments.length - 1];
      if (previous) {
        previous.fx = { ...previous.fx, fadeOut: length };
      }
    }

    segments.push({
      id: uid("seg"),
      clipId: clip.id,
      in: inPoint,
      out: inPoint + span,
      fx,
    });
    const duration = span / recipe.speed;
    windows.push({ start: cursor, duration });
    cursor += duration;
  }

  const elements: EditorElement[] = [];

  if (recipe.captions.style !== "none" && recipe.captions.lines.length) {
    for (let i = 0; i < segments.length; i += 1) {
      const window = windows[i];
      if (window.duration < 0.5) continue;
      const line = recipe.captions.lines[i % recipe.captions.lines.length];
      const isDiscord = recipe.captions.style === "discord";
      const user = recipe.captions.usernames[i % Math.max(1, recipe.captions.usernames.length)];
      const text = isDiscord && user ? `@${user}\n${line}` : line;
      const element = makeTextElement(text, window.start, "caption");
      elements.push({
        ...element,
        label: isDiscord && user ? `Discord · @${user}` : `${recipe.name} caption ${i + 1}`,
        text,
        duration: Math.min(window.duration - 0.05, isDiscord ? 3.2 : 2.6),
        x: recipe.captions.style === "bold" || recipe.captions.position === "center" ? 0.5 : 0.55,
        y: recipe.captions.position === "center" ? 0.52 : isDiscord ? 0.76 : 0.85,
        fontSize: isDiscord ? 0.042 : recipe.captions.style === "minimal" ? 0.04 : 0.058,
        color: isDiscord ? recipe.palette[i % Math.max(1, recipe.palette.length)] || "#ffffff" : "#ffffff",
        align: recipe.captions.style === "bold" || recipe.captions.position === "center" ? "center" : "left",
        background: recipe.captions.style !== "minimal",
        bold: recipe.captions.style !== "minimal",
        animation: isDiscord ? "slide" : "fade",
        filter: "none",
      });
    }
  }

  if (recipe.reactions.length) {
    for (let i = 3; i < segments.length; i += 4) {
      const window = windows[i];
      const glyph = recipe.reactions[Math.floor(i / 4) % recipe.reactions.length];
      const pop = makeStickerElement(glyph, window.start + window.duration * 0.3);
      elements.push({
        ...pop,
        label: `Reaction ${glyph}`,
        duration: Math.min(0.9, Math.max(0.4, window.duration * 0.55)),
        x: 0.72,
        y: i % 8 === 3 ? 0.32 : 0.46,
        fontSize: 0.1,
        color: recipe.palette[i % Math.max(1, recipe.palette.length)] || "#ffffff",
      });
    }
  }

  if (topic) {
    const title = makeTextElement(
      recipe.captions.style === "discord" ? `POV: ${topic}` : topic,
      0,
      "title",
    );
    elements.push({
      ...title,
      label: "Style hook",
      duration: Math.min(2, Math.max(0.6, cursor)),
      y: 0.3,
      fontSize: 0.07,
      background: true,
      animation: "fade",
    });
  }

  const total = windows.reduce((sum, w) => sum + w.duration, 0);
  const avg = segments.length ? total / segments.length : 0;
  const steps = [
    `Decoded ${recipe.name}`,
    `${segments.length} ${recipe.cut} cuts · ${avg.toFixed(1)}s average shot`,
  ];
  if (recipe.captions.style !== "none") {
    steps.push(
      recipe.captions.style === "discord"
        ? "Discord name-tag captions"
        : `${recipe.captions.style} captions`,
    );
  }
  if (recipe.punchIn > 1) steps.push("Punch-ins on the accents");
  if (recipe.reactions.length) steps.push(`${recipe.reactions.length} reaction glyphs`);
  steps.push(`${recipe.aspect} frame · ${recipe.grade === "none" ? "original" : recipe.grade} grade`);

  const shortName = recipe.name.split(" — ")[0].slice(0, 50);
  return {
    core: {
      ...core,
      projectName: (topic ? `${topic.slice(0, 44)} — ${shortName}` : `${shortName} — Cue edit`).slice(0, 80),
      segments,
      elements,
      aspect: recipe.aspect,
      selectedId: null,
      selectedElementId: null,
      selectedAudioId: null,
      multiSelectedIds: [],
      playhead: 0,
      playing: false,
    },
    steps,
  };
}
