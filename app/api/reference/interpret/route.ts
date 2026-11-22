import { callJson } from "@/lib/ai";
import type { FilterPreset } from "@/lib/editor/presets";
import type { StyleInterpretation, StyleProfile } from "@/lib/reference/types";

export const runtime = "nodejs";

const FILTERS = new Set(["none", "mono", "film", "cool", "warm", "punch", "soft", "fade"]);
const PACES = new Set(["slow", "medium", "fast"]);

const SYSTEM = `You are an editor reviewing measurements from a short social video. You never saw the pixels.
Name the likely editing style and explain it in one plain sentence. Recommend one Cue filter preset
(none, mono, film, cool, warm, punch, soft, fade), a pace (slow, medium, fast), a caption treatment,
and at most 3 short, concrete tips a human editor could apply. Be specific to the measurements.
Return ONLY JSON: {"name":"","description":"","filter":"","pace":"","captionStyle":"","tips":[]}`;

export async function POST(request: Request) {
  let profile: StyleProfile | null = null;
  try {
    const body = (await request.json()) as { profile?: StyleProfile };
    if (body.profile && typeof body.profile.duration === "number") profile = body.profile;
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }
  if (!profile) return Response.json({ error: "A decoded style profile is required." }, { status: 400 });

  const summary = {
    platformVideo: profile.source,
    title: profile.title,
    aspect: profile.aspect,
    duration: Number(profile.duration.toFixed(2)),
    shotCount: profile.shots.length,
    avgShotSeconds: Number(profile.avgShot.toFixed(2)),
    shortestShot: Number(Math.min(...profile.shots.map((s) => s.end - s.start)).toFixed(2)),
    longestShot: Number(Math.max(...profile.shots.map((s) => s.end - s.start)).toFixed(2)),
    transitions: profile.shots.map((s) => s.transition),
    heuristicFilter: profile.filter,
    heuristicPace: profile.pace,
    captionsDetected: profile.captions,
    palette: profile.palette,
    metrics: profile.metrics,
  };

  try {
    const raw = await callJson<unknown>(SYSTEM, JSON.stringify(summary));
    if (!raw || typeof raw !== "object") throw new Error("Malformed response");
    const data = raw as Record<string, unknown>;
    const result: StyleInterpretation = {
      name: String(data.name || "Decoded style").slice(0, 80),
      description: String(data.description || "").slice(0, 300),
      filter: FILTERS.has(String(data.filter)) ? (data.filter as FilterPreset) : profile.filter,
      pace: PACES.has(String(data.pace)) ? (StylePace(String(data.pace))) : profile.pace,
      captionStyle: String(data.captionStyle || "").slice(0, 160),
      tips: Array.isArray(data.tips)
        ? data.tips.slice(0, 3).map((tip) => String(tip).slice(0, 160))
        : [],
    };
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Interpretation failed.";
    return Response.json({ error: message }, { status: 502 });
  }
}

function StylePace(value: string): StyleProfile["pace"] {
  return value === "slow" || value === "medium" || value === "fast" ? value : "medium";
}
