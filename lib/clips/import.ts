/**
 * The link-import pipeline: resolve a YouTube/TikTok post, download it through
 * Cue's allowlisted proxy, decode it into an ordinary local clip, sample a
 * still every 10 seconds, find the clip's own cuts, and (with a user-supplied
 * vision key) write one sentence per still. The result is a shot sheet the
 * editing assistant can read, so it knows what the footage shows and where
 * the original editor cut, the two things that stop a bad edit.
 */

import { blobToDataUrl } from "@/lib/cloudMedia";
import { prepareMediaFile } from "@/lib/assistant/media";
import { detectSceneCuts } from "@/lib/auto/analyze";
import { describeMedia } from "@/lib/media/describe";
import type { EditorAction } from "@/lib/editor/types";
import { uid } from "@/lib/quick";
import { sampleStills } from "./sample";
import type { ClipRead, ClipSource, ClipStill } from "./types";

/** Seconds between sampled stills: the “screenshot every 10s” pass. */
export const STILL_INTERVAL = 10;
/** Vision calls per import; a 300s clip tops out at 31 frames. */
const MAX_VISION_STILLS = 12;
/** Shot-sheet budget: the assistant prompt is size-capped. */
const MAX_SHEET_CHARS = 700;

export interface ImportClipOptions {
  /** In-memory Gemini key for the vision pass; without it the import still works. */
  geminiKey?: string;
  /** Placement time on the main sequence; null/undefined appends it. */
  at?: number | null;
  onStage?: (label: string) => void;
}

function slugify(value: string, platform: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${platform}-${slug || "clip"}.mp4`;
}

/** Shots from the cut list, in source-time seconds. */
function shotsFromCuts(cuts: number[], duration: number): { start: number; end: number }[] {
  const marks = [0, ...cuts.filter((time) => time > 0.05 && time < duration - 0.05), Math.max(0, duration)];
  const shots: { start: number; end: number }[] = [];
  for (let i = 0; i < marks.length - 1; i += 1) {
    const start = marks[i];
    const end = marks[i + 1];
    if (end - start >= 0.3) shots.push({ start, end });
  }
  return shots.length ? shots : [{ start: 0, end: Math.max(0.3, duration) }];
}

/**
 * Compact plain-language context for the clip: one line per shot with the
 * vision sentence when it exists, plus the raw cut list so the planner can
 * split on the original editor's boundaries.
 */
export function buildShotSheet(
  source: ClipSource,
  stills: ClipStill[],
  cuts: number[],
  duration: number,
): string {
  const shots = shotsFromCuts(cuts, duration);
  const line = shots
    .map((shot, index) => {
      const still = stills.find((entry) => entry.at >= shot.start && entry.at < shot.end);
      const note = still?.note ? ` ${still.note.replace(/[.]+$/, "")}` : " (not read)";
      return `${index + 1}: ${shot.start.toFixed(1)}-${shot.end.toFixed(1)}s${note}`;
    })
    .join("; ");
  const cutList = cuts.length ? ` Cut points: ${cuts.map((t) => `${t.toFixed(1)}s`).join(", ")}.` : "";
  const head = `${source.platform === "tiktok" ? "TikTok" : "YouTube"} import${source.title ? ` “${source.title.slice(0, 60)}”` : ""}. ${shots.length} shot${shots.length === 1 ? "" : "s"}: ${line}.${cutList}`;
  return head.length > MAX_SHEET_CHARS ? `${head.slice(0, MAX_SHEET_CHARS - 1)}…` : head;
}

/** One undoable batch: the clip on the main sequence, shot markers, shot sheet. */
export function buildClipImportActions(read: ClipRead, at?: number | null): { actions: EditorAction[]; label: string } {
  const actions: EditorAction[] = [
    { type: "addMedia", clips: [read.clip], segments: [] },
    Number.isFinite(at) && at != null
      ? { type: "overwrite", clipId: read.clip.id, at: at as number }
      : { type: "insertSegment", clipId: read.clip.id, beforeId: null },
  ];
  read.shots.slice(0, 12).forEach((shot, index) => {
    const note = shot.note ? `: ${shot.note.slice(0, 40)}` : "";
    actions.push({
      type: "addMarker",
      marker: { id: uid("shot"), time: shot.start, label: `shot ${index + 1}${note}` },
    });
  });
  // Metadata, not media: it rides the clip into storage, project files and
  // the assistant's media bin so later edits know what the footage shows.
  actions.push({ type: "updateClip", id: read.clip.id, patch: { shotSheet: read.shotSheet } });

  const duration = read.clip.duration.toFixed(1);
  return {
    actions,
    label: `Imported ${read.clip.name} (${duration}s, ${read.cuts.length} cut${read.cuts.length === 1 ? "" : "s"}, ${read.stills.length} stills)`,
  };
}

/** Import a social link end to end. Throws a plain, user-safe message. */
export async function importClipFromLink(url: string, options: ImportClipOptions = {}): Promise<ClipRead> {
  const stage = options.onStage ?? (() => {});
  stage("Reading the link");
  const res = await fetch("/api/clips/resolve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url }),
  });
  const source = (await res.json()) as ClipSource & { error?: string };
  if (!res.ok) throw new Error(source.error || "That link could not be read.");
  if (!source.mediaUrl) throw new Error(source.note || "That platform would not hand out a playable file.");

  stage("Downloading the clip through Cue's proxy");
  const params = new URLSearchParams({
    url: source.mediaUrl,
    name: source.title || "clip",
    mime: "video/mp4",
  });
  const download = await fetch(`/api/assets/download?${params}`);
  if (!download.ok) {
    const data = (await download.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || "The clip could not be downloaded.");
  }
  const blob = await download.blob();
  const file = new File([blob], slugify(source.title || "clip", source.platform), {
    type: blob.type || "video/mp4",
  });

  stage("Decoding the clip locally");
  const clip = await prepareMediaFile(file, source.duration ?? undefined);

  stage(`Sampling stills every ${STILL_INTERVAL}s`);
  // A clip whose frames will not render still imports; the shot sheet falls
  // back to the cut map alone, which the planner can still split on.
  const sampled = await sampleStills(clip.url, clip.duration, STILL_INTERVAL);

  stage("Finding the clip's own cuts");
  const cuts = await detectSceneCuts(clip.url, 0, clip.duration);

  const stills: ClipStill[] = [];
  const key = (options.geminiKey ?? "").trim();
  const visionStills = sampled.slice(0, MAX_VISION_STILLS);
  if (key) {
    for (const entry of visionStills) {
      stage(`Reading the frame at ${entry.at.toFixed(0)}s`);
      try {
        const described = await describeMedia({
          blob: entry.blob,
          apiKey: key,
          clipName: `“${source.title.slice(0, 40)}” at ${entry.at.toFixed(0)}s`,
          kind: "video",
        });
        stills.push({ at: entry.at, image: await blobToDataUrl(entry.blob), note: described.description });
      } catch {
        // A single unreadable frame degrades to an unlabelled still.
        stills.push({ at: entry.at, image: await blobToDataUrl(entry.blob) });
      }
    }
  } else {
    for (const entry of visionStills) {
      stills.push({ at: entry.at, image: await blobToDataUrl(entry.blob) });
    }
  }

  const shots = shotsFromCuts(cuts, clip.duration).map((shot) => ({
    ...shot,
    note: stills.find((still) => still.at >= shot.start && still.at < shot.end)?.note,
  }));
  const shotSheet = buildShotSheet(source, stills, cuts, clip.duration);

  return { source, clip, stills, cuts, described: stills.some((still) => Boolean(still.note)), shots, shotSheet };
}