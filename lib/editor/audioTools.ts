/**
 * Audio analysis helpers used by beat sync. Waveform peaks are already decoded
 * locally on import, so detection never needs to upload audio.
 */

/** Estimated tempo from the autocorrelation of the onset envelope. */
export function estimateBpm(peaks: number[], duration: number): number {
  if (!peaks.length || duration <= 0) return 120;
  const envelope = peaks.map((value, index) => {
    const previous = peaks[Math.max(0, index - 2)];
    return Math.max(0, value - previous);
  });
  const mean = envelope.reduce((sum, value) => sum + value, 0) / envelope.length;
  const centred = envelope.map((value) => value - mean);
  const secondsPerBucket = duration / peaks.length;
  let bestLag = 0;
  let bestScore = -Infinity;
  const minLag = Math.max(2, Math.floor(0.3 / secondsPerBucket));
  const maxLag = Math.min(peaks.length - 2, Math.ceil(1.2 / secondsPerBucket));
  for (let lag = minLag; lag <= maxLag; lag++) {
    let score = 0;
    for (let i = lag; i < centred.length; i++) score += centred[i] * centred[i - lag];
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  if (!bestLag) return 120;
  const raw = 60 / (bestLag * secondsPerBucket);
  // Fold into the musically common 70–180 BPM window.
  let bpm = raw;
  while (bpm < 70) bpm *= 2;
  while (bpm > 180) bpm /= 2;
  return Math.round(bpm * 10) / 10;
}

/** Onset-driven beat positions, with an even-grid fallback for sparse audio. */
export function detectBeats(peaks: number[], duration: number): number[] {
  if (duration <= 0) return [];
  const minSpacing = 0.24;
  const candidates: number[] = [];
  const window = 8;
  for (let i = 1; i < peaks.length; i++) {
    let local = 0;
    let count = 0;
    for (let j = Math.max(0, i - window); j < i; j++) {
      local += peaks[j];
      count++;
    }
    const average = count ? local / count : 0;
    const value = peaks[i];
    if (value > 0.16 && value > average * 1.45 && value - average > 0.045) {
      candidates.push((i / peaks.length) * duration);
    }
  }
  const beats: number[] = [];
  for (const time of candidates) {
    if (!beats.length || time - beats[beats.length - 1] >= minSpacing) beats.push(time);
  }
  if (beats.length >= 4) return beats.map((t) => Math.round(t * 1000) / 1000);

  const bpm = estimateBpm(peaks, duration);
  const interval = 60 / bpm;
  const out: number[] = [];
  for (let t = 0; t < duration; t += interval) out.push(Math.round(t * 1000) / 1000);
  return out;
}

/** Snap a time to the closest beat within a tolerance, otherwise leave it alone. */
export function snapToBeat(time: number, beats: number[], tolerance = 0.12): number {
  let best = time;
  let distance = tolerance;
  for (const beat of beats) {
    const d = Math.abs(beat - time);
    if (d < distance) {
      best = beat;
      distance = d;
    }
  }
  return best;
}
