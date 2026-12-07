/**
 * Deterministic media analysis for the auto-edit tools. Everything here runs
 * in the browser on the user's own media: audio is decoded with WebAudio and
 * frames are sampled into a small canvas. No model, no network, no media bytes
 * leave the page — the same contract as beat detection and the reference
 * replay analyser.
 */

import { detectBeats } from "@/lib/editor/audioTools";
import { decodeAudio, detectGrid, monoMix, onsetEnvelope, type DecodedAudio } from "@/lib/replay/beats";
import type { QClip } from "@/lib/quick";

/** RMS level per hop, in dBFS (−100..0). */
export interface Envelope {
  values: Float32Array;
  /** Seconds between consecutive values. */
  hop: number;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

const dbOf = (rms: number) => (rms > 0 ? Math.max(-100, 20 * Math.log10(rms)) : -100);

/**
 * Fetch a clip's bytes from its object URL. Object URLs die when the page
 * reloads and are rebuilt from IndexedDB by the editor, so inside a live
 * session this always succeeds; failures fall back to waveform peaks.
 */
export async function fetchBlob(url: string): Promise<Blob | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.blob();
  } catch {
    return null;
  }
}

/**
 * RMS envelope at ~50 ms resolution from decoded audio. Peak-to-RMS keeps the
 * threshold in honest dBFS instead of guessing from normalised waveform peaks.
 */
export function rmsEnvelope(audio: DecodedAudio, hop = 0.05, windowSec = 0.1): Envelope {
  const mono = monoMix(audio);
  const sampleRate = Math.max(1, audio.sampleRate);
  const win = Math.max(2, Math.floor(windowSec * sampleRate));
  const step = Math.max(1, Math.floor(hop * sampleRate));
  const frames = Math.max(1, Math.ceil(mono.length / step));
  const values = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame += 1) {
    const start = frame * step;
    const end = Math.min(mono.length, start + win);
    let sum = 0;
    let count = 0;
    for (let i = start; i < end; i += 2) {
      sum += (mono[i] ?? 0) * (mono[i] ?? 0);
      count += 1;
    }
    values[frame] = dbOf(count > 0 ? Math.sqrt(sum / count) : 0);
  }
  return { values, hop: step / sampleRate };
}

/** Coarse envelope from the waveform peaks decoded at import (fallback). */
export function envelopeFromPeaks(peaks: number[], duration: number): Envelope | null {
  if (!peaks.length || duration <= 0) return null;
  const values = new Float32Array(peaks.length);
  for (let i = 0; i < peaks.length; i += 1) values[i] = dbOf(peaks[i] ?? 0);
  return { values, hop: duration / peaks.length };
}

/**
 * Decode a clip into an envelope. Video files decode too — decodeAudioData
 * reads their audio track — so silence removal works on talking-head footage
 * without a separate audio import.
 */
export async function envelopeForClip(clip: QClip): Promise<Envelope | null> {
  const blob = await fetchBlob(clip.url);
  if (blob) {
    const audio = await decodeAudio(blob);
    if (audio) return rmsEnvelope(audio);
  }
  return envelopeFromPeaks(clip.peaks ?? [], clip.duration);
}

export interface SilenceOptions {
  /** 0 (conservative — only obvious dead air) .. 1 (aggressive). */
  sensitivity?: number;
  /** Shortest span worth a cut, seconds. */
  minSilence?: number;
  /** Breathing room kept on each side of every cut, seconds. */
  pad?: number;
  /** Source-time window to analyse. */
  from?: number;
  to?: number;
}

/**
 * Quiet spans inside a source-time window, in the same coordinates. The
 * threshold floats above the clip's own quiet floor (15th percentile) so
 * quiet recordings and loud ones both work; an absolute −30 dBFS cap keeps
 * real speech from ever reading as silence.
 */
export function silentSpans(env: Envelope, opts: SilenceOptions = {}): { from: number; to: number }[] {
  const sensitivity = clamp01(opts.sensitivity ?? 0.5);
  const minSilence = Math.max(0.2, opts.minSilence ?? 0.5);
  const pad = Math.max(0, opts.pad ?? 0.12);
  const windowFrom = Math.max(0, opts.from ?? 0);
  const windowTo = Math.max(windowFrom, Math.min(env.hop * env.values.length, opts.to ?? env.hop * env.values.length));
  if (env.values.length === 0) return [];

  const sorted = Float32Array.from(env.values).sort();
  const floor = sorted[Math.floor(sorted.length * 0.15)] ?? -60;
  const margin = 5 + sensitivity * 13;
  const threshold = Math.min(floor + margin, -30);

  const startIndex = Math.max(0, Math.floor(windowFrom / env.hop));
  const endIndex = Math.min(env.values.length, Math.max(startIndex + 1, Math.ceil(windowTo / env.hop)));
  const spans: { from: number; to: number }[] = [];
  let runStart = -1;

  const closeRun = (endIndexValue: number) => {
    if (runStart < 0) return;
    const from = runStart * env.hop + pad;
    const to = endIndexValue * env.hop - pad;
    if (to - from >= minSilence) {
      spans.push({ from: Math.max(windowFrom, from), to: Math.min(windowTo, to) });
    }
    runStart = -1;
  };

  for (let i = startIndex; i < endIndex; i += 1) {
    const quiet = (env.values[i] ?? 0) <= threshold;
    if (quiet && runStart < 0) runStart = i;
    if (!quiet) closeRun(i);
  }
  closeRun(endIndex);
  return spans;
}

