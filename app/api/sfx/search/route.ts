import { NextRequest, NextResponse } from "next/server";
import { loadSfxCatalog, searchSfxLibrary } from "@/lib/sfx/library";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Search the CC0 sound-effect library (Robj1925/free-sfx-library) by name or
 * category. Every result URL is registered in the asset allowlist, so the
 * browser downloads it through the same /api/assets/download proxy as music
 * and stock. No key, no account.
 */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 120);
  const limit = Math.max(
    1,
    Math.min(24, Number.parseInt(req.nextUrl.searchParams.get("limit") ?? "8", 10) || 8),
  );
  const refresh = req.nextUrl.searchParams.get("refresh") === "1";

  if (q.length < 2) return NextResponse.json({ results: [] });

  try {
    const state = await loadSfxCatalog(refresh);
    // Degraded mode: an unreachable catalog is an empty shelf plus a warning,
    // never a failed request. Callers fall back to the Openverse audio search.
    if (state.entries.length === 0) {
      return NextResponse.json({
        results: [],
        warning: state.error ?? "The sound-effect library is unavailable right now.",
      });
    }
    const results = await searchSfxLibrary(q, limit);
    return NextResponse.json({ results, source: "Free SFX library" });
  } catch (error) {
    return NextResponse.json(
      {
        results: [],
        error: "The sound-effect library is unavailable right now. Please try again.",
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 502 },
    );
  }
}