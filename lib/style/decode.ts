import { STYLE_CATALOG } from "./catalog";
import type { DecodedStyle, StyleRecipe } from "./types";
import { readoutForRecipe } from "./validate";

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);
const escapeRe = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function normalizePrompt(value: string): string {
  return value
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^a-z0-9:'+/\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hasPhrase(haystack: string, phrase: string): boolean {
  const needle = normalizePrompt(phrase);
  if (!needle) return false;
  return new RegExp(`(^|[^a-z0-9])${escapeRe(needle)}([^a-z0-9]|$)`).test(haystack);
}

/**
 * A whole-cut creation request — "make a 5 minute video on Malala" — names a
 * topic and/or a runtime. It assembles new media, so it belongs to the
 * assistant's buildBrief path, never the style decoder.
 */
function isWholeCutRequest(prompt: string): boolean {
  const hasCreate = /\b(make|create|build|generate|produce|shoot|assemble|write|design|storyboard)\b/i.test(prompt);
  const hasMediaNoun = /\b(video|videos|film|films|movie|movies|documentary|doc|essay|montage|reel|reels)\b/i.test(prompt);
  const hasTopic = /\b(on|about|covering|regarding|featuring)\b/i.test(prompt);
  const hasRuntime = /\b\d+(?:\.\d+)?\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours)\b/i.test(prompt);
  // An explicit style/look/edit word means the user is restyling what exists.
  const hasStyleWord = /\b(style|look|vibe|aesthetic|edit|edits|restyle)\b/i.test(prompt);
  return hasCreate && hasMediaNoun && (hasTopic || hasRuntime || !hasStyleWord);
}

/** Guard so the style decoder never swallows ordinary small edits. */
export function looksLikeStyleRequest(prompt: string): boolean {
  if (isWholeCutRequest(prompt)) return false;
  return (
    /\b(create|make|build|rebuild|do|apply|give|turn|style|restyle|convert|recreate|remake|like)\b/i.test(
      prompt,
    ) &&
    /\b(edit|edits|style|look|version|cut|video|footage)\b/i.test(prompt)
  );
}

function extractTopic(prompt: string): string | null {
  const quoted = prompt.match(/[“"']([^"”']{3,60})[”"']/);
  const stated = prompt.match(/\b(?:about|called|titled)\s+(.{3,70})$/i);
  let topic = quoted?.[1] ?? stated?.[1] ?? null;
  if (!topic) return null;
  topic = topic
    .replace(/^(a|an|the)\s+/i, "")
    .replace(/\s+(edit|edits|video|style|reel|short)$/i, "")
    .replace(/[.!?,]+$/g, "")
    .trim();
  return topic.length >= 3 ? topic.slice(0, 60) : null;
}

function cloneRecipe(recipe: StyleRecipe): StyleRecipe {
  return {
    ...recipe,
    aliases: [...recipe.aliases],
    signals: [...recipe.signals],
    shots: { ...recipe.shots, lengths: [...recipe.shots.lengths] },
    captions: {
      ...recipe.captions,
      usernames: [...recipe.captions.usernames],
      lines: [...recipe.captions.lines],
    },
    reactions: [...recipe.reactions],
    palette: [...recipe.palette],
  };
}

