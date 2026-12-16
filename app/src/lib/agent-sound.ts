/**
 * Subtle professional typing sounds for the MIMOX AI Agent stream,
 * synthesized with WebAudio — no audio assets needed.
 * The AudioContext is unlocked from the user's send click (gesture),
 * ticks are throttled and kept very quiet.
 */

let ctx: AudioContext | null = null;
let lastTick = 0;

export function unlockAgentSound() {
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
    }
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    ctx = null;
  }
}

/** Short soft mechanical tick, throttled to 55ms, pitch varies per keystroke. */
export function playTypeTick(enabled: boolean) {
  if (!enabled || !ctx || ctx.state !== "running") return;
  const now = performance.now();
  if (now - lastTick < 55) return;
  lastTick = now;
  try {
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(1500 + Math.random() * 800, t);
    filter.type = "bandpass";
    filter.frequency.value = 2400;
    filter.Q.value = 5;
    gain.gain.setValueAtTime(0.012, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.045);
  } catch {}
}

/** Gentle two-note confirmation when the agent finishes a run. */
export function playCompleteSound(enabled: boolean) {
  if (!enabled || !ctx || ctx.state !== "running") return;
  try {
    const t = ctx.currentTime;
    [880, 1318].forEach((freq, i) => {
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      const start = t + i * 0.09;
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.035, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
      osc.connect(gain);
      gain.connect(ctx!.destination);
      osc.start(start);
      osc.stop(start + 0.25);
    });
  } catch {}
}