/** Mean loudness of a source-time window, normalised 0..1 for ranking. */
export function energyScore(env: Envelope, from: number, to: number): number {
  const start = Math.max(0, Math.floor(from / env.hop));
  const end = Math.min(env.values.length, Math.max(start + 1, Math.ceil(to / env.hop)));
  let sum = 0;
  let count = 0;
  for (let i = start; i < end; i += 1) {
    sum += env.values[i] ?? -100;
    count += 1;
  }
  const mean = count > 0 ? sum / count : -100;
  return clamp01((mean + 55) / 45);
}

export interface BeatGridInfo {
  times: number[];
  bpm: number;
  confidence: number;
}

/**
 * Beat times for a clip. A fresh WebAudio decode runs the full spectral-flux
 * detector; the import-time waveform peaks back it up when the blob cannot be
 * decoded (exotic codecs) or the URL is gone.
 */
export async function beatTimesForClip(clip: QClip): Promise<BeatGridInfo | null> {
  const blob = await fetchBlob(clip.url);
  if (blob) {
    const audio = await decodeAudio(blob);
    if (audio) {
      const { values, hopSeconds } = onsetEnvelope(audio);
      const grid = detectGrid(values, hopSeconds, clip.duration);
      if (grid) return { times: grid.times, bpm: grid.bpm, confidence: grid.confidence };
    }
  }
  if (clip.peaks?.length && clip.duration > 0) {
    const beats = detectBeats(clip.peaks, clip.duration);
    if (beats.length >= 4) {
      const gaps = beats
        .slice(1)
        .map((time, index) => time - beats[index])
        .filter((gap) => gap > 0.05)
        .sort((a, b) => a - b);
      const period = gaps[Math.floor(gaps.length / 2)] || 0.5;
      return { times: beats, bpm: Math.round(60 / period), confidence: 0.4 };
    }
  }
  return null;
}

/**
 * Hard scene changes in a video clip's source range, by luma-histogram and
 * pixel difference over ~3 fps samples. Returns source-time cut points.
 */
export async function detectSceneCuts(
  url: string,
  from: number,
  to: number,
  onProgress?: (percent: number) => void,
): Promise<number[]> {
  if (typeof document === "undefined") return [];
  const span = Math.max(0.1, to - from);
  if (span < 0.5) return [];

  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const cuts: number[] = [];

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("Timed out loading the clip")), 8000);
      video.onloadeddata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error("The clip could not be decoded"));
      };
      video.src = url;
    });

    const W = 48;
    const H = 27;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return [];

    const samples = Math.min(240, Math.max(8, Math.floor(span * 3)));
    const step = span / samples;

    const seekTo = (time: number) =>
      new Promise<boolean>((resolve) => {
        const timer = window.setTimeout(() => {
          video.removeEventListener("seeked", onSeeked);
          resolve(false);
        }, 1200);
        const onSeeked = () => {
          window.clearTimeout(timer);
          video.removeEventListener("seeked", onSeeked);
          resolve(true);
        };
        video.addEventListener("seeked", onSeeked);
        try {
          video.currentTime = Math.min(Math.max(0, time), Math.max(0, to - 0.05));
        } catch {
          window.clearTimeout(timer);
          video.removeEventListener("seeked", onSeeked);
          resolve(false);
        }
      });

    const grab = () => {
      ctx.drawImage(video, 0, 0, W, H);
      const { data } = ctx.getImageData(0, 0, W, H);
      const pixels = new Float32Array(W * H);
      const hist = new Float32Array(16);
      for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
        const luma = 0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0);
        pixels[p] = luma;
        hist[Math.min(15, Math.floor(luma / 16))] += 1;
      }
      for (let bin = 0; bin < 16; bin += 1) hist[bin] /= W * H;
      return { pixels, hist };
    };

    let previous: { pixels: Float32Array; hist: Float32Array } | null = null;
    const diffs: { time: number; diff: number }[] = [];
    for (let i = 0; i < samples; i += 1) {
      onProgress?.(Math.round((i / samples) * 100));
      const time = from + (i + 0.5) * step;
      if (!(await seekTo(time))) continue;
      let current: { pixels: Float32Array; hist: Float32Array };
      try {
        current = grab();
      } catch {
        continue;
      }
      if (previous) {
        let pixelDiff = 0;
        for (let p = 0; p < current.pixels.length; p += 1) {
          pixelDiff += Math.abs((current.pixels[p] ?? 0) - (previous.pixels[p] ?? 0));
        }
        pixelDiff = pixelDiff / current.pixels.length / 255;
        let histDiff = 0;
        for (let bin = 0; bin < 16; bin += 1) histDiff += Math.abs((current.hist[bin] ?? 0) - (previous.hist[bin] ?? 0));
        histDiff *= 0.5;
        diffs.push({ time, diff: pixelDiff * 0.55 + histDiff * 0.45 });
      }
      previous = current;
    }

    if (diffs.length < 2) return [];
    const sorted = diffs.map((entry) => entry.diff).sort((a, b) => a - b);
    const p80 = sorted[Math.floor(sorted.length * 0.8)] ?? 0;
    // A hard cut is a clear outlier, not merely the largest diff on screen.
    const threshold = Math.max(0.11, p80 * 1.8 + 0.03);
    let lastCut = -Infinity;
    for (const entry of diffs) {
      if (entry.diff > threshold && entry.time - lastCut >= 0.4) {
        cuts.push(Number(entry.time.toFixed(3)));
        lastCut = entry.time;
      }
    }
    return cuts;
  } catch {
    return cuts;
  } finally {
    video.removeAttribute("src");
    try {
      video.load();
    } catch {
      /* ignore */
    }
  }
}
