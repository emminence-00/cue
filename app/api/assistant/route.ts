import { NextRequest, NextResponse } from "next/server";
import { runAssistant } from "@/lib/assistant/graph";
import type { TimelineSnapshot } from "@/lib/assistant/types";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const prompt = String(body?.prompt ?? "").trim();
    const snapshot = body?.timeline as TimelineSnapshot | undefined;
    const history = Array.isArray(body?.messages) ? body.messages : [];

    if (!prompt) {
      return NextResponse.json({ error: "Type a request first." }, { status: 400 });
    }
    if (!snapshot || !Array.isArray(snapshot.segments)) {
      return NextResponse.json({ error: "Timeline snapshot is missing." }, { status: 400 });
    }

    const response = await runAssistant({
      prompt,
      snapshot,
      history: history.map((m: { role?: unknown; content?: unknown }) => ({
        role: String(m?.role ?? "user"),
        content: String(m?.content ?? ""),
      })),
    });

    return NextResponse.json(response);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Assistant request failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
