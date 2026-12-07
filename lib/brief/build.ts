/**
 * Build a brief cut in the browser: fetch stock, then emit ONE batch of
 * editor actions. Nothing here talks to a Cue media route — stock is
 * searched by query and downloaded through the existing allowlisted proxy,
 * exactly like the Find panel and the assistant's useAsset commands.
 *
 * Editorial decisions this file makes, the way a human editor would:
 *  - beats are fetched in parallel (a 3-minute cut is ~30 shots, serially
 *    that is minutes of waiting);
 *  - a beat whose image doesn't suit the frame gets a treatment: extreme
 *    aspect mismatches sit on a blurred, zoomed copy of themselves instead
 *    of being cropped to nothing;
 *  - rhythm is varied — alternating dissolve/whip/zoom transitions, Ken Burns
 *    that pushes and pulls, a quote card and a picture-in-picture every few
 *    beats so the cut never reads as a slideshow;
 *  - the whole thing lands as a single undo step.
 */

import { downloadAssetFile, findStockCandidates, prepareMediaFile } from "@/lib/assistant/media";
import { uid, type QClip, type QSegment } from "@/lib/quick";
import { makeAudioLayer, makeTextElement } from "@/lib/editor/factories";
import type { ClipEffect } from "@/lib/editor/effects";
import type { EditorAction, EditorCore, EditorElement } from "@/lib/editor/types";
import type { AssetCandidate } from "@/lib/assistant/types";
import { MAX_BRIEF_BEATS, type BriefPlan } from "./types";

export interface BriefProgress {
  (stage: string, done: number, total: number): void;
}

export interface BriefBuild {
  action: EditorAction;
  summary: string[];
  sources: string[];
  missing: string[];
  clips: QClip[];
}

/** How a beat's media is presented on screen. */
type Treatment =
  | { kind: "cover"; motion: "push" | "pull" | "pan-left" | "pan-right" }
  | { kind: "backdrop"; motion: "push" | "pull" }
  | { kind: "pip" }
  | { kind: "quote" };

const TRANSITIONS = ["dissolve", "whip", "zoom", "slide", "dissolve", "whip"] as const;

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/* ------------------------------------------------------------------ */
/* Fetching                                                            */
/* ------------------------------------------------------------------ */

/** Commons originals from modern cameras run to tens of megabytes and the
 *  allowlisted proxy refuses them. The thumbnail service renders any width. */
function sizedCommonsUrl(url: string, width = 1920): string | null {
  let pathname: string;
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== "upload.wikimedia.org") return null;
    pathname = parsed.pathname;
  } catch {
    return null;
  }
  const match = pathname.match(/^\/wikipedia\/commons\/([0-9a-f])\/([0-9a-f]{2})\/(.+)$/i);
  if (!match) return null;
  const [, a, ab, rawName] = match;
  const name = decodeURIComponent(rawName);
  if (!name || /\.(svg|gif)$/i.test(name)) return null;
  return `https://upload.wikimedia.org/wikipedia/commons/thumb/${a}/${ab}/${name}/${width}px-${name}`;
}

async function downloadCandidate(asset: AssetCandidate): Promise<File> {
  const sized = sizedCommonsUrl(asset.url);
  if (!sized) return downloadAssetFile(asset);
  try {
    return await downloadAssetFile({ ...asset, url: sized });
  } catch {
    return downloadAssetFile(asset);
  }
}

interface BeatMedia {
  clip: QClip;
  sourceLabel: string;
}

/**
 * Ask the checker whether an image actually belongs to this beat. Free image
 * search matches words, not meaning — a "portrait" query returns statues — so
 * a vision model scores each candidate before it is downloaded. A failed check
 * is permissive (0.5): the build must never stall on the checker.
 */
async function imageRelevance(
  asset: AssetCandidate,
  query: string,
  caption: string,
): Promise<number> {
  try {
    const res = await fetch("/api/brief/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: asset.url, thumb: asset.thumb ?? "", query, caption }),
    });
    if (!res.ok) return 0.5;
    const data = (await res.json()) as { verdict?: { score?: number }; checked?: boolean };
    if (!data.checked) return 0.5;
    const score = Number(data.verdict?.score);
    return Number.isFinite(score) ? clamp01(score) : 0.5;
  } catch {
    return 0.5;
  }
}

const RELEVANCE_FLOOR = 0.45;

