import { NextRequest, NextResponse } from "next/server";
import { callJson } from "@/lib/ai";
import type { Provider } from "@/lib/types";

export const runtime = "nodejs";

const TEMPLATE_SYSTEM = `You design templates for Cue, a beat-aware video editor.
Return ONLY a JSON object with exactly these keys:
{
  "name": string,                       // 1-3 words, concrete
  "description": string,                // one sentence, under 110 chars, no marketing fluff
  "tags": string[],                     // 2-4 short lowercase words
  "accent": string,                     // one hex colour, never violet or purple
  "settings": {
    "mood": string,
    "cutDensity": number,               // 1-10
    "beatAlign": "on-beat" | "half-beat" | "free",
    "transition": "cut" | "fade" | "zoom" | "slide",
    "textStyle": "bold" | "minimal" | "caption" | "none",
    "colorGrade": string,
    "aspect": "9:16" | "1:1" | "16:9",
    "bpmTarget": number | null,
    "energy": number                    // 1-10
  }
}
Be opinionated. Map the user's mood to concrete editing parameters.`;

const SCRIPT_SYSTEM = `You write voiceover scripts and titles for short-form video in Cue.
Return ONLY a JSON object:
{
  "script": string,              // spoken words only, no markdown, no stage directions, 2-8 short sentences
  "titles": string[]             // 2-4 punchy on-screen titles, each under 7 words
}
Rules: write words that sound natural when read aloud. Match the requested length: about 2.4 words per second. Use the target style and frame. Be specific to the brief; never use marketing clichés or filler. Titles must work without the audio.`;

const PLAN_SYSTEM = `You are an edit planner for Cue, a beat-aware video editor.
Return ONLY a JSON object:
{
  "title": string,
  "notes": string,                      // one short sentence on the editing intent
  "segments": [
    {
      "clipId": string,                 // must be one of the supplied clip ids
      "sourceStart": number,            // seconds, >= 0
      "duration": number,               // seconds, > 0
      "beatIndex": number,              // integer beat number on the grid
      "caption": string | null,
      "transition": "cut" | "fade" | "zoom" | "slide"
    }
  ]
}
Rules: use every supplied clip at least once when possible. Place cuts on the beat grid implied by the BPM and alignment. Keep total duration under the requested length. Captions must be short (2-6 words). No extra keys.`;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const mode = body?.mode as "template" | "plan" | "script" | undefined;
    const provider = (body?.provider || null) as Provider | null;

    if (mode === "template") {
      const prompt = String(body?.prompt || "").trim();
      if (!prompt) return NextResponse.json({ error: "Describe the template first." }, { status: 400 });
      const result = await callJson(
        TEMPLATE_SYSTEM,
        `Create a template from this description: ${prompt}`,
        provider,
      );
      return NextResponse.json(result);
    }

    if (mode === "script") {
      const prompt = String(body?.prompt || "").trim();
      if (!prompt) return NextResponse.json({ error: "Describe the video first." }, { status: 400 });
      const duration = Math.max(5, Math.min(180, Number(body?.duration) || 20));
      const input = JSON.stringify({
        brief: prompt,
        targetLengthSeconds: duration,
        style: String(body?.tone || "confident"),
        frame: String(body?.aspect || "16:9"),
        projectName: String(body?.projectName || ""),
      });
      const result = await callJson(SCRIPT_SYSTEM, input, provider);
      return NextResponse.json(result);
    }

    if (mode === "plan") {
      const template = body?.template;
      const clips = Array.isArray(body?.clips) ? body.clips : [];
      const track = body?.track || null;
      const length = Number(body?.length || 30);
      if (!template || clips.length === 0) {
        return NextResponse.json(
          { error: "A template and at least one clip are required." },
          { status: 400 },
        );
      }
      const result = await callJson(
        PLAN_SYSTEM,
        JSON.stringify({ template, clips, track, targetLengthSeconds: length }),
        provider,
      );
      return NextResponse.json(result);
    }

    return NextResponse.json({ error: "Unknown mode." }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "AI request failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
