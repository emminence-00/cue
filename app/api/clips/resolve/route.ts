import { resolveClipSource } from "@/lib/clips/resolve";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Resolve a YouTube/TikTok link into metadata plus an allowlisted media URL. */
export async function POST(request: Request) {
  let url = "";
  try {
    const body = (await request.json()) as { url?: unknown };
    url = typeof body.url === "string" ? body.url.trim() : "";
  } catch {
    return Response.json({ error: "Send a JSON body with a url." }, { status: 400 });
  }

  if (!url) {
    return Response.json({ error: "Paste a YouTube or TikTok link first." }, { status: 400 });
  }

  try {
    return Response.json(await resolveClipSource(url));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read that link.";
    return Response.json({ error: message }, { status: 400 });
  }
}