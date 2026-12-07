/**
 * Sound effects for cuts, transitions and hits.
 *
 * The shelf searches the CC0 free-sfx-library first (7,863 public-domain
 * sounds, no key, allowlisted for the asset proxy) and only falls back to the
 * Openverse audio search when the library is unreachable or has no match —
 * offline/degraded mode still returns something usable. Placement is always
 * explicit: at the playhead, or one per cut boundary on request.
 */

import type { AssetCandidate } from "@/lib/assistant/types";

export interface SfxPreset {
  id: string;
  label: string;
  /** Search phrase for the CC0 sound-effect library. */
  query: string;
  hint: string;
}

/** The effects shelf a short-form editor actually reaches for. */
export const SFX_PRESETS: SfxPreset[] = [
  { id: "whoosh", label: "Whoosh", query: "whoosh transition", hint: "On cuts and reveals" },
  { id: "riser", label: "Riser", query: "riser build", hint: "Before a drop or reveal" },
  { id: "impact", label: "Impact", query: "impact hit boom", hint: "Punch-in and title moments" },
  { id: "bass-drop", label: "Bass drop", query: "bass drop", hint: "Beat hits" },
  { id: "swipe", label: "Swipe", query: "swipe", hint: "Whip pans and slides" },
  { id: "click", label: "Click", query: "camera shutter click", hint: "Snap cuts and app demos" },
  { id: "pop", label: "Pop", query: "pop", hint: "Caption and sticker pops" },
  { id: "glitch", label: "Glitch", query: "glitch sound", hint: "Glitch transitions" },
  { id: "vinyl", label: "Vinyl scratch", query: "vinyl scratch", hint: "Stop-and-go moments" },
  { id: "applause", label: "Applause", query: "applause crowd", hint: "Payoff moments" },
  { id: "coin", label: "Coin / pickup", query: "coin pickup", hint: "Scores and pickups" },
  { id: "foley", label: "Foley", query: "foley", hint: "Steps, doors, dice, cloth" },
  { id: "ambience", label: "Ambience", query: "ambience room tone", hint: "Scene bed" },
];

export function sfxPreset(id: string): SfxPreset {
  return SFX_PRESETS.find((preset) => preset.id === id) ?? SFX_PRESETS[0];
}

/** Ranked matches from the CC0 library, or [] when it has nothing. */
async function fromSfxLibrary(query: string, limit: number): Promise<AssetCandidate[]> {
  try {
    const params = new URLSearchParams({ q: query, limit: String(limit) });
    const res = await fetch(`/api/sfx/search?${params}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: AssetCandidate[] };
    return data.results ?? [];
  } catch {
    return [];
  }
}

/** Degraded mode: the free audio providers Openverse indexes. */
async function fromFreeAudio(query: string): Promise<AssetCandidate[]> {
  try {
    const params = new URLSearchParams({ q: query, kind: "audio" });
    const res = await fetch(`/api/assets/search?${params}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: AssetCandidate[] };
    return data.results ?? [];
  } catch {
    return [];
  }
}

/** Ranked, downloadable SFX matches for a search phrase. */
export async function searchSfx(query: string, limit = 8): Promise<AssetCandidate[]> {
  const clean = query.trim();
  if (clean.length < 2) return [];
  const fromLibrary = await fromSfxLibrary(clean, limit);
  const results = fromLibrary.length > 0 ? fromLibrary : await fromFreeAudio(clean);
  // Short sounds first: a 40-minute field recording is not an effect.
  return [...results]
    .map((asset) => ({
      asset,
      score: (asset.duration && asset.duration <= 4 ? 3 : asset.duration && asset.duration <= 10 ? 1 : 0),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.asset);
}