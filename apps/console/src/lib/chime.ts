/**
 * The floor's sound for a new order (P4-T09.a, ADR-064): two short tones made with Web Audio, so
 * there is no file to load and nothing to download. Browsers start audio only after a tap on the
 * page, so the first tap anywhere (or on the sound switch) wakes it; until then `play` returns
 * false and the screen says to tap once.
 */
let context: AudioContext | undefined;

function audio(): AudioContext | undefined {
  if (typeof window === 'undefined' || typeof window.AudioContext !== 'function') return undefined;
  context ??= new window.AudioContext();
  return context;
}

/** Wakes the sound after a tap (a user gesture), so later orders can be heard. */
export function unlockChime(): void {
  const ctx = audio();
  if (ctx?.state === 'suspended') void ctx.resume().catch(() => undefined);
}

/** True when the browser lets the floor make sound now. */
export function chimeReady(): boolean {
  return audio()?.state === 'running';
}

/** Plays the chime; false when the browser has not allowed sound yet. */
export function playChime(): boolean {
  const ctx = audio();
  if (!ctx) return false;
  if (ctx.state !== 'running') {
    void ctx.resume().catch(() => undefined);
    return false;
  }
  const start = ctx.currentTime;
  for (const [offset, frequency] of [
    [0, 880],
    [0.18, 1320],
  ] as const) {
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, start + offset);
    gain.gain.exponentialRampToValueAtTime(0.25, start + offset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.16);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start(start + offset);
    oscillator.stop(start + offset + 0.18);
  }
  return true;
}
