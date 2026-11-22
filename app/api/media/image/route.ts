import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const USER_AGENT = "CueEditor/0.1 (local browser video editor; web image import)";
const MAX_BYTES = 20 * 1024 * 1024;

/** Only public web hosts — no localhost, private networks or raw IP literals. */
function isAllowed(target: URL): boolean {
  if (target.protocol !== "https:" && target.protocol !== "http:") return false;
  const host = target.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost")) return false;
  if (host.endsWith(".local") || host.endsWith(".internal")) return false;
  if (host.includes(":") || /^(\d{1,3}\.){3}\d{1,3}$/.test(host)) return false;
  return true;
}

async function fetchImage(target: URL): Promise<Response> {
  let current = target;
  for (let hop = 0; hop <= 3; hop++) {
    const res = await fetch(current, {
      headers: { "User-Agent": USER_AGENT, Accept: "image/*,*/*" },
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    const location = res.headers.get("location");
    if (res.status < 300 || res.status >= 400 || !location) return res;
    void res.body?.cancel();
    const next = new URL(location, current);
    if (!isAllowed(next)) throw new Error("Redirect to a disallowed host.");
    current = next;
  }
  throw new Error("Too many redirects.");
}

/** Fetch an image dragged in from the web, for hosts that don't allow CORS. */
export async function GET(req: NextRequest) {
  const rawUrl = req.nextUrl.searchParams.get("url") ?? "";
  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    return NextResponse.json({ error: "Invalid image URL." }, { status: 400 });
  }
  if (!isAllowed(target)) {
    return NextResponse.json({ error: "That image host is not allowed." }, { status: 400 });
  }

  try {
    const upstream = await fetchImage(target);
    if (!upstream.ok) {
      return NextResponse.json({ error: `Image host returned ${upstream.status}.` }, { status: 502 });
    }
    const type = upstream.headers.get("content-type")?.split(";")[0]?.toLowerCase() ?? "";
    if (!type.startsWith("image/")) {
      return NextResponse.json({ error: "That link isn't an image." }, { status: 415 });
    }
    if (Number(upstream.headers.get("content-length") ?? 0) > MAX_BYTES) {
      return NextResponse.json({ error: "That image is too large (20 MB limit)." }, { status: 413 });
    }
    const bytes = await upstream.arrayBuffer();
    if (bytes.byteLength > MAX_BYTES) {
      return NextResponse.json({ error: "That image is too large (20 MB limit)." }, { status: 413 });
    }
    return new NextResponse(bytes, {
      headers: {
        "Content-Type": type,
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: "Could not load that image.", detail: error instanceof Error ? error.message : String(error) },
      { status: 502 },
    );
  }
}
