export type FilterPreset =
  | "none"
  | "mono"
  | "film"
  | "cool"
  | "warm"
  | "punch"
  | "soft"
  | "fade";

export const FILTERS: { id: FilterPreset; name: string; css: string }[] = [
  { id: "none", name: "Original", css: "none" },
  { id: "mono", name: "Mono", css: "grayscale(1) contrast(1.08)" },
  { id: "film", name: "Film", css: "sepia(0.28) contrast(1.12) saturate(0.85)" },
  { id: "cool", name: "Cool", css: "saturate(0.85) hue-rotate(175deg) contrast(1.05)" },
  { id: "warm", name: "Warm", css: "sepia(0.2) saturate(1.15) brightness(1.03)" },
  { id: "punch", name: "Punch", css: "contrast(1.35) saturate(1.25)" },
  { id: "soft", name: "Soft", css: "contrast(0.88) brightness(1.08) saturate(0.9)" },
  { id: "fade", name: "Faded", css: "contrast(0.8) saturate(0.7) brightness(1.12)" },
];

export function filterCss(id: FilterPreset | undefined): string {
  return FILTERS.find((f) => f.id === (id ?? "none"))?.css ?? "none";
}
