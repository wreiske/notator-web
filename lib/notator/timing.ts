import type {
  TimingAttack,
  TimingChange,
  TimingPreview,
  UserGrooveEntry,
  AdaptiveGrooveSet,
} from "../son-parser/types";

export const quantizeNames = [
  "1/4",
  "1/6",
  "1/8",
  "1/12",
  "1/16",
  "1/24",
  "1/32",
  "1/48",
  "1/64",
  "1/96",
];
export const quantizeModes = [
  "Musical I",
  "Musical II",
  "Capture",
  "Note On & Off",
  "Note On",
  "All events",
];
export const grooveNames = [
  "16 A",
  "16 B",
  "16 C",
  "16 D",
  "16 E",
  "16 F",
  "8 A",
  "8 B",
  "8 C",
  "8 D",
  "8 E",
  "8 F",
  "8–12",
  "12–16",
  "Quintuplets",
  "Septuplets",
  "Nonuplets",
  "Free",
];

export function gridChoices(user: UserGrooveEntry[], output: boolean) {
  return [
    { value: 10, label: output ? "As tested" : "Off" },
    ...quantizeNames.map((label, value) => ({ value, label })),
    ...grooveNames.map((label, i) => ({ label, value: -1 - i })),
    ...user.map((t, i) => ({
      value: 11 + i,
      label: `User ${i + 1} · ${t.pattern ? `P${t.pattern} T${t.track + 1}` : "empty"}`,
    })),
  ];
}

/** Adaptive Groove trials tile a fixed 192 file-tick window at either PPQ. */
export function adaptiveIssues(
  set: AdaptiveGrooveSet,
  users: UserGrooveEntry[],
  ppq: number,
) {
  const sizes = new Set<number>();
  for (let i = 0; i < 8; i++) {
    if (set.cand[i] === 10) continue;
    const len = set.len[i];
    if (len < 0 || len > 4) return `Choose a segment length for slot ${i + 1}.`;
    for (const code of [set.cand[i], set.outQuant[i]]) {
      if (code > 26 || code < -18)
        return `Choose a supported grid in slot ${i + 1}.`;
      if (code > 10 && !users[code - 11]?.pattern)
        return `Assign and save a template for User ${code - 10} first.`;
    }
    sizes.add([192, 128, 96, 64, 48][len] * (ppq / 192));
  }
  const reachable = new Set([0]);
  for (let pos = 0; pos < 192; pos++) {
    if (!reachable.has(pos)) continue;
    for (const n of sizes) if (pos % n === 0) reachable.add(pos + n);
  }
  return reachable.has(192)
    ? null
    : `Irregular Qua-Slots. Enable a segment that fits the 192-tick window, such as ${ppq === 384 ? "1/8" : "1/4"}.`;
}

export const changedAttack = (c: TimingChange) => c[1] === 9 && c[6] !== 0;

// Half the 20-bit file is hundreds of bars even at the highest PPQ.
// Ordinary quantize or groove shifts cannot span this distance.
export function boundaryJump({ changes }: TimingPreview) {
  return changes.find((c) => Math.abs(c[4] - c[5]) >= 0x80000);
}

/** Number of attacks actually changed, accounting for same-time chords,
 * duplicates and reordering by the Atari insertion sort. */
export function timingChanges({ before, after, changes }: TimingPreview) {
  if (changes) return changes.filter(changedAttack).length;
  const counts = new Map<string, number>();
  for (const n of before) {
    const k = n.join("/");
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let matches = 0;
  for (const n of after) {
    const k = n.join("/");
    const remaining = counts.get(k) ?? 0;
    if (remaining > 0) {
      counts.set(k, remaining - 1);
      matches++;
    }
  }
  return Math.max(before.length, after.length) - matches;
}

export function timingWindows(report: TimingPreview, beats = 4) {
  const length = report.ppq * beats;
  const pages = new Set<number>();
  for (const lane of [report.before, report.after]) {
    for (const [tick] of lane) pages.add(Math.floor(tick / length) * length);
  }
  if (!pages.size) pages.add(0);
  return { length, starts: [...pages].sort((a, b) => a - b) };
}

/** A short, isolated rhythm guide. One buffer keeps the comparison aligned
 * to the audio clock and independent of external MIDI and the song transport. */
export function rhythmGuide(
  lane: TimingAttack[],
  start: number,
  length: number,
  ppq: number,
  bpm: number,
  rate: number,
) {
  const step = 60 / Math.max(20, Math.min(400, bpm || 120)) / ppq;
  const frames = Math.ceil(rate * length * step);
  const data = new Float32Array(frames);
  const hits = new Map<number, number>();
  for (const [tick, , , velocity] of lane) {
    if (tick < start || tick >= start + length) continue;
    const frame = Math.round((tick - start) * step * rate);
    hits.set(frame, Math.max(velocity, hits.get(frame) ?? 0));
  }
  // A short woodblock sound for each onset. Simultaneous notes share one hit.
  const sample = new Float32Array(Math.ceil(0.045 * rate));
  for (let i = 0; i < sample.length; i++) {
    const t = i / rate;
    sample[i] =
      Math.exp(-135 * t) *
      (Math.sin(2 * Math.PI * 730 * t) +
        0.33 * Math.sin(2 * Math.PI * 1250 * t));
  }
  for (const [frame, velocity] of hits) {
    const gain = (0.42 * velocity) / 127;
    for (let i = 0; i < Math.min(sample.length, frames - frame); i++)
      data[frame + i] += sample[i] * gain;
  }
  let peak = 1;
  for (const x of data) peak = Math.max(peak, Math.abs(x));
  if (peak > 1) for (let i = 0; i < frames; i++) data[i] /= peak;
  return data;
}