/** Download one beat's media, walking its ranked candidates on failure. */
async function fetchBeat(
  query: string,
  seconds: number,
  used: Set<string>,
  caption = "",
  onReject?: (reason: string) => void,
): Promise<BeatMedia | null> {
  // Commons first: it answers fastest with no key and holds most stills.
  // Openverse joins the fallback so an empty Commons query still fills.
  let candidates = await findStockCandidates(query, "image", 4, ["commons", "openverse"]);
  // Long shot-list phrases ("malala speaking at the united nations crowd")
  // match nothing in a title index. Fall back to shorter slices, then to the
  // subject, so a beat with no media is rare.
  if (candidates.length === 0) {
    const words = query.split(/\s+/).filter(Boolean);
    const slices = [words.slice(0, 3).join(" "), words.slice(0, 2).join(" ")].filter(
      (value) => value.length >= 4 && value !== query,
    );
    for (const slice of slices) {
      candidates = await findStockCandidates(slice, "image", 4, ["commons", "openverse"]);
      if (candidates.length > 0) break;
    }
  }
  // Variant queries ("Swat valley portrait", "Swat valley crowd") often return
  // the SAME top hit, which reads as a slideshow. Prefer a still this cut has
  // not used yet; only fall back to a repeat when nothing else decodes.
  const fresh = candidates.filter((asset) => !used.has(asset.url));
  const pool = fresh.length > 0 ? fresh : candidates;
  const rejected: AssetCandidate[] = [];

  for (const asset of pool) {
    if (used.has(asset.url)) continue;
    // Skip images the checker says are off-subject, unless everything was.
    const score = await imageRelevance(asset, query, caption);
    if (score < RELEVANCE_FLOOR) {
      rejected.push(asset);
      continue;
    }
    // Claim the URL BEFORE awaiting, so a parallel worker fetching the next
    // beat cannot pick the same image. Released again if the download fails.
    used.add(asset.url);
    try {
      const file = await downloadCandidate(asset);
      // The beat length becomes the clip's duration so the source range is
      // always valid, whatever the planner asked for.
      const clip = await prepareMediaFile(file, seconds);
      if (rejected.length > 0) {
        onReject?.(`${query}: skipped ${rejected.length} off-topic image${rejected.length === 1 ? "" : "s"}`);
      }
      return { clip, sourceLabel: asset.sourceLabel };
    } catch {
      used.delete(asset.url);
      /* Next candidate. */
    }
  }

  // Nothing scored well enough: take the least-bad rather than drop the beat.
  if (pool.length > 0 && rejected.length > 0) {
    const asset = pool[0];
    used.add(asset.url);
    try {
      const file = await downloadCandidate(asset);
      const clip = await prepareMediaFile(file, seconds);
      onReject?.(`${query}: no on-topic image, used the closest match`);
      return { clip, sourceLabel: asset.sourceLabel };
    } catch {
      used.delete(asset.url);
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Treatment                                                          */
/* ------------------------------------------------------------------ */

/** Aspect ratio mismatch beyond this is a "backdrop" beat, not a crop. */
const EXTREME_RATIO = 1.9;

function frameAspect(core: EditorCore): number {
  const w = core.customWidth && core.customHeight ? core.customWidth : 0;
  if (w && core.customHeight) return w / core.customHeight;
  const known: Record<string, number> = {
    "16:9": 16 / 9,
    "9:16": 9 / 16,
    "1:1": 1,
    "4:3": 4 / 3,
    "21:9": 21 / 9,
    "yt-1080p": 16 / 9,
    "yt-4k": 16 / 9,
    "yt-shorts": 9 / 16,
    "ig-post": 1,
    "ig-story": 9 / 16,
    tiktok: 9 / 16,
  };
  return known[core.aspect] ?? 16 / 9;
}

/**
 * Decide how a beat reads: most beats are a straight cover shot with varied
 * motion; every 4th takes a picture-in-picture accent; every 5th with a
 * caption becomes a quote card. Images that fight the frame sit on a blurred
 * copy of themselves so nothing is cropped away to nothing.
 */
function treatmentFor(
  index: number,
  clip: { width: number; height: number },
  core: EditorCore,
  caption: string,
): Treatment {
  const source = clip.width > 0 && clip.height > 0 ? clip.width / clip.height : 1;
  const frame = frameAspect(core);
  const ratio = source > frame ? source / frame : frame / source;

  if (caption && index > 0 && index % 5 === 0) return { kind: "quote" };
  if (index > 0 && index % 4 === 0) return { kind: "pip" };
  if (ratio >= EXTREME_RATIO) return { kind: "backdrop", motion: index % 2 === 0 ? "push" : "pull" };

  const motions: Treatment[] = [
    { kind: "cover", motion: "push" },
    { kind: "cover", motion: "pan-left" },
    { kind: "cover", motion: "pull" },
    { kind: "cover", motion: "pan-right" },
  ];
  return motions[index % motions.length];
}

/** Vertical frames read better with the title above the platform UI. */
function titleY(aspect: string): number {
  return aspect === "9:16" || aspect === "ig-story" || aspect === "tiktok" ? 0.32 : 0.42;
}

/**
 * A designed caption, not a default text box: an accent-tinted title, a
 * lower-third bar with proper margins for body beats, and a centred card for
 * quotes. All values are frame-relative so they hold at any aspect.
 */
function styledCaption(
  text: string,
  start: number,
  options: { index: number; aspect: string; beatSeconds: number; isQuote: boolean },
): EditorElement {
  const vertical = options.aspect === "9:16" || options.aspect === "ig-story" || options.aspect === "tiktok";
  const base = makeTextElement(text, start, "caption");
  if (options.index === 0) {
    // Title: big, bold, upper third, no box — the poster of the film.
    return {
      ...base,
      kind: "text",
      label: "Title",
      fontSize: vertical ? 0.075 : 0.062,
      y: titleY(options.aspect),
      bold: true,
      background: false,
      align: "center",
      animation: "none",
    };
  }
  if (options.isQuote) {
    return {
      ...base,
      kind: "text",
      label: "Quote",
      fontSize: vertical ? 0.062 : 0.05,
      y: 0.5,
      bold: true,
      background: false,
      align: "center",
      animation: "none",
    };
  }
  // Body beat: a lower third with a dark bar, safe-area margins.
  return {
    ...base,
    kind: "caption",
    label: "Caption",
    fontSize: vertical ? 0.045 : 0.034,
    y: 0.86,
    background: true,
    align: "center",
    animation: "none",
  };
}

/**
 * Pop-in / rise / settle keyframes for a caption element. The renderer
 * evaluates element keyframes, so animating scale and opacity here gives real
 * text motion end to end (preview and export).
 */
function captionAnimation(element: EditorElement, start: number, span: number): EditorAction[] {
  const in_ = (property: "scale" | "opacity" | "y", time: number, value: number, interpolation: "easeOut" | "linear" = "easeOut") => ({
    type: "addKeyframe" as const,
    keyframe: { id: uid("kf"), targetId: element.id, property, time, value, interpolation },
  });
  const title = element.label === "Title" || element.label === "Quote";
  if (title) {
    // Titles rise and settle; quotes breathe slowly across the card.
    const zoomFrom = element.label === "Quote" ? 1 : 1.06;
    return [
      in_("scale", start, zoomFrom),
      in_("scale", start + (element.label === "Quote" ? span * 2 : span * 0.6), 1),
    ];
  }
  // Body: a quick pop with a small rise, then a fade out at the end.
  const end = start + Math.max(0.5, span * 2);
  return [
    in_("opacity", start, 0),
    in_("opacity", start + 0.25, 1),
    in_("scale", start, 0.86),
    in_("scale", start + 0.35, 1),
    in_("y", start, element.y - 0.02),
    in_("y", start + 0.35, element.y, "linear"),
    in_("opacity", end - 0.3, 1),
    in_("opacity", end, 0),
  ];
}

function blurEffect(intensity: number): ClipEffect[] {
  return [{ id: uid("fx"), type: "blur", enabled: true, intensity, params: {} }];
}

/* ------------------------------------------------------------------ */
/* Build                                                              */
/* ------------------------------------------------------------------ */

export async function buildBrief(
  plan: BriefPlan,
  core: EditorCore,
  onProgress?: BriefProgress,
): Promise<BriefBuild> {
  const beats = plan.beats.slice(0, MAX_BRIEF_BEATS);
  const total = beats.length + (plan.music ? 1 : 0);
  const summary: string[] = [];
  const sources = new Set<string>();
  const missing: string[] = [];
  const pictureClips: QClip[] = [];

  onProgress?.("Finding media for every beat", 0, total);

  // Parallel fetch with a small concurrency window: providers rate-limit, and
  // one slow host must not stall the whole cut.
  const fetched: (BeatMedia | null)[] = new Array(beats.length).fill(null);
  const usedImages = new Set<string>();
  const rejections: string[] = [];
  const onReject = (reason: string) => rejections.push(reason);
  let done = 0;
  let cursorIndex = 0;
  const worker = async () => {
    while (cursorIndex < beats.length) {
      const index = cursorIndex++;
      const beat = beats[index];
      fetched[index] = await fetchBeat(beat.query, beat.seconds, usedImages, beat.caption, onReject);
      done += 1;
      onProgress?.(`Fetched ${done} of ${beats.length} beats`, Math.min(done, beats.length), total);
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, beats.length) }, () => worker()));

  const actions: EditorAction[] = [];
  const segments: QSegment[] = [];
  const captions: EditorElement[] = [];
  const overlays: EditorElement[] = [];
  let cursor = 0;
  let placed = 0;
  let previousBackdropId: string | null = null;
  let previousVisibleId: string | null = null;

  for (let index = 0; index < beats.length; index += 1) {
    const media = fetched[index];
    const beat = beats[index];
    if (!media) {
      missing.push(beat.query);
      continue;
    }
    const { clip } = media;
    pictureClips.push(clip);
    sources.add(media.sourceLabel);
    const treatment = treatmentFor(index, clip, core, beat.caption);

    if (treatment.kind === "quote") {
      // A quote card breaks the rhythm: no image, just type on the frame.
      const card = styledCaption(beat.caption, cursor + 0.15, {
        index,
        aspect: core.aspect,
        beatSeconds: beat.seconds,
        isQuote: true,
      });
      card.duration = beat.seconds;
      card.text = beat.caption;
      card.label = "Quote";
      captions.push(card);
      actions.push({ type: "addElement", element: card });
      actions.push(...captionAnimation(card, cursor + 0.15, Math.min(1.5, beat.seconds / 2)));
      previousVisibleId = null;
      cursor += beat.seconds;
      placed += 1;
      continue;
    }

    const segmentId = uid("seg");
    segments.push({ id: segmentId, clipId: clip.id, in: 0, out: beat.seconds });

    // Backdrop treatment: the sharp copy sits contained on V1, and a blurred,
    // zoomed copy of the SAME image fills the frame behind it as a V2 overlay
    // element. (A second V1 segment would be sequential — it would stretch the
    // timeline instead of compositing.)
    if (treatment.kind === "backdrop") {
      const sourceAspect = clip.width > 0 && clip.height > 0 ? clip.width / clip.height : 1;
      const contain = Math.min(sourceAspect, frameAspect(core)) / Math.max(sourceAspect, frameAspect(core));
      const sharpId = uid("seg");
      segments.push({
        id: sharpId,
        clipId: clip.id,
        in: 0,
        out: beat.seconds,
        fx: { scale: Math.max(0.2, Math.min(1, contain)) },
      });
      const backdrop: EditorElement = {
        id: uid("el"),
        kind: "image",
        label: clip.name,
        clipId: clip.id,
        sourceIn: 0,
        start: cursor,
        duration: beat.seconds,
        x: 0.5,
        y: 0.5,
        // Overlay media renders at 36% of the frame; 2.8× covers it.
        scale: 2.8,
        opacity: 1,
        rotation: 0,
        animation: "none",
        filter: "none",
        effects: blurEffect(0.6),
      };
      actions.push({ type: "addElement", element: backdrop });
      overlays.push(backdrop);
      const push = (property: "scale" | "x", time: number, value: number) => ({
        type: "addKeyframe" as const,
        keyframe: { id: uid("kf"), targetId: sharpId, property, time, value, interpolation: "easeInOut" as const },
      });
      actions.push(
        push("scale", cursor, Math.max(0.2, Math.min(1, contain)) * 0.94),
        push("scale", cursor + beat.seconds, Math.max(0.2, Math.min(1, contain))),
        push("x", cursor, -0.01),
        push("x", cursor + beat.seconds, 0.01),
      );
    } else if (treatment.kind === "cover") {
      // Ken Burns: push-in, pull-out or a slow lateral pan.
      const drift = (property: "scale" | "x" | "y", time: number, value: number) => ({
        type: "addKeyframe" as const,
        keyframe: { id: uid("kf"), targetId: segmentId, property, time, value, interpolation: "easeInOut" as const },
      });
      if (treatment.motion === "push") {
        actions.push(drift("scale", cursor, 1.02), drift("scale", cursor + beat.seconds, 1.1));
      } else if (treatment.motion === "pull") {
        actions.push(drift("scale", cursor, 1.12), drift("scale", cursor + beat.seconds, 1.02));
      } else {
        const from = treatment.motion === "pan-left" ? 0.02 : -0.02;
        const to = treatment.motion === "pan-left" ? -0.02 : 0.02;
        actions.push(
          drift("scale", cursor, 1.05),
          drift("x", cursor, from),
          drift("x", cursor + beat.seconds, to),
        );
      }
    }

    // Transitions vary by beat instead of every cut dissolving.
    if (previousVisibleId) {
      actions.push({
        type: "addTransition",
        transition: {
          id: uid("tr"),
          fromId: previousVisibleId,
          toId: segmentId,
          type: TRANSITIONS[index % TRANSITIONS.length],
          duration: index % 3 === 0 ? 0.5 : 0.3,
          params: {},
        },
      });
    }

    // Picture-in-picture accent: the NEXT beat's image as a corner overlay,
    // previewing where the cut is going.
    if (treatment.kind === "pip") {
      let next = fetched[index + 1];
      // Skip the accent when it is the same image as the beat underneath it.
      if (next && next.clip.url === clip.url) next = null;
      if (next) {
        const corner = index % 8 === 4 ? { x: 0.78, y: 0.24 } : { x: 0.22, y: 0.78 };
        const element: EditorElement = {
          id: uid("el"),
          kind: "image",
          label: next.clip.name,
          clipId: next.clip.id,
          sourceIn: 0,
          start: cursor + 0.3,
          duration: Math.max(1.5, beat.seconds - 0.8),
          x: corner.x,
          y: corner.y,
          scale: 0.42,
          opacity: 1,
          rotation: 0,
          animation: "fade",
          filter: "none",
        };
        overlays.push(element);
        actions.push({ type: "addElement", element });
        if (!pictureClips.some((c) => c.id === next.clip.id)) pictureClips.push(next.clip);
      }
    }

    if (beat.caption) {
      const element = styledCaption(beat.caption, cursor + 0.25, {
        index,
        aspect: core.aspect,
        beatSeconds: beat.seconds,
        isQuote: false,
      });
      captions.push(element);
      actions.push({ type: "addElement", element });
      // Animate the text in: captions that just appear read as a document,
      // not an edit. Pop, hold, fade — all as keyframes on the element.
      actions.push(...captionAnimation(element, cursor + 0.25, Math.min(1.2, beat.seconds / 2)));
    }

    previousVisibleId = segmentId;
    previousBackdropId = null;
    cursor += beat.seconds;
    placed += 1;
  }

  if (plan.music) {
    onProgress?.("Finding music", total, total);
    const track = await findMusic(plan.music);
    if (track) {
      const layer = makeAudioLayer(track.clip.id, 0, Math.min(Math.max(cursor, 10), track.clip.duration), 1);
      layer.volume = 0.5;
      layer.fadeIn = 2;
      layer.fadeOut = 2;
      actions.push({ type: "addMedia", clips: [track.clip], segments: [] });
      actions.push({ type: "addAudioLayer", layer });
      sources.add(track.sourceLabel);
      summary.push(`Music: “${track.clip.name}”.`);
    }
  }

  if (rejections.length > 0) {
    summary.push(
      `Checked ${beats.length} beats against their captions; ${rejections.length} skipped off-topic images.`,
    );
  }

  // The picture arrives as one addMedia; everything else animates it.
  if (pictureClips.length > 0) {
    actions.unshift({ type: "addMedia", clips: pictureClips, segments });
  }

  const cards = captions.filter((c) => c.label === "Quote card").length;
  summary.unshift(
    `Laid ${placed} beats across ${cursor.toFixed(0)}s` +
      (cards ? ` (${cards} quote ${cards === 1 ? "card" : "cards"}` : "") +
      (overlays.length ? `${cards ? ", " : " ("}${overlays.length} overlay${overlays.length === 1 ? "" : "s"})` : "") +
      (cards || overlays.length ? ")" : "") +
      (missing.length ? ` — no free media for: ${missing.join(", ")}` : "") +
      ".",
  );

  return { action: { type: "batch", actions }, summary, sources: [...sources], missing, clips: pictureClips };
}

async function findMusic(query: string): Promise<BeatMedia | null> {
  try {
    const candidates = await findStockCandidates(query, "audio", 3);
    for (const asset of candidates) {
      try {
        const file = await downloadAssetFile(asset);
        const clip = await prepareMediaFile(file, asset.duration ?? undefined);
        return { clip, sourceLabel: asset.sourceLabel };
      } catch {
        /* Next candidate. */
      }
    }
  } catch {
    /* No music is a fine outcome. */
  }
  return null;
}