import { NextRequest, NextResponse } from "next/server";
import { callJson, getProviderStatus } from "@/lib/ai";
import {
  MAX_BRIEF_BEATS,
  MAX_BRIEF_RUNTIME,
  MIN_BRIEF_BEATS,
  MIN_BRIEF_RUNTIME,
  type BriefBeat,
  type BriefPlan,
} from "@/lib/brief/types";
import { planBriefLocally } from "@/lib/brief/plan";
import { planFromScript } from "@/lib/brief/script";

export const runtime = "nodejs";

/**
 * The model's beat plan is the slow part of a build (tens of seconds for a
 * dense 30-beat answer), and it only depends on topic+runtime+music. Cache it
 * in-process so a retry, a re-build or a second request is instant.
 */
const planCache = new Map<string, { at: number; plan: BriefPlan }>();
const PLAN_CACHE_MS = 30 * 60 * 1000;

function planCacheKey(topic: string, runtime: number, music: boolean): string {
  return `${topic.toLowerCase()}|${runtime}|${music}`;
}

const SYSTEM = `You plan the beat structure for a short video inside Cue, a browser video editor. Cue can only assemble freely licensed stock — Wikimedia Commons stills and free-provider clips — and captions. It cannot generate, film or synthesise footage.

Given a topic and a target runtime, return a sequence of beats. Each beat is one search phrase plus one short caption. Beats are shown as full-frame stills in the project's output shape, so prefer subjects that read at that shape.

Rules:
- Plan DENSELY: one beat every 4–6 seconds. A 180-second runtime needs roughly 30 beats; a 60-second runtime roughly 12. A sparse plan (6 beats for 3 minutes) makes each shot drag and reads as a slideshow. 8–35 beats.
- seconds: 3–7 each. The sum will be rescaled to the runtime automatically, so aim for the beat COUNT.
- query: concrete visual nouns a stock library would actually hold ("Swat valley", "school classroom girls", "United Nations general assembly"). Vary the framing across beats — wide scenes, close details, portraits, documents, crowds — so consecutive shots differ. Never invent events, never ask for footage that only a news archive would have.
- caption: one short line (max 60 characters) of fact you are confident about, or an empty string when the beat needs no text. Never fabricate events, dates or quotes. When unsure about the topic, return fewer factual captions rather than guessing. Caption at most half the beats — long captions on every shot read as noise.
- The first beat carries the title (the topic itself); the last can carry a closing line.

Return ONLY a JSON object:
{"beats":[{"query":string,"caption":string,"seconds":number}],"music":string|null}
music is a short search phrase for a mood-appropriate free track, or null.`;

interface RawBeat {
  query?: unknown;
  caption?: unknown;
  seconds?: unknown;
}

function asText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function sanitizePlan(raw: unknown, topic: string, runtime: number, musicRequested: boolean): BriefPlan | null {
  const beatsRaw = Array.isArray((raw as { beats?: unknown })?.beats)
    ? ((raw as { beats: unknown[] }).beats as RawBeat[])
    : [];
  if (beatsRaw.length === 0) return null;

  const beats: BriefBeat[] = [];
  for (const item of beatsRaw) {
    const query = asText(item?.query, 80);
    if (!query) continue;
    const secondsNumber = Number(item?.seconds);
    beats.push({
      query,
      caption: asText(item?.caption, 60),
      seconds: Number.isFinite(secondsNumber) ? Math.min(10, Math.max(2, secondsNumber)) : runtime / beatsRaw.length,
    });
    if (beats.length === MAX_BRIEF_BEATS) break;
  }
  if (beats.length < MIN_BRIEF_BEATS) return null;

  // Rescale so the plan actually reaches the requested runtime.
  const total = beats.reduce((sum, beat) => sum + beat.seconds, 0);
  const scale = total > 0 ? runtime / total : 1;
  for (const beat of beats) beat.seconds = Math.min(10, Math.max(2, beat.seconds * scale));

  const music = asText((raw as { music?: unknown })?.music, 60);

  // Top up a thin plan: models under-plan, and 6 beats over 3 minutes drags.
  // Fill with the topic plus generic setting nouns, the way the offline
  // planner does, so a sparse answer still yields a real cut.
  const target = Math.round(runtime / 5);
  const spreads = ["", " landscape", " street", " portrait", " crowd", " skyline", " detail", " night"];
  while (beats.length < target && beats.length > 0) {
    const seed = beats[beats.length % beats.length];
    beats.push({
      query: `${seed.query}${spreads[beats.length % spreads.length]}`,
      caption: "",
      seconds: seed.seconds,
    });
    if (beats.length >= 35) break;
  }

  return { topic, runtime, beats, music: music || (musicRequested ? "cinematic ambient music" : null), source: "ai" };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const topic = String(body?.topic ?? "").trim().slice(0, 120);
    const runtime = Math.min(
      MAX_BRIEF_RUNTIME,
      Math.max(MIN_BRIEF_RUNTIME, Number(body?.runtime) || 60),
    );
    const music = body?.music !== false;
    const aspect = String(body?.aspect ?? "").trim().slice(0, 12);

    // Script mode: a written narration script IS the plan. Deterministic and
    // instant — no model call — and every caption is the writer's own line.
    const script = String(body?.script ?? "").trim();
    if (script.length > 40) {
      const plan = planFromScript(script, music);
      if (plan) {
        planCache.set(planCacheKey(plan.topic, plan.runtime, music), { at: Date.now(), plan });
        return NextResponse.json({ plan, scripted: true });
      }
    }

    if (!topic) {
      return NextResponse.json({ error: "Give the brief a topic first." }, { status: 400 });
    }

    const cacheKey = planCacheKey(topic, runtime, music);
    const cached = planCache.get(cacheKey);
    if (cached && Date.now() - cached.at < PLAN_CACHE_MS) {
      return NextResponse.json({ plan: cached.plan, cached: true });
    }

    if (!getProviderStatus().configured) {
      // Deterministic beats: slower and simpler, but the cut still builds.
      return NextResponse.json({ plan: planBriefLocally({ topic, runtime, music, aspect }) });
    }

    try {
      const raw = await callJson<unknown>(
        SYSTEM,
        `Topic: ${topic}\nTarget runtime: ${runtime} seconds\nOutput shape: ${aspect || "16:9"}`,
      );
      const plan = sanitizePlan(raw, topic, runtime, music);
      if (plan) {
        planCache.set(cacheKey, { at: Date.now(), plan });
        return NextResponse.json({ plan });
      }
    } catch {
      /* Fall through to the local plan — never fail the whole build. */
    }
    return NextResponse.json({ plan: planBriefLocally({ topic, runtime, music }) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Brief planning failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}