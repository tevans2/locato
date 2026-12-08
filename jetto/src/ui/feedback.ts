/**
 * Tiny haptic and sound cues. Haptics use the Vibration API where it exists (Android browsers; iOS
 * Safari ignores it). Sound is synthesised with Web Audio, so there are no assets to ship, and it is
 * off by default. Both are optional extras and never throw.
 */
export type Cue = "land" | "wrong" | "far" | "win" | "lose";

const PATTERNS: Record<Cue, number[]> = {
  land: [18],
  wrong: [40, 50, 40],
  far: [30],
  win: [20, 60, 20, 60, 60],
  lose: [90],
};

/** Notes as [frequency Hz, start s, length s]. */
const TONES: Record<Cue, [number, number, number][]> = {
  land: [[523, 0, 0.09], [784, 0.08, 0.14]],
  wrong: [[196, 0, 0.16]],
  far: [[330, 0, 0.1], [262, 0.1, 0.14]],
  win: [[523, 0, 0.12], [659, 0.11, 0.12], [784, 0.22, 0.12], [1047, 0.33, 0.28]],
  lose: [[392, 0, 0.16], [311, 0.15, 0.16], [262, 0.3, 0.3]],
};

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx ??= new Ctor();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

export function cue(kind: Cue, opts: { haptics: boolean; sound: boolean }): void {
  if (opts.haptics) {
    try {
      navigator.vibrate?.(PATTERNS[kind]);
    } catch {
      /* unsupported */
    }
  }
  if (!opts.sound) return;
  const a = audio();
  if (!a) return;
  for (const [freq, at, len] of TONES[kind]) {
    const osc = a.createOscillator();
    const gain = a.createGain();
    osc.type = "triangle";
    osc.frequency.value = freq;
    const t0 = a.currentTime + at;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(0.14, t0 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
    osc.connect(gain).connect(a.destination);
    osc.start(t0);
    osc.stop(t0 + len + 0.02);
  }
}
