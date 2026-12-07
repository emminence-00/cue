/**
 * Asset relevance check for Brief → cut.
 *
 * Free image search returns whatever matches the words — a "portrait" query
 * comes back with museum statues, a "school gates" query with random doors —
 * and the edit then shows pictures that have nothing to do with the beat. This
 * route looks at each candidate with a vision model and scores it against what
 * the beat actually needs, so the build can skip nonsense instead of showing it.
 *
 * The image is a stock asset fetched by URL from the provider, never a user's
 * file. Keys stay server-side in the environment.
 */

import { NextRequest, NextResponse } from "next/server";
import { getProviderStatus } from "@/lib/ai";

export const runtime = "nodejs";

const VISION_MODEL = "nvidia/nemotron-3.5-super-vl-120b-a12b";
const FALLBACK_MODEL = "google/gemma-3-12b-it";
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const USER_AGENT = "CueEditor/0.1 (local browser video editor; asset check)";

const SYSTEM = `You are a picture editor checking whether an image belongs in a documentary beat.
Given the beat's intent and the image, answer with a JSON object only:
{"score": number, "shows": string}
score is 0..1 for how well the image fits the beat (1 = obviously right, 0 = wrong subject entirely).
shows is a short factual description of what is actually in the image (under 12 words).
Judge the SUBJECT only — ignore style, colour, quality and orientation. A generic image that could be about anything scores 0.3. A photo of the wrong person, animal, object or place scores 0..0.2.`;

interface Verdict {
  score: number;
  shows: string;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** Fetch an image as base64, preferring a provider thumbnail (small + fast). */
async function imageBase64(url: string): Promise<{ data: string; mime: string } | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "image/*,*/*" },
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const length = Number(res.headers.get("content-length") ?? 0);
    if (length > MAX_IMAGE_BYTES) return null;
    const type = (res.headers.get("content-type") ?? "").split(";")[0].toLowerCase();
    if (!/^image\//.test(type)) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.byteLength > MAX_IMAGE_BYTES) return null;
    return { data: buffer.toString("base64"), mime: type };
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const url = String(body?.url ?? "").trim();
    const thumb = String(body?.thumb ?? "").trim();
    const query = String(body?.query ?? "").trim().slice(0, 160);
    const caption = String(body?.caption ?? "").trim().slice(0, 160);
    if (!url || !query) {
      return NextResponse.json({ error: "An image URL and a query are required." }, { status: 400 });
    }

    // Prefer the small provider thumbnail; fall back to the original when the
    // thumbnail host refuses (Openverse's thumb endpoint rate-limits).
    const image = (thumb ? await imageBase64(thumb) : null) ?? (await imageBase64(url));
    if (!image) {
      // Unreadable image: do not block the build on it.
      return NextResponse.json({ verdict: { score: 0.5, shows: "unreadable" }, checked: false });
    }

    const intent = `Beat search: ${query}${caption ? `\nCaption on screen: ${caption}` : ""}`;
    const status = getProviderStatus();
    const model = status.provider === "nim" || !status.configured ? VISION_MODEL : VISION_MODEL;
    const models = [model, FALLBACK_MODEL];

    for (const candidateModel of models) {
      try {
        const res = await fetch("https://integrate.api.nvidia.com/v1/chat/completions", {
          method: "POST",
          headers: {
            authorization: `Bearer ${process.env.NVIDIA_NIM_API_KEY ?? ""}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: candidateModel,
            messages: [
              {
                role: "user",
                content: [
                  { type: "text", text: `${SYSTEM}\n\n${intent}` },
                  { type: "image_url", image_url: { url: `data:${image.mime};base64,${image.data}` } },
                ],
              },
            ],
            temperature: 0,
            // The 120B model reasons before answering; 220 tokens runs out
            // before it ever emits the JSON.
            max_tokens: 900,
          }),
          signal: AbortSignal.timeout(45_000),
        });
        if (!res.ok) continue;
        const json = (await res.json()) as {
          choices?: { message?: { content?: string | null; reasoning_content?: string | null } }[];
        };
        const raw = json.choices?.[0]?.message?.content ?? json.choices?.[0]?.message?.reasoning_content ?? "";
        const parsed = JSON.parse(
          String(raw)
            .replace(/^```(?:json)?\s*/i, "")
            .replace(/\s*```$/, "")
            .trim(),
        ) as { score?: unknown; shows?: unknown };
        const score = Number(parsed.score);
        const verdict: Verdict = {
          score: Number.isFinite(score) ? clamp01(score) : 0.5,
          shows: typeof parsed.shows === "string" ? parsed.shows.slice(0, 80) : "",
        };
        return NextResponse.json({ verdict, checked: true, model: candidateModel });
      } catch {
        /* Try the next model, then fall back to permissive. */
      }
    }

    return NextResponse.json({ verdict: { score: 0.5, shows: "" }, checked: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Asset check failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}