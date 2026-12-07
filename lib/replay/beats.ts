/**
 * Deterministic beat/onset detection. Runs entirely in the browser: the video
 * blob is decoded with WebAudio and the envelope is analysed with a small FFT
 * plus autocorrelation. No model, no network, no media bytes leave the page.
 */

import { clamp, type BeatMap } from "./types";

/** Structural subset of AudioBuffer so this stays testable without a DOM. */
export interface DecodedAudio {
  numberOfChannels: number;
  length: number;
  sampleRate: number;
  getChannelData(index: number): Float32Array;
}

const FFT_SIZE = 1024;
const HOP_SIZE = 512;
const MIN_BPM = 60;
const MAX_BPM = 200;

/** In-place iterative radix-2 FFT. */
function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < len / 2; j += 1) {
        const evenRe = re[i + j];
        const evenIm = im[i + j];
        const oddIndex = i + j + len / 2;
        const oddRe = re[oddIndex] * wRe - im[oddIndex] * wIm;
        const oddIm = re[oddIndex] * wIm + im[oddIndex] * wRe;
        re[i + j] = evenRe + oddRe;
        im[i + j] = evenIm + oddIm;
        re[oddIndex] = evenRe - oddRe;
        im[oddIndex] = evenIm - oddIm;
        const nextRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextRe;
      }
    }
  }
}

export function monoMix(audio: DecodedAudio): Float32Array {
  const out = new Float32Array(audio.length);
  if (audio.numberOfChannels <= 0) return out;
  for (let channel = 0; channel < audio.numberOfChannels; channel += 1) {
    const data = audio.getChannelData(channel);
    for (let i = 0; i < out.length; i += 1) out[i] += data[i] ?? 0;
  }
  const scale = 1 / audio.numberOfChannels;
  for (let i = 0; i < out.length; i += 1) out[i] *= scale;
  return out;
}

/** Positive spectral flux — rises on onsets, stays flat on sustained tones. */
export function onsetEnvelope(audio: DecodedAudio): { values: Float32Array; hopSeconds: number } {
  const mono = monoMix(audio);
  const hopSeconds = HOP_SIZE / Math.max(1, audio.sampleRate);
  const frames = Math.max(1, Math.floor((mono.length - FFT_SIZE) / HOP_SIZE) + 1);
  const values = new Float32Array(frames);

  const window = new Float32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i += 1) {
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1));
  }
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const bins = FFT_SIZE / 2;
  const raw = new Float32Array(frames);
  // Slowly decaying per-bin floor. A steady tone leaks between FFT bins and
  // would otherwise create a perfectly periodic (and completely false) flux.
  const floor = new Float32Array(bins);

  for (let frame = 0; frame < frames; frame += 1) {
    const start = frame * HOP_SIZE;
    for (let i = 0; i < FFT_SIZE; i += 1) {
      re[i] = (mono[start + i] ?? 0) * window[i];
      im[i] = 0;
    }
    fft(re, im);

    let flux = 0;
    for (let k = 1; k < bins; k += 1) {
      const magnitude = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      const baseline = floor[k];
      if (magnitude > baseline * 1.3 + 0.02) flux += magnitude - baseline;
      floor[k] = Math.max(magnitude, baseline * 0.98);
    }
    raw[frame] = flux;
  }

  // Robust normalisation with an absolute floor: near-silence and steady
  // tones must not be amplified into a beat grid.
  const sorted = Float32Array.from(raw).sort();
  // Onsets are sparse, so the 95th percentile can still be zero in a real
  // beat track. The 99th percentile lands inside the transient frames.
  const p99 = sorted[Math.floor(sorted.length * 0.99)] ?? 0;
  if (p99 > 0.1) {
    for (let i = 0; i < frames; i += 1) values[i] = clamp(raw[i] / p99, 0, 1);
  }
  return { values, hopSeconds };
}

function envelopeAt(values: Float32Array, position: number): number {
  const index = Math.floor(position);
  const fraction = position - index;
  const a = values[index] ?? 0;
  const b = values[index + 1] ?? a;
  return a + (b - a) * fraction;
}

export interface DetectedGrid {
  bpm: number;
  offset: number;
  confidence: number;
  times: number[];
}

/**
 * Count distinct transient peaks. A single loud attack (e.g. AAC encoder
 * startup on a steady tone) can still autocorrelate into a plausible BPM, so
 * a grid is only credible when the waveform contains several real onsets.
 */
function countOnsets(values: Float32Array, hopSeconds: number): number {
  // At 200 BPM the fastest legal beat spacing is 0.3s; treat closer peaks as
  // one onset rather than counting every frame of the same attack.
  const minGap = Math.max(1, Math.floor(60 / MAX_BPM / hopSeconds));
  let count = 0;
  let last = -Infinity;
  for (let i = 1; i < values.length - 1; i += 1) {
    const value = values[i];
    if (value < 0.3 || value <= values[i - 1] || value < values[i + 1]) continue;
    if (i - last < minGap) continue;
    count += 1;
    last = i;
  }
  return count;
}

