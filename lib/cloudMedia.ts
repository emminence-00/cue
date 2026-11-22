/**
 * Optional, client-direct BYOK media providers.
 *
 * Cue's server is deliberately not involved: the browser sends the explicitly
 * chosen still/frame straight to the provider with a key held only in React
 * state. No key or media byte is ever posted to a Cue route, persisted to
 * localStorage, or logged. Every operation here is a real model call; if the
 * key is missing the UI simply keeps the deterministic local tools available.
 */

export type CloudToolId = "removeBg" | "upscale" | "generate" | "outpaint";

export interface CloudMediaResult {
  blob: Blob;
  name: string;
  mime: string;
  label: string;
}

export interface CloudRequestOptions {
  signal?: AbortSignal;
}

const OPENAI_IMAGES = "https://api.openai.com/v1/images";
const REMOVEBG_ENDPOINT = "https://api.remove.bg/v1.0/removebg";
const STABILITY_ENDPOINT = "https://api.stability.ai/v2beta/stable-image/upscale/fast";
/** gpt-image-1 was retired in 2026; this model supports both generate and edit. */
export const OPENAI_IMAGE_MODEL = "gpt-image-2.5-sunburst";

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function requireKey(key: string | undefined, provider: string): string {
  const value = (key ?? "").trim();
  if (!value) throw new Error(`Add your ${provider} key in the AI Media panel first.`);
  return value;
}

/** Provider errors are shown to the user; key material is never echoed. */
async function readError(response: Response, provider: string): Promise<Error> {
  const raw = (await response.text().catch(() => "")).slice(0, 600);
  let message = raw;
  try {
    const parsed = JSON.parse(raw) as {
      error?: string | { message?: string };
      errors?: { title?: string; detail?: string }[];
      detail?: string;
    };
    const error = parsed.error;
    if (typeof error === "string") message = error;
    else if (error?.message) message = error.message;
    else if (parsed.errors?.[0]) {
      message = parsed.errors[0].detail ?? parsed.errors[0].title ?? raw;
    } else if (parsed.detail) message = parsed.detail;
  } catch {
    /* Non-JSON provider error — keep the trimmed text. */
  }
  return new Error(`${provider}: ${message || `request failed (${response.status})`}`);
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the selected image."));
    reader.readAsDataURL(blob);
  });
}

export function base64ToBlob(base64: string, mime = "image/png"): Blob {
  const clean = base64.replace(/\s/g, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  // Chunked to avoid call-stack limits on large generated images.
  for (let i = 0; i < binary.length; i += 8192) {
    const end = Math.min(i + 8192, binary.length);
    for (let j = i; j < end; j++) bytes[j] = binary.charCodeAt(j);
  }
  return new Blob([bytes], { type: mime });
}

export function canvasToBlob(canvas: HTMLCanvasElement, mime = "image/png", quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Could not capture the preview frame."))),
      mime,
      quality,
    );
  });
}

async function decodeImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Stability's fast upscaler accepts at most 1 MP / 1536px per side. Shrink
 * larger sources locally first so a normal still always works.
 */
async function fitForUpscale(blob: Blob): Promise<Blob> {
  const image = await decodeImage(blob);
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  if (!w || !h) throw new Error("The selected image has no readable dimensions.");
  const scale = Math.min(1, 1024 / w, 1024 / h, Math.sqrt(1_000_000 / (w * h)));
  if (scale >= 1) return blob;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(32, Math.round(w * scale));
  canvas.height = Math.max(32, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable in this browser.");
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvasToBlob(canvas, "image/png");
}

/** Real background segmentation via remove.bg. Image bytes go browser → remove.bg only. */
export async function removeBackground(
  source: Blob,
  apiKey: string | undefined,
  options: CloudRequestOptions = {},
): Promise<Blob> {
  const key = requireKey(apiKey, "remove.bg");
  const form = new FormData();
  form.append("size", "auto");
  form.append("format", "png");
  form.append("image_file", source, "cue-input.png");
  const response = await fetch(REMOVEBG_ENDPOINT, {
    method: "POST",
    headers: { "X-API-Key": key },
    body: form,
    signal: options.signal,
  });
  if (!response.ok) throw await readError(response, "remove.bg");
  const blob = await response.blob();
  if (!blob.size) throw new Error("remove.bg returned an empty image.");
  return blob;
}

/** Real 4× generative upscaling via Stability AI. */
export async function upscaleImage(
  source: Blob,
  apiKey: string | undefined,
  options: CloudRequestOptions = {},
): Promise<Blob> {
  const key = requireKey(apiKey, "Stability AI");
  const image = await fitForUpscale(source);
  const form = new FormData();
  form.append("image", image, "cue-input.png");
  form.append("output_format", "png");
  const response = await fetch(STABILITY_ENDPOINT, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, accept: "image/*" },
    body: form,
    signal: options.signal,
  });
  if (!response.ok) throw await readError(response, "Stability AI");
  const blob = await response.blob();
  if (!blob.size) throw new Error("Stability AI returned an empty image.");
  return blob;
}

