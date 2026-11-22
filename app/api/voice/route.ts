import { NextRequest, NextResponse } from "next/server";
import type { ServerTTSProviderId, TTSVoice } from "@/lib/types";
import { staticVoicesFor } from "@/lib/voice/catalog";
import { serverTtsAvailable } from "@/lib/voice/providers";
import { generateSpeech } from "@/lib/voice/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

function isServerProvider(value: unknown): value is ServerTTSProviderId {
  return value === "elevenlabs" || value === "openai" || value === "gemini";
}

/** Voice picker data. Static presets keep the UI usable when a provider is down. */
export async function GET(req: NextRequest) {
  const requested = req.nextUrl.searchParams.get("provider");
  const provider = isServerProvider(requested) ? requested : "elevenlabs";
  const available = serverTtsAvailable();
  const voices: TTSVoice[] = staticVoicesFor(provider);

  if (provider === "elevenlabs" && available.includes("elevenlabs")) {
    try {
      const res = await fetch("https://api.elevenlabs.io/v1/voices", {
        headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY || "" },
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json()) as {
          voices?: { voice_id?: string; name?: string; labels?: Record<string, string> }[];
        };
        const remote = (data.voices ?? [])
          .filter((v) => v.voice_id && v.name)
          .slice(0, 40)
          .map((v) => ({
            id: v.voice_id as string,
            label: v.name as string,
            hint: Object.values(v.labels ?? {}).slice(0, 2).join(" · ") || undefined,
          }));
        if (remote.length > 0) {
          return NextResponse.json(
            { voices: remote, configured: true, fallback: false },
            { headers: noStore },
          );
        }
      }
    } catch {
      // Fall back to the built-in catalogue below.
    }
  }

  return NextResponse.json(
    { voices, configured: available.includes(provider), fallback: true },
    { headers: noStore },
  );
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const provider = body?.provider;
    if (!isServerProvider(provider)) {
      return NextResponse.json(
        { error: "Choose ElevenLabs, OpenAI, or Gemini." },
        { status: 400, headers: noStore },
      );
    }

    const text = String(body?.text ?? "").replace(/\s+/g, " ").trim().slice(0, 4000);
    if (!text) {
      return NextResponse.json({ error: "Write a script first." }, { status: 400, headers: noStore });
    }

    const result = await generateSpeech({
      provider,
      text,
      voice: typeof body?.voice === "string" ? body.voice.slice(0, 200) : undefined,
      style: typeof body?.style === "string" ? body.style.slice(0, 200) : undefined,
      stability: body?.stability,
      similarity: body?.similarity,
      speed: body?.speed,
      captions: Boolean(body?.captions),
    });

    return NextResponse.json(result, { headers: noStore });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Speech generation failed";
    return NextResponse.json({ error: message }, { status: 502, headers: noStore });
  }
}
