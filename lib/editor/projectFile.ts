/**
 * Cue project / timeline template files (`.cue`).
 *
 * A `.cue` file is ordinary JSON with a small header and the whole edit:
 * tracks, clips, cuts, overlays, audio and the original media bytes. Keeping
 * the media inside the file means a template opens with real images in place,
 * ready to be swapped or removed. Nothing is uploaded — the file is built and
 * read entirely in the browser.
 */

import type { QClip } from "@/lib/quick";
import { restoreCore } from "./storage";
import type { EditorCore } from "./types";

export const CUE_PROJECT_EXTENSION = "cue";
export const CUE_PROJECT_MIME = "application/json";
const FORMAT = "cue-project";
const VERSION = 1;

type SerializedClip = Omit<QClip, "url" | "thumb">;
type SerializedCore = Omit<EditorCore, "clips" | "playing"> & { clips: SerializedClip[] };

interface MediaEntry {
  id: string;
  name: string;
  mime: string;
  size: number;
  /** Base64 bytes for media we own. */
  data?: string;
  /** Kept only for web-hosted media that cannot be embedded. */
  url?: string;
}

interface CueProjectFile {
  format: typeof FORMAT;
  version: number;
  app: string;
  savedAt: number;
  name: string;
  core: SerializedCore;
  media: MediaEntry[];
}

export interface ParsedProject {
  core: EditorCore;
  files: Map<string, File>;
  savedAt: number;
  name: string;
}

/** Sanitised download name, always ending in `.cue`. */
export function projectFileName(name: string): string {
  const base = (name || "Cue project")
    .trim()
    .replace(/\.cue$/i, "")
    .replace(/[^a-zA-Z0-9._ -]+/g, "-")
    .replace(/^[-. ]+|[-. ]+$/g, "")
    .slice(0, 80);
  return `${base || "Cue project"}.${CUE_PROJECT_EXTENSION}`;
}

export function isCueProjectFile(name: string): boolean {
  return new RegExp(`\\.${CUE_PROJECT_EXTENSION}$`, "i").test(name.trim());
}

function readBase64(blob: Blob, onProgress?: (fraction: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? "").split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error ?? new Error("Could not read media file"));
    reader.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total);
    };
    reader.readAsDataURL(blob);
  });
}

async function decodeMedia(entry: MediaEntry): Promise<File | null> {
  if (!entry.data) return null;
  try {
    const mime = entry.mime || "application/octet-stream";
    const response = await fetch(`data:${mime};base64,${entry.data}`);
    const blob = await response.blob();
    return new File([blob], entry.name || `media-${entry.id}`, { type: mime });
  } catch {
    return null;
  }
}

function isProjectFile(value: unknown): value is CueProjectFile {
  if (!value || typeof value !== "object") return false;
  const file = value as Partial<CueProjectFile>;
  return (
    file.format === FORMAT &&
    file.version === VERSION &&
    Boolean(file.core) &&
    typeof file.core === "object" &&
    Array.isArray(file.core.clips) &&
    Array.isArray(file.media)
  );
}

/** Build a portable `.cue` file from the current edit and its local media. */
export async function serializeProjectFile(
  core: EditorCore,
  media: Map<string, File>,
  onProgress?: (fraction: number) => void,
): Promise<Blob> {
  const mediaEntries: MediaEntry[] = [];
  const clips: SerializedClip[] = [];
  const total = Math.max(1, core.clips.length);

  for (let index = 0; index < core.clips.length; index++) {
    const { url, thumb: _thumb, ...clip } = core.clips[index];
    clips.push(clip);
    const file = media.get(clip.id);
    if (file) {
      // eslint-disable-next-line no-await-in-loop -- sequential keeps progress honest and memory low
      const data = await readBase64(file, (fraction) => {
        onProgress?.((index + fraction) / total);
      });
      mediaEntries.push({ id: clip.id, name: clip.name, mime: file.type, size: file.size, data });
    } else if (/^data:|^https?:\/\//i.test(url)) {
      mediaEntries.push({ id: clip.id, name: clip.name, mime: "", size: clip.size, url });
    }
    onProgress?.((index + 1) / total);
  }

  const payload: CueProjectFile = {
    format: FORMAT,
    version: VERSION,
    app: "Cue",
    savedAt: Date.now(),
    name: core.projectName,
    core: { ...core, clips },
    media: mediaEntries,
  };
  return new Blob([JSON.stringify(payload)], { type: CUE_PROJECT_MIME });
}

/** Read a `.cue` file, decode its media and return an editor-ready core. */
export async function parseProjectFile(file: File | Blob): Promise<ParsedProject> {
  let raw: unknown;
  try {
    raw = JSON.parse(await file.text());
  } catch {
    throw new Error("That file isn't a Cue project.");
  }
  if (!isProjectFile(raw)) {
    throw new Error("That isn't a Cue project file. Look for a .cue file.");
  }

  const files = new Map<string, File>();
  const fallbackUrls = new Map<string, string>();
  for (const entry of raw.media) {
    if (!entry?.id) continue;
    if (entry.data) {
      const decoded = await decodeMedia(entry);
      if (decoded) files.set(entry.id, decoded);
    } else if (entry.url) {
      fallbackUrls.set(entry.id, entry.url);
    }
  }

  return {
    core: restoreCore(raw.core, files, fallbackUrls),
    files,
    savedAt: raw.savedAt || Date.now(),
    name: raw.name || "Cue project",
  };
}
