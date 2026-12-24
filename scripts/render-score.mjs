#!/usr/bin/env node
/**
 * Render the demo score to a WAV file from the same proposal snapshot
 * the galaxy uses. The live site stays silent until a visitor turns sound on.
 */
import { readFileSync, writeFileSync } from "node:fs";

const snapshot = JSON.parse(readFileSync(new URL("../public/data/galaxy.json", import.meta.url), "utf8"));
const sampleRate = 44100;
const duration = 40;
const samples = new Float32Array(sampleRate * duration);

const PENTA = [0, 2, 4, 7, 9];
const TIMBRE = {
  Idea: { gain: 0.05, dur: 0.7, harm: 0 },
  Draft: { gain: 0.055, dur: 0.55, harm: 0.15 },
  Review: { gain: 0.06, dur: 0.48, harm: 0.18 },
  Accepted: { gain: 0.07, dur: 0.62, harm: 0.05 },
  Implemented: { gain: 0.075, dur: 0.7, harm: 0.04 },
  Activated: { gain: 0.085, dur: 0.85, harm: 0.03 },
  Living: { gain: 0.06, dur: 1.1, harm: 0.02 },
  Stagnant: { gain: 0.03, dur: 0.9, harm: 0 },
  Withdrawn: { gain: 0.025, dur: 0.4, harm: 0 },
};

function noteFor(proposal) {
  const numeric = Number.parseInt(String(proposal.simd || proposal.id).replace(/\D/g, ""), 10);
  const n = Number.isFinite(numeric) ? numeric : 1;
  const degree = PENTA[n % PENTA.length];
  const octave = 3 + (n % 3);
  const midi = 12 * octave + degree + (proposal.quantum ? 12 : 0);
  const freq = 440 * 2 ** ((midi - 69) / 12);
  return { freq, ...(TIMBRE[proposal.status] || TIMBRE.Draft), open: proposal.origin === "open-pr" };
}

function addTone(freq, start, dur, gain, harm = 0) {
  const i0 = Math.floor(start * sampleRate);
  const n = Math.floor(dur * sampleRate);
  for (let i = 0; i < n; i += 1) {
    const t = i / sampleRate;
    const env = Math.min(1, t / 0.03) * Math.exp(-3.2 * t / dur);
    const sample = Math.sin(2 * Math.PI * freq * t) + harm * Math.sin(4 * Math.PI * freq * t);
    const idx = i0 + i;
    if (idx >= 0 && idx < samples.length) samples[idx] += sample * env * gain;
  }
}

// Quiet bed under the whole piece.
for (let i = 0; i < samples.length; i += 1) {
  const t = i / sampleRate;
  samples[i] += Math.sin(2 * Math.PI * 55 * t) * 0.012;
}

const dates = snapshot.proposals.map((item) => item.created).filter(Boolean).sort();
const t0 = Date.parse(dates[0]);
const t1 = Date.parse(dates[dates.length - 1]);
const born = snapshot.proposals
  .map((proposal) => ({
    proposal,
    birth: (Date.parse(proposal.created) - t0) / Math.max(1, t1 - t0),
  }))
  .sort((a, b) => a.birth - b.birth);

// Time machine runs from 4.2s to 9.8s in the film.
for (const item of born) {
  const when = 4.2 + item.birth * 5.6;
  const note = noteFor(item.proposal);
  addTone(note.freq, when, note.dur, note.open ? note.gain * 0.4 : note.gain, note.open ? 0.4 : note.harm);
}

// Storm starts at 21.2s. Ignition times follow the film storm rate of 1.38.
addTone(55, 21.2, 3.2, 0.05, 0.1);
const quantum = ["0759", "0791", "0772"];
const igniteAt = [4.8, 7.7, 10.6];
quantum.forEach((id, index) => {
  const proposal = snapshot.proposals.find((item) => item.id === id);
  if (!proposal) return;
  const note = noteFor(proposal);
  addTone(note.freq, 21.2 + igniteAt[index] / 1.38, 1.2, 0.08, 0.05);
});
addTone(98, 21.2 + 15.1 / 1.38, 1.8, 0.045, 0.08);
addTone(72, 21.2 + 17.1 / 1.38, 1.4, 0.04, 0.12);

let peak = 0.0001;
for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
const scale = 0.86 / peak;

const bytes = Buffer.alloc(44 + samples.length * 2);
bytes.write("RIFF", 0);
bytes.writeUInt32LE(36 + samples.length * 2, 4);
bytes.write("WAVE", 8);
bytes.write("fmt ", 12);
bytes.writeUInt32LE(16, 16);
bytes.writeUInt16LE(1, 20);
bytes.writeUInt16LE(1, 22);
bytes.writeUInt32LE(sampleRate, 24);
bytes.writeUInt32LE(sampleRate * 2, 28);
bytes.writeUInt16LE(2, 32);
bytes.writeUInt16LE(16, 34);
bytes.write("data", 36);
bytes.writeUInt32LE(samples.length * 2, 40);
for (let i = 0; i < samples.length; i += 1) {
  const value = Math.max(-1, Math.min(1, samples[i] * scale));
  bytes.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
}
const out = process.argv[2] || "/tmp/sqm-score.wav";
writeFileSync(out, bytes);
console.log(out);
