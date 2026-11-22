import { makeTextElement } from "@/lib/editor/factories";
import type { EditorElement } from "@/lib/editor/types";

/** ElevenLabs character-level alignment (seconds). */
export interface CharAlignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}

export interface CaptionLine {
  text: string;
  start: number;
  end: number;
}

function splitIntoLines(text: string, maxWords = 8): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const chunks = clean
    .split(/(?<=[.!?。！？])\s+|\s*[,;:—-]\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const lines: string[] = [];
  for (const chunk of chunks) {
    const words = chunk.split(" ");
    for (let i = 0; i < words.length; i += maxWords) {
      const line = words.slice(i, i + maxWords).join(" ").replace(/^[\s,;:]+|[\s,;:]+$/g, "");
      if (line) lines.push(line);
    }
  }
  return lines.slice(0, 24);
}

/** Locate each caption line in the original text so timings can use real alignment. */
function lineOffsets(text: string, lines: string[]): { text: string; from: number; to: number }[] {
  const source = text.replace(/\s+/g, " ");
  let cursor = 0;
  return lines.map((line) => {
    const from = source.toLowerCase().indexOf(line.toLowerCase(), cursor);
    const at = from < 0 ? cursor : from;
    cursor = at + line.length;
    return { text: line, from: at, to: Math.min(source.length, at + line.length) };
  });
}

/**
 * Time caption lines to the spoken audio. When ElevenLabs timing is available the
 * character offsets are used directly; otherwise lines are spread by word count.
 */
export function captionLines(
  text: string,
  alignment?: CharAlignment | null,
  duration = 0,
): CaptionLine[] {
  const lines = splitIntoLines(text);
  if (lines.length === 0) return [];

  const hasTiming =
    !!alignment &&
    alignment.characters.length === text.replace(/\s+/g, " ").length &&
    alignment.character_start_times_seconds.length === alignment.characters.length &&
    alignment.character_end_times_seconds.length === alignment.characters.length;

  if (hasTiming && alignment) {
    const timed = lineOffsets(text.replace(/\s+/g, " "), lines)
      .map(({ text: line, from, to }) => {
        const start = alignment.character_start_times_seconds[from] ?? 0;
        const end =
          alignment.character_end_times_seconds[Math.max(from, to - 1)] ??
          start + Math.max(0.8, line.split(" ").length * 0.35);
        return { text: line, start, end: Math.max(end, start + 0.5) };
      })
      .filter((line) => line.text.length > 0);
    if (timed.length > 0) return timed;
  }

  const words = lines.map((line) => Math.max(1, line.split(" ").length));
  const totalWords = words.reduce((sum, n) => sum + n, 0);
  const usable = Math.max(duration, totalWords * 0.38);
  let cursor = 0;
  return lines.map((line, i) => {
    const span = (words[i] / totalWords) * usable;
    const start = i === 0 ? 0 : cursor;
    cursor = start + span;
    return { text: line, start, end: Math.max(cursor, start + 0.5) };
  });
}

/** Turn timed lines into editable caption elements on the overlay track. */
export function captionElements(
  lines: CaptionLine[],
  startAt: number,
  maxEnd = Infinity,
): EditorElement[] {
  return lines.map((line) => {
    const start = Math.max(0, startAt + line.start);
    const available = Number.isFinite(maxEnd) ? Math.max(0.5, maxEnd - start) : Infinity;
    const duration = Math.max(0.5, Math.min(available, line.end - line.start));
    const element = makeTextElement(line.text, start, "caption");
    return {
      ...element,
      duration,
      y: 0.84,
      fontSize: 0.045,
      label: "AI caption",
    };
  });
}
