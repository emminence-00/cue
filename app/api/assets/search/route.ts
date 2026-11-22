import { NextRequest, NextResponse } from "next/server";
import { EMPTY_SEARCH, parseAssetKind } from "@/lib/assets";
import { searchAssets } from "@/lib/assets/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 120);
  const kind = parseAssetKind(req.nextUrl.searchParams.get("kind"));
  const offset = Math.max(
    0,
    Math.min(80, Number.parseInt(req.nextUrl.searchParams.get("offset") ?? "0", 10) || 0),
  );

  if (q.length < 2) return NextResponse.json(EMPTY_SEARCH);

  try {
    return NextResponse.json(await searchAssets({ query: q, kind, offset }));
  } catch (error) {
    return NextResponse.json(
      {
        ...EMPTY_SEARCH,
        error: "Asset search is unavailable right now. Please try again.",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 502 },
    );
  }
}
