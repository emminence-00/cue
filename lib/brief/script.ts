/**
 * Script mode: turn a written narration script into a beat plan.
 *
 * The user's script is the edit. Parsing is deterministic — no model call, so
 * a 5-minute script plans instantly — and every beat keeps the exact caption
 * sentence the writer wrote, trimmed to fit the frame.
 *
 * Expected shape (per scene):
 *   Scene 3: Taliban Rule (1:05 – 1:50)
 *   [Visual: dark, tense imagery, closed school gates, a notebook]
 *   Narrator: "…"
 */

import { MAX_BRIEF_RUNTIME, MAX_BRIEF_BEATS, type BriefPlan } from "./types";

interface ParsedScene {
  index: number;
  title: string;
  start: number;
  end: number;
  visuals: string[];
  narration: string;
}

const SCENE_HEADER = /scene\s+(\d+)\s*:\s*([^\n(]+?)\s*\(([^)]+)\)/gi;
const VISUAL_LINE = /\[(?:visual|visuals|b-roll|imagery)\s*:\s*([^\]]+)\]/gi;
const NARRATOR_LINE = /(?:narrator|voice ?over|vo|narration)\s*:\s*([\s\S]*?)(?=\n\s*(?:scene\s+\d|\[|fade)|$)/gi;

/** "1:05", "0:25", "5:00" or a plain seconds number → seconds. */
function parseClock(value: string): number {
  const clean = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(clean)) return Number(clean);
  const parts = clean.split(":").map(Number);
  if (parts.length === 2) return parts[0] * 60 + (parts[1] || 0);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + (parts[2] || 0);
  return 0;
}

/** "0:00 – 0:25", "1:05-1:50", "0:25" → [start, end]. */
function parseSpan(value: string): [number, number] {
  const parts = value.split(/\s*(?:–|—|-|to|through)\s*/).map(parseClock);
  if (parts.length >= 2) return [parts[0], parts[parts.length - 1]];
  return [parts[0] ?? 0, (parts[0] ?? 0) + 30];
}

export function parseScript(text: string): ParsedScene[] {
  const headers: { index: number; title: string; start: number; end: number; at: number }[] = [];
  const re = new RegExp(SCENE_HEADER.source, "gi");
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const [start, end] = parseSpan(match[3]);
    headers.push({
      index: Number(match[1]) || headers.length + 1,
      title: match[2].trim(),
      start,
      end,
      at: match.index + match[0].length,
    });
  }
  if (headers.length === 0) return [];

  return headers.map((header, i) => {
    const body = text.slice(header.at, i + 1 < headers.length ? headers[i + 1].at : text.length);

    const visuals: string[] = [];
    const visualRe = new RegExp(VISUAL_LINE.source, "gi");
    let visualMatch: RegExpExecArray | null;
    while ((visualMatch = visualRe.exec(body))) {
      for (const part of visualMatch[1].split(/\n+/)) {
        const clean = part.replace(/\s+/g, " ").trim();
        if (clean) visuals.push(clean);
      }
    }

    let narration = "";
    const narratorRe = new RegExp(NARRATOR_LINE.source, "gi");
    const narratorMatch = narratorRe.exec(body);
    if (narratorMatch) narration = narratorMatch[1].replace(/\s+/g, " ").trim();

    return { index: header.index, title: header.title, start: header.start, end: header.end, visuals, narration };
  });
}

