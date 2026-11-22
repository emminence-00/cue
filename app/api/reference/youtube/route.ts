import { NextRequest, NextResponse } from "next/server";
import { analyzeYouTube, youtubeId } from "@/lib/reference/youtube";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const raw = String(body?.url ?? "").trim();
    const id = youtubeId(raw);
    if (!id) {
      return NextResponse.json({ error: "Paste a YouTube link (youtube.com/watch, youtu.be or /shorts/)." }, { status: 400 });
    }

    let title = "";
    let author = "";
    try {
      const res = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`, {
        headers: { "user-agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(7000),
      });
      if (res.ok) {
        const data = (await res.json()) as { title?: string; author_name?: string };
        title = data.title || "";
        author = data.author_name || "";
      }
    } catch {
      /* oEmbed is optional; the storyboard still gives us the edit. */
    }

    const profile = await analyzeYouTube(id, { title, author });
    return NextResponse.json(profile);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not decode this YouTube video.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
