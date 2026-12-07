/**
 * Browser-side frame sampling for imported clips. A still is pulled at every
 * `interval` seconds (plus the opening frame) so the vision model can read
 * what the clip actually shows; the frames stay in this page and are only
 * sent onward when the user has supplied a key, exactly like Describe clip.
 */

import { canvasToBlob } from "@/lib/cloudMedia";

export interface SampledStill {
  at: number;
  blob: Blob;
}

/** Open a video element and wait until it can be seeked. */
function openVideo(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const timer = window.setTimeout(() => {
      video.removeAttribute("src");
      reject(new Error("The clip took too long to open."));
    }, 20_000);
    video.onloadeddata = () => {
      window.clearTimeout(timer);
      resolve(video);
    };
    video.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error("The clip could not be decoded in this browser."));
    };
    video.src = url;
  });
}

function seekTo(video: HTMLVideoElement, time: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      video.removeEventListener("seeked", onSeeked);
      resolve(false);
    }, 2500);
    const onSeeked = () => {
      window.clearTimeout(timer);
      video.removeEventListener("seeked", onSeeked);
      resolve(true);
    };
    video.addEventListener("seeked", onSeeked);
    try {
      video.currentTime = time;
    } catch {
      window.clearTimeout(timer);
      video.removeEventListener("seeked", onSeeked);
      resolve(false);
    }
  });
}

function release(video: HTMLVideoElement) {
  video.removeAttribute("src");
  try {
    video.load();
  } catch {
    /* ignore */
  }
}

/**
 * Stills at 0s and then every `interval` seconds, capped at `limit` frames.
 * Returns JPEG blobs; a frame that will not render is skipped rather than
 * failing the whole import.
 */
export async function sampleStills(
  url: string,
  duration: number,
  interval = 10,
  limit = 12,
  onProgress?: (done: number, total: number) => void,
): Promise<SampledStill[]> {
  if (typeof document === "undefined" || duration <= 0) return [];

  const span = Math.max(0.2, duration - 0.05);
  const times: number[] = [];
  if (span >= 2) times.push(0.1);
  for (let t = interval; t <= span && times.length < limit; t += interval) times.push(Math.min(t, span));
  if (times.length === 0) times.push(span / 2);

  let video: HTMLVideoElement;
  try {
    video = await openVideo(url);
  } catch {
    return [];
  }

  const W = 480;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const stills: SampledStill[] = [];
  try {
    if (!ctx) return [];
    for (let i = 0; i < times.length; i += 1) {
      onProgress?.(i, times.length);
      if (!(await seekTo(video, times[i]))) continue;
      const height = video.videoHeight && video.videoWidth
        ? Math.max(1, Math.round((W * video.videoHeight) / video.videoWidth))
        : Math.round((W * 9) / 16);
      canvas.width = W;
      canvas.height = height;
      try {
        ctx.drawImage(video, 0, 0, W, height);
        const blob = await canvasToBlob(canvas, "image/jpeg", 0.72);
        stills.push({ at: Number(times[i].toFixed(2)), blob });
      } catch {
        /* Skip a frame the browser refuses to paint. */
      }
    }
    onProgress?.(times.length, times.length);
  } finally {
    release(video);
  }
  return stills;
}