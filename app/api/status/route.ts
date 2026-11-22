import { NextResponse } from "next/server";
import { getProviderStatus } from "@/lib/ai";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(getProviderStatus());
}