/** Autocorrelation beat-grid search over 60–200 BPM, with phase detection. */
export function detectGrid(values: Float32Array, hopSeconds: number, duration: number): DetectedGrid | null {
  if (values.length < 16) return null;
  if (countOnsets(values, hopSeconds) < 4) return null;
  const minLag = Math.max(2, Math.floor(60 / MAX_BPM / hopSeconds));
  const maxLag = Math.min(Math.floor(values.length / 3), Math.ceil(60 / MIN_BPM / hopSeconds));
  if (maxLag <= minLag) return null;

  const correlation = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let sum = 0;
    let count = 0;
    for (let i = 0; i + lag < values.length; i += 1) {
      sum += values[i] * values[i + lag];
      count += 1;
    }
    const normalised = count > 0 ? sum / count : 0;
    const bpm = 60 / (lag * hopSeconds);
    // A mild prior around 120 BPM breaks ties between equally plausible grids.
    const prior = clamp(1 - 0.18 * Math.abs(Math.log(bpm / 120)) / Math.LN2, 0.7, 1);
    correlation[lag] = normalised * prior;
  }

  let bestLag = minLag;
  for (let lag = minLag + 1; lag <= maxLag; lag += 1) {
    if (correlation[lag] > correlation[bestLag]) bestLag = lag;
  }
  const peak = correlation[bestLag];
  if (peak <= 0.0001) return null;

  let bpm = 60 / (bestLag * hopSeconds);
  // Resolve the usual half/double-time ambiguity of autocorrelation.
  if (bpm < 80 && bpm * 2 <= 180) {
    const doubled = Math.round(bestLag / 2);
    if (doubled >= minLag && correlation[doubled] >= peak * 0.55) {
      bpm *= 2;
      bestLag = doubled;
    }
  } else if (bpm > 170) {
    const halved = Math.min(maxLag, bestLag * 2);
    if (correlation[halved] >= peak * 0.55) {
      bpm /= 2;
      bestLag = halved;
    }
  }

  const period = 60 / bpm / hopSeconds;
  let totalEnergy = 0;
  for (let i = 0; i < values.length; i += 1) totalEnergy += values[i];
  const meanEnergy = totalEnergy / Math.max(1, values.length);

  let offsetFrames = 0;
  let bestPhase = -Infinity;
  for (let candidate = 0; candidate < Math.ceil(period); candidate += 1) {
    let score = 0;
    let count = 0;
    for (let position = candidate; position < values.length; position += period) {
      score += envelopeAt(values, position);
      count += 1;
    }
    score /= Math.max(1, count);
    if (score > bestPhase) {
      bestPhase = score;
      offsetFrames = candidate;
    }
  }

  const times: number[] = [];
  const first = offsetFrames * hopSeconds;
  for (let time = first; time < duration; time += 60 / bpm) {
    times.push(Math.min(duration, Number(time.toFixed(4))));
    if (times.length > 4096) break;
  }

  const phaseStrength = meanEnergy > 0 ? clamp(bestPhase / meanEnergy, 0, 1) : 0;
  const confidence = clamp(Math.min(1, peak * 8) * 0.6 + phaseStrength * 0.4, 0, 1);
  if (times.length < 2) return null;
  return { bpm: Number(bpm.toFixed(2)), offset: Number(first.toFixed(4)), confidence, times };
}

/** Visual fallback: use detected cut points as a coarse rhythmic grid. */
export function gridFromVisualMarks(marks: number[], duration: number): DetectedGrid | null {
  const unique = [...new Set(marks.map((time) => Number(time.toFixed(3))))]
    .filter((time) => time > 0.05 && time < duration)
    .sort((a, b) => a - b);
  if (unique.length < 2) return null;

  const gaps = unique.slice(1).map((time, index) => time - unique[index]).filter((gap) => gap > 0.08);
  if (!gaps.length) return null;
  const sorted = [...gaps].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const bpm = clamp(60 / median, MIN_BPM, MAX_BPM);
  const step = 60 / bpm;
  const times: number[] = [];
  for (let time = unique[0]; time < duration; time += step) {
    times.push(Math.min(duration, Number(time.toFixed(4))));
    if (times.length > 4096) break;
  }
  return { bpm: Number(bpm.toFixed(2)), offset: unique[0], confidence: 0.25, times };
}

/** Decode audio from a video blob. Returns null when the browser cannot decode it. */
export async function decodeAudio(blob: Blob): Promise<DecodedAudio | null> {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  let context: AudioContext | null = null;
  try {
    context = new Ctor();
    // decodeAudioData detaches its input buffer, so hand it a private copy.
    const bytes = await blob.arrayBuffer();
    return await context.decodeAudioData(bytes.slice(0));
  } catch {
    return null;
  } finally {
    if (context) void context.close().catch(() => undefined);
  }
}

export async function analyzeBeats(input: {
  blob: Blob | null;
  duration: number;
  visualMarks: number[];
  onProgress?: (percent: number, label: string) => void;
}): Promise<BeatMap> {
  const { blob, duration, visualMarks, onProgress } = input;
  let grid: DetectedGrid | null = null;
  let source: BeatMap["source"] = "none";

  if (blob) {
    onProgress?.(0, "Decoding reference audio");
    const audio = await decodeAudio(blob);
    if (audio) {
      onProgress?.(40, "Reading onset envelope");
      const { values, hopSeconds } = onsetEnvelope(audio);
      onProgress?.(70, "Estimating beat grid");
      grid = detectGrid(values, hopSeconds, duration);
      if (grid) source = "audio";
    }
  }

  if (!grid) {
    grid = gridFromVisualMarks(visualMarks, duration);
    if (grid) source = "visual";
  }
  if (!grid) {
    return { bpm: 0, confidence: 0, offset: 0, times: [], downbeats: [], source };
  }

  return {
    bpm: grid.bpm,
    confidence: Number(grid.confidence.toFixed(3)),
    offset: grid.offset,
    times: grid.times,
    downbeats: grid.times.map((_, index) => index).filter((index) => index % 4 === 0),
    source,
  };
}
