import { NextRequest, NextResponse } from "next/server";
import { runAssistant, streamAssistant } from "@/lib/assistant/graph";
import type { TimelineSnapshot } from "@/lib/assistant/types";

export const runtime = "nodejs";

/** Shape both the JSON and the streaming path validate against. */
function readInput(body: unknown): {
  prompt: string;
  snapshot: TimelineSnapshot;
  history: { role: string; content: string }[];
} | null {
  const prompt = typeof (body as { prompt?: unknown })?.prompt === "string"
    ? String((body as { prompt: string }).prompt).trim()
    : "";
  const snapshot = (body as { timeline?: TimelineSnapshot })?.timeline;
  const raw = Array.isArray((body as { messages?: unknown[] })?.messages)
    ? ((body as { messages: unknown[] }).messages)
    : [];

  if (!prompt) throw new Error("Type a request first.");
  if (!snapshot || !Array.isArray(snapshot.segments)) {
    throw new Error("Timeline snapshot is missing.");
  }

  return {
    prompt,
    snapshot,
    history: raw.map((m) => ({
      role: String((m as { role?: unknown })?.role ?? "user"),
      content: String((m as { content?: unknown })?.content ?? ""),
    })),
  };
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  let input: ReturnType<typeof readInput>;
  try {
    input = readInput(body)!;
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid request" },
      { status: 400 },
    );
  }

  const wantsStream = Boolean((body as { stream?: unknown })?.stream);

  if (wantsStream) {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (payload: unknown) => {
          controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
        };
        try {
          for await (const event of streamAssistant(input)) send(event);
        } catch (error) {
          send({
            stage: "error",
            label: "The request failed",
            error: error instanceof Error ? error.message : "Assistant request failed",
          });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-store",
        // The trace must flush immediately, not sit in a proxy buffer.
        "X-Accel-Buffering": "no",
      },
    });
  }

  try {
    const response = await runAssistant(input);
    return NextResponse.json(response);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Assistant request failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}