/** Apply explicit instructions layered on top of a decoded style. */
function applyOverrides(recipe: StyleRecipe, text: string): string[] {
  const overrides: string[] = [];

  if (/\b(9:16|portrait|vertical)\b/.test(text) && recipe.aspect !== "9:16") {
    recipe.aspect = "9:16";
    overrides.push("portrait frame");
  } else if (/\b(1:1|square)\b/.test(text) && recipe.aspect !== "1:1") {
    recipe.aspect = "1:1";
    overrides.push("square frame");
  } else if (/\b(16:9|landscape|widescreen|youtube)\b/.test(text) && recipe.aspect !== "16:9") {
    recipe.aspect = "16:9";
    overrides.push("landscape frame");
  }

  if (/\b(no|without|remove)\s+(captions?|subtitles?|on.screen text)\b/.test(text)) {
    recipe.captions.style = "none";
    overrides.push("captions off");
  } else if (/\b(captions?|subtitles?)\b/.test(text) && recipe.captions.style === "none") {
    recipe.captions.style = "bold";
    overrides.push("captions on");
  }

  if (/\b(black and white|greyscale|grayscale|monochrome|mono)\b/.test(text)) {
    recipe.grade = "mono";
    overrides.push("mono grade");
  } else if (/\b(cinematic|film look|film grade)\b/.test(text)) {
    recipe.grade = "film";
    overrides.push("film grade");
  } else if (/\b(warm|sunny)\b/.test(text)) {
    recipe.grade = "warm";
    overrides.push("warm grade");
  } else if (/\b(cool|blue tone)\b/.test(text)) {
    recipe.grade = "cool";
    overrides.push("cool grade");
  } else if (/\b(original|no filter|remove (the )?filter)\b/.test(text)) {
    recipe.grade = "none";
    overrides.push("no filter");
  } else if (/\b(vibrant|punchy)\b/.test(text)) {
    recipe.grade = "punch";
    overrides.push("punchy grade");
  }

  if (/\b(slow|chill|relaxed|draw it out)\b/.test(text)) {
    recipe.shots.lengths = recipe.shots.lengths.map((n) => clamp(n * 1.5, 0.3, 8));
    recipe.speed = clamp(recipe.speed * 0.95, 0.25, 3);
    overrides.push("slower pacing");
  } else if (/\b(fast|faster|hype|quick|rapid)\b/.test(text)) {
    recipe.shots.lengths = recipe.shots.lengths.map((n) => clamp(n * 0.7, 0.3, 8));
    recipe.speed = clamp(recipe.speed * 1.1, 0.25, 3);
    overrides.push("faster pacing");
  }

  if (/\b(no zoom|static|without punch.?ins?|no punch.?ins?)\b/.test(text)) {
    recipe.punchIn = 1;
    overrides.push("punch-ins off");
  }
  if (/\b(soft fades?|fade transitions?|dissolve)\b/.test(text)) {
    recipe.cut = "fade";
    overrides.push("faded transitions");
  } else if (/\b(hard cuts?)\b/.test(text)) {
    recipe.cut = "hard";
    overrides.push("hard cuts");
  }

  return overrides;
}

/**
 * Turn a typed request into an exact, editable style recipe. No key needed:
 * the catalog is a local decoder, and the same recipe shape is what the
 * optional model route returns for styles it has never seen.
 */
export function decodeStyle(prompt: string): DecodedStyle | null {
  if (!looksLikeStyleRequest(prompt)) return null;
  const text = normalizePrompt(prompt);

  let best: StyleRecipe | null = null;
  let bestScore = 0;
  const matched: string[] = [];

  for (const style of STYLE_CATALOG) {
    let score = 0;
    const hits: string[] = [];
    for (const alias of style.aliases) {
      if (hasPhrase(text, alias)) {
        score += alias.includes(" ") ? 7 : 5;
        hits.push(alias);
      }
    }
    if (!hits.length) continue;
    for (const signal of style.signals) {
      if (hasPhrase(text, signal) && score > 0) score += 1;
    }
    if (score > bestScore) {
      best = style;
      bestScore = score;
      matched.splice(0, matched.length, ...new Set(hits));
    }
  }

  if (!best || bestScore < 5) return null;

  const recipe = cloneRecipe(best);
  const topic = extractTopic(prompt);
  const overrides = applyOverrides(recipe, text);
  const readout = [...readoutForRecipe(recipe, topic), ...overrides.map((o) => `override: ${o}`)];

  return {
    recipe,
    confidence: clamp(0.55 + bestScore / 20, 0.55, 1),
    matched,
    topic,
    overrides,
    readout,
  };
}
