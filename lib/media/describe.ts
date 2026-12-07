/**
 * Optional, browser-direct clip description for the AI Media panel.
 *
 * The selected image (or the current preview frame of a video) is sent
 * straight from the browser to Google Gemini with a key held only in the
 * panel's React state. Cue's server never sees the key or the image. The
 * result is plain text, stored as clip metadata, so the editing assistant can
 * reason about what a clip actually shows — it never travels to a Cue route.
 *
 * This is a deliberate exception to the "media stays in the browser" rule,
 * the same shape as the AI Media cutout and Music → From clip: an explicit
 * button, an in-memory key, and no automatic uploads.
 */

import { blobToDataUrl } from "@/lib/cloudMedia";

export interface DescribeArgs {
  blob: Blob;
  apiKey: string;
  model?: string;
  /** Clip name and duration give the model context it cannot see. */
  clipName?: string;
  kind?: "video" | "image";
  signal?: AbortSignal;
}

export interface ClipDescription {
  /** One sentence, present tense, under 200 characters. */
  description: string;
  /** Up to six short content tags, used for clip-picking hints. */
  tags: string[];
}

const DEFAULT_MODEL = "gemini-2.5-flash";
const MAX_DESCRIPTION = 200;
const MAX_TAGS = 6;

function stripCodeFence(raw: string): string {
  return raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
}

function cleanSentence(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value
    .replace(/\s+/g, " ")
    .replace(/^[-*•\s]+/, "")
    .replace(/["“”]+/g, "")
    .trim();
  if (text.length < 8) return null;
  return text.slice(0, MAX_DESCRIPTION);
}

function cleanTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const tag = item.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 28);
    if (tag.length < 2 || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
    if (tags.length === MAX_TAGS) break;
  }
  return tags;
}

async function providerError(response: Response): Promise<Error> {
  const raw = (await response.text().catch(() => "")).slice(0, 400);
  let message = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string }; message?: string };
    message = parsed.error?.message ?? parsed.message ?? raw;
  } catch {
    /* Keep the trimmed raw text. */
  }
  return new Error(`Gemini: ${message || `request failed (${response.status})`}`);
}

function buildPrompt(args: DescribeArgs): string {
  const context = [
    args.kind === "video" ? "This is a frame from a video clip." : "This is a still image.",
    args.clipName ? `The user saved it as "${args.clipName}".` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return [
    `Describe this image for a video-editing assistant. ${context}`,
    "Say what is visibly in the frame: subjects, setting, action, lighting, text if any.",
    "One plain sentence, present tense, under 25 words. No preamble, no opinion, no editing advice.",
    "Return JSON only with these keys:",
    '{"description": string, "tags": string[]}',
    'tags: 3–6 lowercase content words (e.g. "harbour", "dusk", "handheld") that would let someone pick this clip by request.',
  ].join(" ");
}

async function request(args: DescribeArgs): Promise<ClipDescription> {
  const dataUrl = await blobToDataUrl(args.blob);
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const model = (args.model ?? DEFAULT_MODEL).trim() || DEFAULT_MODEL;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(args.apiKey)}`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [{ text: buildPrompt(args) }, { inline_data: { mime_type: args.blob.type || "image/jpeg", data: base64 } }],
        },
      ],
      generationConfig: { responseMimeType: "application/json", temperature: 0 },
    }),
    signal: args.signal,
  });
  if (!response.ok) throw await providerError(response);

  const json = (await response.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const text = json.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(stripCodeFence(text)) as Record<string, unknown>;
  } catch {
    throw new Error("Gemini returned an unreadable description.");
  }

  const description = cleanSentence(parsed.description);
  if (!description) throw new Error("Gemini returned no usable description.");
  return { description, tags: cleanTags(parsed.tags) };
}

/**
 * Describe one frame locally-sourced from the user's media.
 * Throws a plain, user-safe message on any failure (no key, provider error,
 * unreadable answer) so the caller can degrade to local behaviour.
 */
export async function describeMedia(args: DescribeArgs): Promise<ClipDescription> {
  const key = args.apiKey.trim();
  if (!key) throw new Error("Add a Gemini key in the AI Media panel first.");
  return request({ ...args, apiKey: key });
}