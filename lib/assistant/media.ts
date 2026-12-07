/**
 * Browser-side asset plumbing for the assistant. Stock bytes are fetched
 * through Cue's own proxy, decoded locally, and turned into ordinary QClips —
 * the same objects the file picker and Find panel produce.
 */
import { assetFileName, type AssetKind } from "@/lib/assets";
import { saveMediaFile } from "@/lib/editor/storage";
import { buildClipImportActions, importClipFromLink } from "@/lib/clips/import";
import type { EditorCore } from "@/lib/editor/types";
import {
  audioPeaks,
  measureClip,
  QClip,
  uid,
  videoThumb,
  type QKind,
} from "@/lib/quick";
import { runAutoCommand } from "@/lib/auto/actions";
import { candidateMap, isDeferredCommand, rankCandidates, simplerQueries } from "./assets";
import { resolveCommands } from "./commands";
import { buildBrief } from "@/lib/brief/build";
import type { BriefPlan } from "@/lib/brief/types";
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

/**
 * Used when the model (or local planner) supplies a query instead of a ref.
 * Footage libraries rarely carry a named person or place — Commons usually
 * has stills of it — so a fruitless video search falls back to images rather
 * than delivering nothing. Stills are ordinary local clips and can carry
 * captions and keyframes just like footage.
 *
 * Audio queries hit the CC0 SFX library first (whooshes, risers, impacts, UI
 * clicks, foley, ambience — one route knows what each sound is), then fall
 * back to the general stock search for music, songs and ambience beds.
 */
async function searchKinds(query: string, kind: AssetKind): Promise<AssetCandidate | null> {
  if (kind === "audio") {
    try {
      const res = await fetch(`/api/sfx/search?${new URLSearchParams({ q: query, limit: "4" })}`);
      if (res.ok) {
        const data = (await res.json()) as { results?: AssetCandidate[] };
        const hits = rankCandidates(data.results ?? [], kind, query);
        if (hits.length > 0) return hits[0];
      }
    } catch {
      /* Fall through to the general stock search. */
    }
  }
  const params = new URLSearchParams({ q: query, kind });
  try {
    const res = await fetch(`/api/assets/search?${params}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { results?: AssetCandidate[] };
    return rankCandidates(data.results ?? [], kind, query)[0] ?? null;
  } catch {
    return null;
  }
}

async function searchFor(query: string, kind: AssetKind): Promise<AssetCandidate | null> {
  const queries = [query, ...simplerQueries(query)];
  for (const candidateQuery of queries) {
    const hit = await searchKinds(candidateQuery, kind);
    if (hit) return hit;
  }
  if (kind === "video") {
    for (const candidateQuery of queries) {
      const hit = await searchKinds(candidateQuery, "image");
      if (hit) return hit;
    }
  }
  return null;
}

/** Public wrapper: find the best stock match for a query (with fallbacks). */
export function findStockAsset(query: string, kind: AssetKind): Promise<AssetCandidate | null> {
  return searchFor(query, kind);
}

/**
 * Several ranked matches for a query, so a caller can move on when one
 * candidate fails to download (huge originals, dead links, wrong codec).
 */
export async function findStockCandidates(
  query: string,
  kind: AssetKind,
  limit = 3,
  /** Provider shortlist — image beats ask Commons first to stay fast. */
  providers?: string[],
): Promise<AssetCandidate[]> {
  const queries = [query, ...simplerQueries(query)];
  const kinds: AssetKind[] = kind === "video" ? ["video", "image"] : [kind];
  const out: AssetCandidate[] = [];
  const seen = new Set<string>();
  for (const candidateQuery of queries) {
    for (const candidateKind of kinds) {
      const params = new URLSearchParams({ q: candidateQuery, kind: candidateKind });
      if (providers?.length) params.set("providers", providers.join(","));
      try {
        const res = await fetch(`/api/assets/search?${params}`);
        if (!res.ok) continue;
        const data = (await res.json()) as { results?: AssetCandidate[] };
        for (const asset of rankCandidates(data.results ?? [], candidateKind, query)) {
          if (seen.has(asset.url)) continue;
          seen.add(asset.url);
          out.push(asset);
          if (out.length >= limit) return out;
        }
      } catch {
        /* Try the next query. */
      }
    }
  }
  return out;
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
 *
 * `options.geminiKey` carries the user's in-memory vision key so an
 * `importClip` command can describe the sampled stills the same way the
 * Assistant panel's Clips mode does.
 */
export async function resolveAssistantCommands(
  commands: AssistantCommand[],
  core: EditorCore,
  candidates: AssetCandidate[],
  onFetch?: (label: string) => void,
  options: { geminiKey?: string } = {},
): Promise<AssetResolution> {
  const refs = candidateMap(candidates);
  let working: EditorCore = core;
  const newClips: QClip[] = [];
  const attributions: AssetAttribution[] = [];
  const failures: string[] = [];
  const resolved: ResolvedCommand[] = [];

  for (const cmd of commands) {
    if (!cmd) continue;

    // Auto-edit commands analyse the real media in this browser (audio decode,
    // frame sampling) and land as one batch of ordinary reducer actions.
    if (
      cmd.type !== "useAsset" &&
      cmd.type !== "buildBrief" &&
      cmd.type !== "importClip" &&
      isDeferredCommand(cmd)
    ) {
      onFetch?.("Analysing the media locally");
      const outcome = await runAutoCommand(cmd, working, onFetch);
      resolved.push(...outcome.resolved);
      failures.push(...outcome.failures);
      continue;
    }

    if (cmd.type !== "useAsset" && cmd.type !== "buildBrief" && cmd.type !== "importClip") {
      resolved.push(...resolveCommands([cmd], working));
      continue;
    }

    // A social link becomes a real local clip: resolve, proxy-download, decode,
    // stills every 10s, the post's cuts, and a shot sheet when a vision key
    // exists. The clip joins the batch the caller dispatches as one undo.
    if (cmd.type === "importClip") {
      try {
        const at = Number.isFinite(cmd.at) ? cmd.at : null;
        const read = await importClipFromLink(cmd.url, {
          geminiKey: options.geminiKey,
          at,
          onStage: onFetch,
        });
        const { actions, label } = buildClipImportActions(read, at);
        // addMedia is added by the caller from newClips; the rest place the
        // clip, its shot markers and its shot sheet.
        resolved.push({ action: { type: "batch", actions: actions.filter((a) => a.type !== "addMedia") }, label });
        newClips.push(read.clip);
      } catch (error) {
        failures.push(error instanceof Error ? error.message : "That clip could not be imported.");
      }
      continue;
    }

    // A whole-cut request runs the Brief pipeline: plan the beats, then fetch
    // licensed media beat by beat and land the whole cut as one batch.
    if (cmd.type === "buildBrief") {
      try {
        const res = await fetch("/api/brief", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            topic: cmd.topic,
            runtime: cmd.runtime,
            music: cmd.music,
            aspect: working.aspect,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Brief planning failed.");
        const plan = data.plan as BriefPlan | undefined;
        if (!plan?.beats?.length) throw new Error("The planner returned no beats.");
        const built = await buildBrief(plan, working);
        if (built.action.type !== "batch" || built.action.actions.length === 0) {
          throw new Error("No free media was found for this topic.");
        }
        resolved.push({ action: built.action, label: `Built a ${cmd.runtime}s cut on ${cmd.topic}` });
        newClips.push(...built.clips ?? []);
        failures.push(...built.missing.map((query) => `No free media for “${query}”.`));
      } catch (error) {
        failures.push(error instanceof Error ? error.message : "Could not build that cut.");
      }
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
