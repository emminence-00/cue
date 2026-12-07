import { NextRequest, NextResponse } from "next/server";
import { getMusicFeed } from "@/lib/music/trending";
import { parseMusicPlatform, parseMusicView, parseRegion } from "@/lib/music/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const view = parseMusicView(params.get("view"));
  const collection = (params.get("collection") ?? "for-you").trim().slice(0, 40);
  const platform = parseMusicPlatform(params.get("platform"));
  const region = parseRegion(params.get("region") ?? process.env.TIKTOK_REGION ?? null);
  const query = (params.get("q") ?? "").trim().slice(0, 80);

  try {
    return NextResponse.json(
      await getMusicFeed({
        view,
        collection,
        platform,
        region,
        query,
        refresh: params.get("refresh") === "1",
      }),
    );
  } catch (error) {
    return NextResponse.json(
      {
        error: "The music library is unavailable right now. Please try again.",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 502 },
    );
  }
}