/** Split narration into sentences, keeping quotes intact. */
function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z"“])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Trim a sentence to a caption that fits the frame (two short lines max). */
function toCaption(sentence: string, max = 72): string {
  const words = sentence.split(/\s+/);
  const out: string[] = [];
  let length = 0;
  for (const word of words) {
    if (length + word.length + 1 > max) break;
    out.push(word);
    length += word.length + 1;
  }
  let caption = out.join(" ").replace(/[,;:]$/, "");
  if (out.length < words.length) caption = caption.replace(/\s+\S*$/, "") + "…";
  return caption.replace(/^[\s"'“”]+|[\s"'“”]+$/g, "").trim();
}

/** A visual direction becomes a stock search phrase: keep the concrete nouns. */
function toQuery(visual: string): string {
  const clean = visual
    .replace(/\b(visual|b-roll|imagery|then|soft light|black screen|fade to white|calm|respectful|tense|dark)\b/gi, " ")
    .replace(/[.,;:]|\band\b$/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const noArticle = (clean || visual).replace(/^(?:a|an|the)\s+/i, "").trim();
  return (noArticle || clean || visual).slice(0, 80);
}

/**
 * Variants so consecutive beats in one scene show DIFFERENT images: a shot
 * list that repeats the same still every cut is what reads as a slideshow.
 */
const SHOT_VARIANTS = ["", " portrait", " close up", " crowd", " night", " books", " children"];

function variantQuery(base: string, index: number): string {
  const clean = base.replace(/^(?:a|an|the)\s+/i, "").trim();
  const safe = clean.length >= 3 ? clean : base;
  if (index === 0) return safe;
  return `${safe}${SHOT_VARIANTS[index % SHOT_VARIANTS.length]}`;
}

/**
 * The script's subject: the most frequent multi-word capitalised phrase
 * ("Malala Yousafzai"). A documentary about a person needs actual images of
 * them, not only the places described.
 */
function subjectName(script: string): string | null {
  const counts = new Map<string, number>();
  const re = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\b/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(script))) {
    const name = match[1];
    // Skip scene headers and generic labels.
    if (/^(Scene|Visual|Narrator|Fade|Text|The|And|But|She|Her|His|In|On|It)\b/.test(name)) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 1;
  for (const [name, count] of counts) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Turn a script into a beat plan: scenes spread over their own duration, each
 * beat carrying one written sentence. The final quoted line becomes a closing
 * quote card beat.
 */
export function planFromScript(script: string, music = true): BriefPlan | null {
  const scenes = parseScript(script);
  if (scenes.length === 0) return null;

  const runtime = Math.min(
    MAX_BRIEF_RUNTIME,
    Math.max(15, scenes[scenes.length - 1].end || scenes[scenes.length - 1].start + 30),
  );

  const beats: BriefPlan["beats"] = [];
  const subject = subjectName(script);
  // The closing on-screen quote: the last quoted line that is long enough to
  // be the film's line, not a stray quote mid-script.
  const quoted = [...script.matchAll(/[“"]([^”"\n]{24,200})[”"]/g)].map((m) => m[1]);
  const closingLine = quoted.length > 0 ? quoted[quoted.length - 1] : null;

  for (const scene of scenes) {
    const span = Math.max(2, scene.end - scene.start);
    const lines = sentences(scene.narration);
    const visuals = scene.visuals.length > 0 ? scene.visuals : [scene.title];

    // Split multi-clause visual directions into distinct shot ideas, so a
    // scene with two [Visual] clauses runs two different looks.
    const shotIdeas = visuals.flatMap((visual) => {
      const clauses = visual.split(/,\s*(?:then|and)\s+|\s+then\s+/i).filter(Boolean);
      return clauses.length > 1 ? clauses : [visual];
    });
    const ideas = (shotIdeas.length > 0 ? shotIdeas : [scene.title]).filter(
      (idea) => toQuery(idea).replace(/^(?:a|an|the)\s+/i, "").length >= 3,
    );
    if (ideas.length === 0) ideas.push(scene.title);

    // Aim for ~7s per beat inside the scene, at least one per shot idea.
    const wanted = Math.max(ideas.length, Math.min(lines.length || 1, Math.round(span / 7)));
    const count = Math.max(1, wanted);
    const seconds = span / count;

    for (let i = 0; i < count; i += 1) {
      if (beats.length >= MAX_BRIEF_BEATS - 1) break; // leave room for the closing card
      const idea = ideas[Math.min(i, ideas.length - 1)];
      const line = lines.length > 0 ? lines[Math.floor((i / count) * lines.length)] : "";
      // Every third beat searches the subject directly, so the cut contains
      // real photos of the person, not only the places described.
      const subjectBeat = subject && beats.length % 3 === 2;
      const query = subjectBeat
        ? `${subject}${SHOT_VARIANTS[beats.length % SHOT_VARIANTS.length]}`
        : variantQuery(toQuery(idea), i);
      beats.push({
        query,
        caption: line ? toCaption(line) : "",
        seconds: Number(seconds.toFixed(1)),
      });
    }
  }

  // The closing line, verbatim, as the last card.
  if (closingLine) {
    const trimmed = closingLine.replace(/\s+/g, " ").trim();
    beats.push({ query: "classroom girls books", caption: `“${trimmed}”`, seconds: 12 });
  }

  if (beats.length === 0) return null;

  // Rescale so the cut fills the script's runtime exactly: scene beats plus
  // the closing card, spread to the second.
  const total = beats.reduce((sum, beat) => sum + beat.seconds, 0);
  const scale = total > 0 ? runtime / total : 1;
  for (const beat of beats) beat.seconds = Number((beat.seconds * scale).toFixed(1));

  return {
    topic: scenes[0].title || "scripted cut",
    runtime,
    beats,
    music: music ? "cinematic ambient orchestral" : null,
    source: "local",
  };
}