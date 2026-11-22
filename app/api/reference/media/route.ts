import { classifyUrl } from "@/lib/reference/link";

export const runtime = "nodejs";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/**
 * Same-origin byte proxy. Canvas analysis needs CORS-safe media, and social
 * CDNs do not send permissive headers. Only allowlisted media hosts pass.
 */
export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get("url");
  if (!raw) return Response.json({ error: "Missing url." }, { status: 400 });

  const classified = classifyUrl(raw);
  if (!classified || classified.kind !== "media") {
    return Response.json({ error: "That host is not an allowed media source." }, { status: 400 });
  }

  const range = request.headers.get("range");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);

  try {
    const upstream = await fetch(classified.url, {
      headers: {
        "user-agent": UA,
        accept: range ? "video/*,image/*" : "*/*",
        ...(range ? { range } : {}),
      },
      signal: controller.signal,
      cache: "no-store",
    });

    if (!upstream.ok || !upstream.body) {
      return Response.json(
        { error: `Media host returned ${upstream.status}. Try uploading the file instead.` },
        { status: 502 },
      );
    }

    const headers = new Headers();
    const type = upstream.headers.get("content-type");
    if (type) headers.set("content-type", type);
    const length = upstream.headers.get("content-length");
    if (length) headers.set("content-length", length);
    const contentRange = upstream.headers.get("content-range");
    if (contentRange) headers.set("content-range", contentRange);
    headers.set("accept-ranges", "bytes");
    headers.set("cache-control", "private, max-age=600");

    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return Response.json({ error: "Could not reach the media host." }, { status: 502 });
  } finally {
    clearTimeout(timer);
  }
}
