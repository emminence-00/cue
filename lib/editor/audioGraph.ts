/**
 * Per-layer Web Audio chain used by the browser preview. A high-pass removes
 * wind/rumble, a narrow cut reduces room mud, and a presence boost lifts vocal
 * clarity. Optional loudness normalisation uses the waveform peaks already
 * decoded when the media was imported.
 */

interface Chain {
  context: AudioContext;
  highpass: BiquadFilterNode;
  mud: BiquadFilterNode;
  presence: BiquadFilterNode;
  gain: GainNode;
}

let context: AudioContext | null = null;
const chains = new WeakMap<HTMLMediaElement, Chain>();

function audioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!context) context = new Ctor();
  return context;
}

/** Resume the shared context from a user gesture (play, scrubbing, etc.). */
export function resumeAudio(): void {
  const ctx = audioContext();
  if (ctx?.state === "suspended") void ctx.resume().catch(() => undefined);
}

/** Attach a chain once per element; repeated calls are safe. */
export function attachAudioChain(el: HTMLMediaElement): boolean {
  if (chains.has(el)) return true;
  const ctx = audioContext();
  if (!ctx) return false;
  try {
    const source = ctx.createMediaElementSource(el);
    const highpass = ctx.createBiquadFilter();
    highpass.type = "highpass";
    const mud = ctx.createBiquadFilter();
    mud.type = "peaking";
    mud.frequency.value = 250;
    mud.Q.value = 0.8;
    const presence = ctx.createBiquadFilter();
    presence.type = "peaking";
    presence.frequency.value = 3200;
    presence.Q.value = 0.9;
    const gain = ctx.createGain();
    source.connect(highpass);
    highpass.connect(mud);
    mud.connect(presence);
    presence.connect(gain);
    gain.connect(ctx.destination);
    chains.set(el, { context: ctx, highpass, mud, presence, gain });
    return true;
  } catch {
    return false;
  }
}

export function configureAudioChain(
  el: HTMLMediaElement,
  options: { noiseReduction: number; normalize: boolean; averagePeak?: number; gain: number },
): boolean {
  const chain = chains.get(el);
  if (!chain) return false;
  const nr = Math.max(0, Math.min(1, options.noiseReduction));
  const now = chain.context.currentTime;
  const ramp = 0.05;
  chain.highpass.frequency.setTargetAtTime(70 + nr * 190, now, ramp);
  chain.mud.gain.setTargetAtTime(-nr * 7, now, ramp);
  chain.presence.gain.setTargetAtTime(nr * 4.5, now, ramp);
  const boost = options.normalize
    ? Math.max(1, Math.min(2.5, 0.55 / Math.max(0.08, options.averagePeak ?? 0.4)))
    : 1;
  chain.gain.gain.setTargetAtTime(Math.max(0, Math.min(1.5, options.gain * boost)), now, ramp);
  return true;
}

export function hasAudioChain(el: HTMLMediaElement): boolean {
  return chains.has(el);
}
