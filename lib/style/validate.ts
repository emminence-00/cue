import type { FilterPreset } from "@/lib/editor/presets";
import { CANVAS_PRESET_IDS, type QAspect } from "@/lib/quick";
import type { CaptionStyle, DecodedStyle, StyleRecipe } from "./types";

const GRADES: FilterPreset[] = ["none", "mono", "film", "cool", "warm", "punch", "soft", "fade"];
const CAPTION_STYLES: CaptionStyle[] = ["discord", "bold", "minimal", "caption", "none"];
const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);

function str(value: unknown, max = 80): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

function list(value: unknown, max: number, itemMax: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
    .slice(0, max)
    .map((item) => item.trim().slice(0, itemMax));
}

/** Everything a model (or a hand-written JSON import) sends passes through here. */
export function sanitizeRecipe(raw: unknown): StyleRecipe | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const name = str(r.name, 80);
  if (!name) return null;

  const rawShots = Array.isArray(r.shots) ? r.shots : (r.shots as Record<string, unknown> | undefined)?.lengths;
  const lengths = Array.isArray(rawShots)
    ? rawShots
        .filter((n): n is number => typeof n === "number" && Number.isFinite(n))
        .map((n) => clamp(n, 0.3, 8))
        .slice(0, 12)
    : [];
  const jitterRaw = (r.shots as Record<string, unknown> | undefined)?.jitter;
  const captions = (r.captions ?? {}) as Record<string, unknown>;
  const id = str(r.id, 60)?.toLowerCase().replace(/[^a-z0-9-]+/g, "-") ?? "ai-style";

  return {
    id: id.startsWith("ai-") ? id : `ai-${id}`,
    name,
    creator: str(r.creator, 60),
    summary: str(r.summary, 240) ?? "A style decoded from your description.",
    aliases: list(r.aliases, 16, 60),
    signals: list(r.signals, 16, 40),
    aspect: (CANVAS_PRESET_IDS.includes(r.aspect as QAspect) ? r.aspect : "16:9") as QAspect,
    grade: GRADES.includes(r.grade as FilterPreset) ? (r.grade as FilterPreset) : "punch",
    cut: r.cut === "fade" || r.cut === "dissolve" ? r.cut : "hard",
    shots: {
      lengths: lengths.length ? lengths : [1.2, 0.8, 1.6],
      jitter: typeof jitterRaw === "number" && Number.isFinite(jitterRaw) ? clamp(jitterRaw, 0, 0.5) : 0.1,
    },
    speed: typeof r.speed === "number" && Number.isFinite(r.speed) ? clamp(r.speed, 0.25, 3) : 1,
    punchIn: typeof r.punchIn === "number" && Number.isFinite(r.punchIn) ? clamp(r.punchIn, 1, 2) : 1.12,
    captions: {
      style: CAPTION_STYLES.includes(captions.style as CaptionStyle)
        ? (captions.style as CaptionStyle)
        : "bold",
      position: captions.position === "center" ? "center" : "lower",
      usernames: list(captions.usernames, 12, 32),
      lines: list(captions.lines, 16, 80),
    },
    reactions: list(r.reactions, 8, 8),
    audioNote: str(r.audioNote, 200),
    palette: list(r.palette, 6, 7).filter((c) => /^#[0-9a-f]{3,8}$/i.test(c)),
  };
}

/** Plain-language readout shared by the local decoder, the model route and chat. */
export function readoutForRecipe(recipe: StyleRecipe, topic: string | null): string[] {
  const avg =
    recipe.shots.lengths.reduce((sum, n) => sum + n, 0) / Math.max(1, recipe.shots.lengths.length);
  const captionLabel =
    recipe.captions.style === "discord"
      ? "Discord name-tag captions"
      : recipe.captions.style === "none"
        ? "no captions"
        : `${recipe.captions.style} captions`;
  const lines = [
    `${recipe.name}`,
    `${recipe.cut} cuts averaging ${avg.toFixed(1)}s`,
    `${recipe.aspect} frame`,
    captionLabel,
    `${recipe.grade === "none" ? "original" : recipe.grade} grade`,
  ];
  if (recipe.punchIn > 1) lines.push(`punch-ins on accented shots`);
  if (recipe.reactions.length) lines.push(`${recipe.reactions.join(" ")} reaction pops`);
  if (topic) lines.push(`topic: ${topic}`);
  return lines;
}

/** Build the shared decoded object from a validated recipe (model path). */
export function decodedFromRecipe(
  recipe: StyleRecipe,
  matched: string[] = [],
  topic: string | null = null,
): DecodedStyle {
  return {
    recipe,
    confidence: matched.length ? 0.86 : 0.75,
    matched,
    topic,
    overrides: [],
    readout: readoutForRecipe(recipe, topic),
  };
}