async function openAiImage(data: Record<string, unknown>, key: string, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(`${OPENAI_IMAGES}/generations`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: OPENAI_IMAGE_MODEL, n: 1, output_format: "png", ...data }),
    signal,
  });
  return openAiImageResponse(response);
}

async function openAiImageResponse(response: Response): Promise<Blob> {
  if (!response.ok) throw await readError(response, "OpenAI");
  const json = (await response.json()) as { data?: { b64_json?: string; url?: string }[] };
  const encoded = json.data?.[0]?.b64_json;
  if (encoded) return base64ToBlob(encoded, "image/png");
  const url = json.data?.[0]?.url;
  if (url) {
    // Direct browser fetch; never proxied through Cue.
    const image = await fetch(url, { mode: "cors" });
    if (!image.ok) throw new Error("OpenAI: could not download the generated image.");
    return image.blob();
  }
  throw new Error("OpenAI returned no image data.");
}

export const IMAGE_SIZES = ["1024x1024", "1024x1536", "1536x1024"] as const;
export type ImageSize = (typeof IMAGE_SIZES)[number];

/** Text-to-image via OpenAI's current GPT Image model. No source media is sent. */
export async function generateImage(
  prompt: string,
  apiKey: string | undefined,
  size: ImageSize = "1024x1024",
  options: CloudRequestOptions = {},
): Promise<Blob> {
  const key = requireKey(apiKey, "OpenAI");
  const text = prompt.trim();
  if (text.length < 3) throw new Error("Describe the image you want in a few words.");
  if (text.length > 1000) throw new Error("Keep the prompt under 1000 characters.");
  return openAiImage({ prompt: text, size }, key, options.signal);
}

export interface OutpaintOptions extends CloudRequestOptions {
  /** Padding on each side as a fraction of the source's shorter edge, 0.1..0.4. */
  padding?: number;
}

/**
 * Extend a still beyond its borders. The padded canvas and its alpha mask are
 * built locally; transparent mask areas tell the model what to fill in.
 */
export async function outpaintImage(
  source: Blob,
  prompt: string,
  apiKey: string | undefined,
  options: OutpaintOptions = {},
): Promise<Blob> {
  const key = requireKey(apiKey, "OpenAI");
  const text = prompt.trim();
  if (text.length < 3) throw new Error("Describe what should appear outside the image.");
  if (text.length > 1000) throw new Error("Keep the prompt under 1000 characters.");

  const image = await decodeImage(source);
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  if (!w || !h) throw new Error("The selected image has no readable dimensions.");
  const padding = clamp(options.padding ?? 0.2, 0.1, 0.4);
  const padX = Math.round(w * padding);
  const padY = Math.round(h * padding);
  const outW = w + padX * 2;
  const outH = h + padY * 2;

  const padded = document.createElement("canvas");
  padded.width = outW;
  padded.height = outH;
  const pctx = padded.getContext("2d");
  if (!pctx) throw new Error("Canvas is unavailable in this browser.");
  pctx.drawImage(image, padX, padY, w, h);

  const mask = document.createElement("canvas");
  mask.width = outW;
  mask.height = outH;
  const mctx = mask.getContext("2d");
  if (!mctx) throw new Error("Canvas is unavailable in this browser.");
  // Transparent outside = region to generate; opaque centre = keep unchanged.
  mctx.fillStyle = "#ffffff";
  mctx.fillRect(padX, padY, w, h);

  const response = await fetch(`${OPENAI_IMAGES}/edits`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: OPENAI_IMAGE_MODEL,
      prompt: text,
      n: 1,
      output_format: "png",
      images: [{ image_url: await blobToDataUrl(await canvasToBlob(padded)) }],
      mask: { image_url: await blobToDataUrl(await canvasToBlob(mask)) },
    }),
    signal: options.signal,
  });
  return openAiImageResponse(response);
}
