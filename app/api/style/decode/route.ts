import { NextRequest, NextResponse } from "next/server";
import { callJson, getProviderStatus } from "@/lib/ai";
import { sanitizeRecipe } from "@/lib/style/validate";

export const runtime = "nodejs";

const SYSTEM = `You are the style decoder inside Cue, a browser video editor. The user describes an editing style in plain language — a creator, a platform, a mood, or a reference like "TikTok discord rat edits". Turn the description into a concrete, bounded style recipe that Cue can apply to existing footage. Never invent media or claim you watched a video. Choose numbers that express the described rhythm.

Return ONLY a JSON object with exactly these keys:
{
  "name": string,                 // short style name, max 50 chars
  "creator": string | null,       // named creator, else null
  "summary": string,              // one sentence on the editing grammar
  "aliases": string[],            // 1-6 short trigger phrases
  "signals": string[],            // 1-6 semantic cues
  "aspect": "9:16" | "1:1" | "16:9",
  "grade": "none" | "mono" | "film" | "cool" | "warm" | "punch" | "soft" | "fade",
  "cut": "hard" | "fade" | "dissolve",
  "shots": { "lengths": number[], "jitter": number },   // 3-8 shot lengths in seconds, 0.3-8; jitter 0-0.5
  "speed": number,                // 0.25-3
  "punchIn": number,              // 1-2, 1 means no zoom cuts
  "captions": {
    "style": "discord" | "bold" | "minimal" | "caption" | "none",
    "position": "lower" | "center",
    "usernames": string[],        // only for "discord" style
    "lines": string[]             // 4-8 short on-screen lines, no copyrighted quotes
  },
  "reactions": string[],          // 0-4 short glyphs or words, e.g. ["💀","L"]
  "audioNote": string | null,     // one practical note on music/voice/SFX
  "palette": string[]             // 2-6 hex colours
}

Interpretation: "discord", "chat", "screenshot", "read aloud" = discord captions + hard cuts + punch-ins. "storytime" = medium shots with occasional holds. "hype", "viral", "shorts" = sub-1s cuts and bold centred captions. "cinematic", "vlog", "aesthetic" = 3-6s shots, film grade, gentle fades. "lofi", "study", "ambient" = slow square loop, faded grade, no captions. Respect explicit aspect, caption and pacing instructions over your defaults. Use the user's language for names and caption lines.`;

export async function POST(req: NextRequest) {
  if (!getProviderStatus().configured) {
    return NextResponse.json(
      { error: "Model decoding needs an AI provider. The built-in styles work without a key." },
      { status: 400 },
    );
  }

  try {
    const body = await req.json();
    const prompt = String(body?.prompt ?? "").trim().slice(0, 500);
    if (!prompt) {
      return NextResponse.json({ error: "Describe a style first." }, { status: 400 });
    }
    const raw = await callJson<unknown>(SYSTEM, `Style request: ${prompt}`);
    const recipe = sanitizeRecipe(raw);
    if (!recipe) {
      return NextResponse.json({ error: "The model did not return a usable style recipe." }, { status: 422 });
    }
    return NextResponse.json({ recipe });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Style decoding failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
