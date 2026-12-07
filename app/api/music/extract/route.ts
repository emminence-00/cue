import { NextRequest, NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { extractSpotifyTrack, releaseExtraction } from "@/lib/music/extract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Hard ceiling on the bytes we will hold in memory for one request. */
const MAX_BYTES = 40 * 1024 * 1024;

function jsonError(message: string, status: number, detail?: string) {
  return NextResponse.json({ error: message, ...(detail ? { detail } : {}) }, { status });
}

/**
 * Extract one platform-owned track and stream the mp3 back.
 *
 * POST { uri } → audio/mpeg attachment, or a JSON error with a status. The
 * track must be a Spotify link because that is where the metadata comes from;
 * the audio bytes come from YouTube through yt-dlp and are tagged by ffmpeg.
 * The temp file is deleted as soon as its bytes are in the response.
 */
export async function POST(req: NextRequest) {
  let uri = "";
  try {
    const body = (await req.json()) as { uri?: unknown };
    uri = typeof body?.uri === "string" ? body.uri.trim().slice(0, 120) : "";
  } catch {
    return jsonError("Send the track as { uri }.", 400);
  }
  if (!uri) return jsonError("Missing the track uri.", 400);

  let extracted;
  try {
    extracted = await extractSpotifyTrack(uri);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    // Never echo credentials; these messages are about binaries and timeouts.
    const status = /not configured/i.test(detail) ? 503 : /not a Spotify track/i.test(detail) ? 400 : 502;
    return jsonError(status === 400 ? detail : "Could not extract that track.", status, status === 400 ? undefined : detail);
  }

  try {
    const bytes = await readFile(extracted.filePath);
    // The whole file is in hand, so the temp folder can go before responding.
    await releaseExtraction(extracted);
    if (bytes.byteLength === 0) return jsonError("The extracted file was empty.", 502);
    if (bytes.byteLength > MAX_BYTES) return jsonError("That track is too large to extract.", 413);

    const disposition = `attachment; filename="${extracted.fileName}"`;
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": extracted.mime,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": disposition,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    await releaseExtraction(extracted);
    const detail = error instanceof Error ? error.message : String(error);
    return jsonError("Could not stream that track.", 502, detail);
  }
}