/** Client helpers for turning API audio into normal editor media. */

export function base64ToBlob(base64: string, mime: string): Blob {
  const clean = base64
    .replace(/^data:[^;]+;base64,/, "")
    .replace(/\s/g, "");
  if (!clean) throw new Error("The speech provider returned empty audio.");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime || "application/octet-stream" });
}

export function speechFileName(label: string, extension: string): string {
  const ext = extension.replace(/^\./, "").replace(/[^a-z0-9]/gi, "") || "mp3";
  const stem = label
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "voiceover";
  return `${stem}-${Date.now()}.${ext}`;
}

export function extensionForMime(mime: string): string {
  if (mime.includes("wav")) return "wav";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("mp4") || mime.includes("m4a")) return "m4a";
  if (mime.includes("webm")) return "webm";
  return "mp3";
}
