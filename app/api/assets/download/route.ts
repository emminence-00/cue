import { NextRequest, NextResponse } from "next/server";
import { assetFileName } from "@/lib/assets";
import { isApprovedAssetUrl } from "@/lib/assets/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const USER_AGENT = "CueEditor/0.1 (local browser video editor; asset download)";
const MAX_BYTES = 60 * 1024 * 1024;

/** Fallback for hosts we know are safe even if the search cache was restarted. */
const KNOWN_HOSTS = new Set([
  "upload.wikimedia.org",
  "live.staticflickr.com",
  "prod-1.storage.jamendo.com",
  "prod-2.storage.jamendo.com",
  "prod-3.storage.jamendo.com",
  "cdn.freesound.org",
  "images.pexels.com",
  "videos.pexels.com",
  "player.vimeo.com",
  "cdn.pixabay.com",
  "i.giphy.com",
  "media.giphy.com",
  "media0.giphy.com",
  "media1.giphy.com",
  "media2.giphy.com",
  "media3.giphy.com",
  "media4.giphy.com",
  "images.rawpixel.com",
]);

function isKnownHost(hostname: string): boolean {
  return KNOWN_HOSTS.has(hostname) || /^media\d+\.giphy\.com$/.test(hostname);
}

function isAllowed(target: URL): boolean {
  return target.protocol === "https:" &&
    (isApprovedAssetUrl(target.toString()) || isKnownHost(target.hostname));
}

/** Follow CDN redirects, but only to hosts we already trust. */
async function fetchAsset(target: URL): Promise<Response> {
  let current = target;
  for (let hop = 0; hop <= 3; hop++) {
    const res = await fetch(current, {
      headers: { "User-Agent": USER_AGENT, Accept: "video/*,image/*,audio/*,*/*" },
      redirect: "manual",
      signal: AbortSignal.timeout(45_000),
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

export async function GET(req: NextRequest) {
  const rawUrl = req.nextUrl.searchParams.get("url") ?? "";
  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    return NextResponse.json({ error: "Invalid asset URL." }, { status: 400 });
  }

  // Only HTTPS URLs returned by our search route (or known media CDNs) may be
  // proxied. This keeps this endpoint from being used as an open proxy.
  if (!isAllowed(target)) {
    return NextResponse.json({ error: "That asset host is not allowed." }, { status: 400 });
  }

  const title = (req.nextUrl.searchParams.get("name") ?? "asset").slice(0, 160);
  const mime = (req.nextUrl.searchParams.get("mime") ?? "").slice(0, 80);
  const filename = assetFileName({ title, mime });

  try {
    const upstream = await fetchAsset(target);

    if (!upstream.ok) {
      return NextResponse.json(
        { error: `Asset host returned ${upstream.status}.` },
        { status: 502 },
      );
    }

    const contentType = upstream.headers.get("content-type")?.split(";")[0]?.toLowerCase() ?? mime;
    if (!/^(video|image|audio)\//.test(contentType)) {
      return NextResponse.json(
        { error: "That file is not an image, video or audio file." },
        { status: 415 },
      );
    }

    const length = Number(upstream.headers.get("content-length") ?? 0);
    if (length > MAX_BYTES) {
      return NextResponse.json({ error: "That asset is too large (60 MB limit)." }, { status: 413 });
    }

    return new NextResponse(upstream.body, {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: "Could not download that asset. Please try another one.",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 502 },
    );
  }
}
