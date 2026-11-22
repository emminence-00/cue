import { NextResponse } from "next/server";
import { ASSET_SOURCES } from "@/lib/assets";
import { configuredSources } from "@/lib/assets/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  const active = new Set(configuredSources());
  return NextResponse.json({
    sources: ASSET_SOURCES.map((source) => ({
      ...source,
      active: active.has(source.id),
    })),
  });
}
