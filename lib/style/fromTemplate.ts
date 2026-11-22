import { FILTERS, type FilterPreset } from "@/lib/editor/presets";
import type { Template } from "@/lib/types";
import type { StyleRecipe } from "./types";

/**
 * A Cue template is a small set of decisions, not a .motion project. Convert it
 * into the same validated recipe the style decoder uses, so "Use" runs through
 * `applyStyle` and lands on the timeline as ordinary, undoable editor state.
 */
const CAPTION_LINES = ["MOTION", "DETAIL", "IMPACT", "NEXT"];

export function templateToStyleRecipe(template: Template): StyleRecipe {
  const settings = template.settings;
  const grade = (
    FILTERS.some((filter) => filter.id === settings.colorGrade)
      ? settings.colorGrade
      : "none"
  ) as FilterPreset;
  const base = Math.min(2.6, Math.max(0.4, 2.8 - settings.cutDensity * 0.24));
  const captionStyle = settings.textStyle === "none" ? "none" : settings.textStyle;

  return {
    id: template.id,
    name: template.name,
    creator: template.author,
    summary: template.description,
    aliases: [template.name.toLowerCase(), ...template.tags],
    signals: template.tags,
    aspect: settings.aspect,
    grade,
    cut: settings.transition === "fade" ? "fade" : "hard",
    shots: {
      lengths: [base, base * 0.7, base * 1.25, base * 0.85, base * 1.55],
      jitter: Math.min(0.3, 0.06 + settings.energy * 0.014),
    },
    speed: settings.energy >= 9 ? 1.06 : 1,
    punchIn:
      settings.textStyle === "bold" || settings.energy >= 9
        ? 1.12
        : settings.energy >= 7
          ? 1.07
          : 1,
    captions: {
      style: captionStyle,
      position: "lower",
      usernames: [],
      lines: captionStyle === "none" ? [] : CAPTION_LINES,
    },
    reactions: [],
    audioNote: null,
    palette: [template.accent, "#f5f5f5"],
  };
}
