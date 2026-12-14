import { openSonDocument, type SonDocument } from "@/lib/son-parser/wasm-adapter";
import type {
  TimingEdit,
  TimingScope,
  TrackParams,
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

/** Commit the reviewed track on an isolated document, retaining the
 * original's entire live Undo history and its saved alternate. */
export async function timingPreviewCopy(
  doc: SonDocument, pattern: number, track: number, cmd: TimingEdit, revision: string,
) {
  const copy = await openSonDocument(doc.toBytes().slice().buffer);
  try {
    copy.timingEdit(pattern, track, cmd, revision);
    return copy.toBytes().slice();
  } finally {
    copy.close();
  }
}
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
  return Math.max(before.length, after.length) - compareAttacks(before, after).matches;
}

/** Independently saved takes have no shared IDs. Compare the exact multiset
 * of tick, key, channel and velocity, without guessing which note moved. */
export function compareAttacks(before: TimingAttack[], after: TimingAttack[]) {
  const counts = new Map<string, number>();
  for (const n of before) {
    const k = n.join("/");
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let matches = 0;
  const different = new Set<number>();
  for (const n of after) {
    const k = n.join("/");
    const remaining = counts.get(k) ?? 0;
    if (remaining > 0) {
      counts.set(k, remaining - 1);
      matches++;
    } else {
      different.add(n[0]);
    }
  }
  for (const n of before) if (counts.get(n.join("/"))) different.add(n[0]);
  return { matches, different };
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

export type TimingKey = "q" | "g" | "v" | "f";

// Q and G remember the last non-off value independently, even if a
// different track is selected. Fresh 3.21 starts on 1624 and 16 B.
export function initialTiming() {
  return { quantize: 11, groove: -2 };
}
type TimingMemory = ReturnType<typeof initialTiming>;

export function rememberTiming(memory: TimingMemory, cmd: TimingEdit) {
  if ((cmd.kind === "adaptive" || cmd.kind === "quantize") && cmd.index !== 10)
    memory.quantize = cmd.index;
  if ((cmd.kind === "groove" || cmd.kind === "dynamic") && cmd.index !== 0)
    memory.groove = cmd.index;
}

export function panelTiming(
  doc: SonDocument,
  kind: "quantize" | "groove",
  index: number,
  mode: number,
): TimingEdit {
  if (kind === "groove") {
    return {
      kind,
      index,
      template: index > 0 ? doc.userGrooves()[index - 1] : undefined,
    };
  }
  if (index >= 11) {
    const set = doc.adaptiveGrooveSets()?.[index - 11];
    if (!set)
      throw Error(
        "This song has no Adaptive Groove sets. Use File → Upgrade to 3.21 Format.",
      );
    return { kind: "adaptive", index, set };
  }
  const flags = doc.songFlags();
  return {
    kind,
    index,
    mode,
    range: flags.captureRange,
    strength: Math.max(0, 100 - flags.captureWeak),
  };
}

export function recalledTiming(
  doc: SonDocument,
  memory: TimingMemory,
  key: TimingKey,
  mode: number,
  params: TrackParams,
): TimingEdit {
  switch (key) {
    case "q":
      return panelTiming(doc, "quantize", memory.quantize, mode);
    case "g":
      return panelTiming(doc, "groove", memory.groove, mode);
    case "v": {
      const index = params.groove;
      if (index < 1 || index > 16)
        throw Error(
          "Dynamic requires a user groove. Choose User 1–16 in Groove Design.",
        );
      return { kind: "dynamic", index, template: doc.userGrooves()[index - 1] };
    }
    case "f":
      return { kind: "fix" };
  }
}

export function timingScope(e: {
  shiftKey: boolean;
  altKey: boolean;
}): TimingScope {
  if (e.altKey) return e.shiftKey ? "song" : "channel";
  return e.shiftKey ? "pattern" : "track";
}
