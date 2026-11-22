/**
 * Browser-side asset plumbing for the assistant. Stock bytes are fetched
 * through Cue's own proxy, decoded locally, and turned into ordinary QClips —
 * the same objects the file picker and Find panel produce.
 */
import { assetFileName, type AssetKind } from "@/lib/assets";
import { saveMediaFile } from "@/lib/editor/storage";
import type { EditorCore } from "@/lib/editor/types";
import {
  audioPeaks,
  measureClip,
  QClip,
  uid,
  videoThumb,
  type QKind,
} from "@/lib/quick";
import { candidateMap, rankCandidates, simplerQueries } from "./assets";
import { resolveCommands } from "./commands";
import type {
  AssetAttribution,
  AssetCandidate,
  AssistantCommand,
  ResolvedCommand,
} from "./types";

const VIDEO_EXT = /\.(mp4|webm|mov|m4v|mkv|ogv|avi)$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|oga|flac|opus)$/i;

export function kindOf(file: File): QKind {
  if (file.type.startsWith("video/") || VIDEO_EXT.test(file.name)) return "video";
  if (file.type.startsWith("image/") || IMAGE_EXT.test(file.name)) return "image";
  return "audio";
}

export function supported(file: File): boolean {
  return (
    file.type.startsWith("video/") ||
    file.type.startsWith("image/") ||
    file.type.startsWith("audio/") ||
    VIDEO_EXT.test(file.name) ||
    IMAGE_EXT.test(file.name) ||
    AUDIO_EXT.test(file.name)
  );
}

/** Media-element overlay with the editor's standard starting geometry. */
export function overlayElement(
  clip: QClip,
  at: number,
  pos: { x: number; y: number },
  trackId?: string,
): import("@/lib/editor/types").EditorElement {
  return {
    id: uid("el"),
    trackId,
    kind: clip.kind as import("@/lib/editor/types").EditorElement["kind"],
    label: clip.name,
    clipId: clip.id,
    sourceIn: 0,
    start: Math.max(0, at),
    duration: Math.min(clip.duration, 8),
    x: Math.min(1, Math.max(0, pos.x)),
    y: Math.min(1, Math.max(0, pos.y)),
    scale: 1,
    opacity: 1,
    rotation: 0,
    animation: "fade",
    filter: "none",
  };
}

/** Decode and persist an imported file, whether it came from disk or stock. */
export async function prepareMediaFile(file: File, knownDuration?: number): Promise<QClip> {
  const kind = kindOf(file);
  const url = URL.createObjectURL(file);
  const measured = await measureClip(file, url, kind);
  const peaks = kind === "audio" ? await audioPeaks(file) : undefined;
  const clip: QClip = {
    id: uid("clip"),
    name: file.name,
    kind,
    url,
    size: file.size,
    ...measured,
    duration:
      typeof knownDuration === "number" && Number.isFinite(knownDuration) && knownDuration > 0
        ? knownDuration
        : measured.duration,
    peaks,
  };
  if (kind === "video") clip.thumb = await videoThumb(url);
  void saveMediaFile(clip.id, file);
  return clip;
}

/** Download a result via the allowlisted proxy, exactly like the Find panel. */
export async function downloadAssetFile(asset: AssetCandidate): Promise<File> {
  const params = new URLSearchParams({ url: asset.url, name: asset.title, mime: asset.mime });
  const res = await fetch(`/api/assets/download?${params}`);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error ?? `Could not download ${asset.title}.`);
  }
  const blob = await res.blob();
  const mime = blob.type || asset.mime;
  return new File([blob], assetFileName({ ...asset, mime }), { type: mime });
}

/** Used when the model (or local planner) supplies a query instead of a ref. */
async function searchFor(query: string, kind: AssetKind): Promise<AssetCandidate | null> {
  const queries = [query, ...simplerQueries(query)];
  for (const candidateQuery of queries) {
    try {
      const params = new URLSearchParams({ q: candidateQuery, kind });
      const res = await fetch(`/api/assets/search?${params}`);
      if (!res.ok) continue;
      const data = (await res.json()) as { results?: AssetCandidate[] };
      const ranked = rankCandidates(data.results ?? [], kind, query);
      if (ranked[0]) return ranked[0];
    } catch {
      /* Try the next, broader query. */
    }
  }
  return null;
}

function attributionOf(asset: AssetCandidate): AssetAttribution {
  return {
    title: asset.title,
    source: asset.source,
    sourceLabel: asset.sourceLabel,
    license: asset.license,
    credit: asset.credit,
    page: asset.page,
    thumb: asset.thumb,
  };
}

export interface AssetResolution {
  resolved: ResolvedCommand[];
  newClips: QClip[];
  attributions: AssetAttribution[];
  failures: string[];
}

