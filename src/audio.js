const STATUS_TIMBRE = {
  Idea: { type: "sine", gain: 0.045, dur: 0.7 },
  Draft: { type: "triangle", gain: 0.05, dur: 0.55 },
  Review: { type: "triangle", gain: 0.06, dur: 0.48 },
  Accepted: { type: "sine", gain: 0.07, dur: 0.62 },
  Implemented: { type: "sine", gain: 0.075, dur: 0.7 },
  Activated: { type: "sine", gain: 0.09, dur: 0.85 },
  Living: { type: "sine", gain: 0.06, dur: 1.1 },
  Stagnant: { type: "sine", gain: 0.03, dur: 0.9 },
  Withdrawn: { type: "sine", gain: 0.025, dur: 0.4 },
};

const PENTA = [0, 2, 4, 7, 9];

export function noteFor(proposal) {
  const numeric = Number.parseInt(String(proposal.simd || proposal.id).replace(/\D/g, ""), 10);
  const n = Number.isFinite(numeric) ? numeric : 1;
  const degree = PENTA[n % PENTA.length];
  const octave = 3 + (n % 3);
  const midi = 12 * octave + degree + (proposal.quantum ? 12 : 0);
  const freq = 440 * 2 ** ((midi - 69) / 12);
  const timbre = STATUS_TIMBRE[proposal.status] || STATUS_TIMBRE.Draft;
  return { freq, ...timbre, open: proposal.origin === "open-pr" };
}

export function createScore() {
  let ctx = null;
  let master = null;
  let enabled = false;
  let muted = false;

  function ensure() {
    if (ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    ctx = new AudioCtx();
    master = ctx.createGain();
    master.gain.value = 0.0001;
    master.connect(ctx.destination);
  }

  function setLevel() {
    if (!master || !ctx) return;
    const target = enabled && !muted ? 0.9 : 0.0001;
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.linearRampToValueAtTime(target, ctx.currentTime + 0.08);
  }

  async function enable() {
    ensure();
    if (!ctx) return false;
    if (ctx.state === "suspended") await ctx.resume();
    enabled = true;
    muted = false;
    setLevel();
    startBed();
    return true;
  }

  function mute(next = !muted) {
    muted = next;
    setLevel();
    return muted;
  }

  function disable() {
    enabled = false;
    setLevel();
  }

  function play(proposal, when = 0) {
    if (!enabled || muted || !ctx) return;
    const note = noteFor(proposal);
    const t = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = note.open ? "square" : note.type;
    osc.frequency.setValueAtTime(note.freq, t);
    const peak = note.open ? note.gain * 0.35 : note.gain;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + note.dur);
    osc.connect(gain);
    gain.connect(master);
    osc.start(t);
    osc.stop(t + note.dur + 0.02);
  }

  function stormTone(freq, when, dur = 1.4) {
    if (!enabled || muted || !ctx) return;
    const t = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq * 0.72), t + dur);
    filter.type = "lowpass";
    filter.frequency.value = 420;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.07, t + 0.25);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  function startBed() {
    if (!ctx || master.bed) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 55;
    gain.gain.value = 0.018;
    osc.connect(gain);
    gain.connect(master);
    osc.start();
    master.bed = osc;
  }

  return {
    enable,
    mute,
    disable,
    play,
    stormTone,
    get enabled() { return enabled; },
    get muted() { return muted; },
  };
}
