import { fetchReferenceMeta } from "@/lib/reference/link";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let url = "";
  try {
    const body = (await request.json()) as { url?: unknown };
    url = typeof body.url === "string" ? body.url.trim() : "";
  } catch {
    return Response.json({ error: "Send a JSON body with a url." }, { status: 400 });
  }

  if (!url) {
    return Response.json({ error: "Paste an Instagram or TikTok link first." }, { status: 400 });
  }

  try {
    return Response.json(await fetchReferenceMeta(url));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read that link.";
    return Response.json({ error: message }, { status: 400 });
  }
}