/**
 * Resolve a whole reply into editor actions. Asset commands are made concrete
 * first; the resulting actions are dispatched as one batch by the caller.
 */
export async function resolveAssistantCommands(
  commands: AssistantCommand[],
  core: EditorCore,
  candidates: AssetCandidate[],
  onFetch?: (label: string) => void,
): Promise<AssetResolution> {
  const refs = candidateMap(candidates);
  let working: EditorCore = core;
  const newClips: QClip[] = [];
  const attributions: AssetAttribution[] = [];
  const failures: string[] = [];
  const resolved: ResolvedCommand[] = [];

  for (const cmd of commands) {
    if (!cmd || cmd.type !== "useAsset") {
      resolved.push(...resolveCommands([cmd], working));
      continue;
    }

    const ref = String(cmd.asset ?? "").trim();
    let asset: AssetCandidate | null = null;
    let clip: QClip | undefined;

    if (/^s\d+$/i.test(ref)) {
      asset = refs.get(ref.toLowerCase()) ?? null;
    }
    if (ref && !asset) {
      clip = working.clips.find(
        (item) => item.id === ref || item.name.toLowerCase() === ref.toLowerCase(),
      );
    }
    if (!asset && !clip && cmd.query?.trim()) {
      onFetch?.(`Searching free ${cmd.kind ?? "media"} for “${cmd.query.trim()}”`);
      try {
        asset = await searchFor(cmd.query.trim(), cmd.kind ?? "video");
      } catch {
        asset = null;
      }
      if (!asset) {
        failures.push(`No free ${cmd.kind ?? "media"} found for “${cmd.query.trim()}”.`);
        continue;
      }
    }
    if (!clip && asset) {
      onFetch?.(`Importing ${asset.title}`);
      try {
        const file = await downloadAssetFile(asset);
        clip = await prepareMediaFile(file, asset.duration ?? undefined);
      } catch (error) {
        failures.push(error instanceof Error ? error.message : `Could not import ${asset.title}.`);
        continue;
      }
      attributions.push(attributionOf(asset));
    }
    if (!clip) {
      failures.push(`I couldn't find that asset in the project.`);
      continue;
    }

    let item: ResolvedCommand | undefined;
    if (cmd.placement === "overlay") {
      if (clip.kind === "audio") {
        failures.push(`${clip.name} is audio and cannot sit on the frame.`);
        continue;
      }
      const start = Number.isFinite(cmd.at) ? (cmd.at as number) : working.playhead;
      const duration =
        Number.isFinite(cmd.duration) && (cmd.duration as number) > 0
          ? (cmd.duration as number)
          : Math.min(clip.duration, 8);
      const element = overlayElement(clip, start, {
        x: Number.isFinite(cmd.x) ? (cmd.x as number) : 0.5,
        y: Number.isFinite(cmd.y) ? (cmd.y as number) : 0.5,
      });
      element.duration = Math.min(duration, Math.max(0.1, clip.duration));
      item = {
        action: { type: "batch", actions: [{ type: "addElement", element }, { type: "selectElement", id: element.id }] },
        label: `Placed ${clip.name} on the frame`,
      };
    } else if (cmd.placement === "audio") {
      const start = Number.isFinite(cmd.at) ? (cmd.at as number) : working.playhead;
      const layer = resolveCommands(
        [{
          type: "addAudio",
          layer: {
            clip: clip.id,
            start,
            duration: Number.isFinite(cmd.duration) ? (cmd.duration as number) : clip.duration,
            volume: Number.isFinite(cmd.volume) ? (cmd.volume as number) : 0.6,
            lane: 1,
          },
        }],
        { ...working, clips: [...working.clips, clip] },
      )[0];
      item = layer ? { ...layer, label: `Added ${clip.name} to audio` } : undefined;
    } else {
      if (Number.isFinite(cmd.at)) {
        item = {
          action: { type: "overwrite", clipId: clip.id, at: cmd.at as number },
          label: `Placed ${clip.name} at ${(cmd.at as number).toFixed(1)}s`,
        };
      } else {
        const insert = resolveCommands(
          [{ type: "insert", clip: clip.id, ...(cmd.before ? { before: cmd.before } : {}) }],
          { ...working, clips: [...working.clips, clip] },
        )[0];
        item = insert ? { ...insert, label: `Inserted ${clip.name}` } : undefined;
      }
    }

    if (!item) {
      failures.push(`I couldn't place ${clip.name}.`);
      continue;
    }
    if (!working.clips.some((existing) => existing.id === clip!.id)) {
      newClips.push(clip);
      working = { ...working, clips: [...working.clips, clip] };
    }
    resolved.push(item);
  }

  return { resolved, newClips, attributions, failures };
}
