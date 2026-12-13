import type {
  NamedTransform,
  TransformBank,
  TransformCondition,
  TransformEdit,
  TransformHistory,
  TransformPreview,
  TransformSample,
  TransformSet,
} from "@/lib/son-parser/types";
import { midiNoteName } from "./format";
import { FIRST_TICK, LAST_TICK } from "./event-list";
import type { ProcessTarget } from "./processing";

export type TransformTarget = ProcessTarget & {
  transform?: "transform" | "delete-keep-events";
};
export const eventTypes = [
  [0x90, "Note"],
  [0x80, "Note off"],
  [0xa0, "Poly pressure"],
  [0xb0, "Control change"],
  [0xc0, "Program change"],
  [0xd0, "Channel pressure"],
  [0xe0, "Pitch bend"],
  [0x70, "P_USER"],
  [0x60, "P_LEVEL"],
  [0xf0, "System Exclusive"],
] as const;
export const dimensions = [
  "channel",
  "data1",
  "data2",
  "length",
  "position",
  "subposition",
] as const;
export type Dimension = (typeof dimensions)[number];
export function dimensionLabel(k: Dimension, status: number) {
  const data: Record<number, [string, string]> = {
    0x90: ["Pitch", "Velocity"],
    0x80: ["Pitch", "Release"],
    0xa0: ["Pitch", "Pressure"],
    0xb0: ["Controller", "Value"],
    0xc0: ["Program", "Data 2"],
    0xd0: ["Pressure", "Data 2"],
    0xe0: ["Wheel LSB", "Wheel MSB"],
    0x70: ["Command", "Value"],
  };
  return {
    channel: "Channel",
    data1: data[status]?.[0] ?? "Data 1",
    data2: data[status]?.[1] ?? "Data 2",
    length: "Length",
    position: "Position",
    subposition: "Within bar",
  }[k];
}
export function bounds(k: Dimension): [number, number] {
  if (k === "channel") return [0, 15];
  if (k === "position") return [FIRST_TICK, LAST_TICK];
  if (k === "length") return [0, LAST_TICK - FIRST_TICK];
  if (k === "subposition") return [0, 32766];
  return [0, 127];
}
export function condition(
  m: TransformSet,
  k: Dimension,
  mode: TransformCondition,
  t: ProcessTarget,
): Partial<TransformSet> {
  const [a, b] = m[k],
    [lo, hi] = bounds(k);
  const start = a < lo || a > hi ? 0 : a;
  let end = b;
  if (mode === "inside" || mode === "outside") {
    if (k === "position" && b <= start)
      return { positionCond: mode, position: [t.left, t.right] };
    if (end <= start || end > hi + 1)
      end = Math.min(
        hi + 1,
        Math.max(
          start + 1,
          k === "length" ? t.ppq : k === "subposition" ? 4 * t.ppq : hi + 1,
        ),
      );
  }
  return { [k + "Cond"]: mode, [k]: [start, end] };
}

export function openPreset(b: TransformBank, deleting: boolean) {
  const i = b.sets.findIndex((s) => (s.model.mode === 1) === deleting);
  const index = i < 0 ? 0 : i;
  const src = b.sets[index];
  const preset =
    i < 0 ? { ...src, model: { ...src.model, mode: deleting ? 1 : 0 } } : src;
  return { index, preset };
}
export function factoryModel(): TransformSet {
  return {
    statusCond: true,
    autoNoteOff: true,
    status: 0x90,
    channelCond: "all",
    channel: [0, 0],
    data1Cond: "all",
    data1: [0, 0],
    data2Cond: "all",
    data2: [0, 0],
    lengthCond: "all",
    length: [0, 0],
    positionCond: "all",
    position: [0, 0],
    subpositionCond: "all",
    subposition: [0, 0],
    resultStatus: 0x90,
    resultChannel: -2,
    resultData1: -3,
    resultData2: -4,
    resultLength: -1,
    process: 0,
    opMul: false,
    opAdd: false,
    opRamp: false,
    opRandom: false,
    opMap: false,
    mul: 10000,
    add: 0,
    start: 0,
    end: 0,
    map: 0,
    mode: 0,
  };
}
export const examples = [
  "Octave up",
  "Half velocity",
  "Double length",
  "Echo one beat",
  "Shape velocity",
  "Scatter timing",
  "Keep C3",
  "Remove pedal",
  "Clear settings",
] as const;
export function template(i: number, t: ProcessTarget): NamedTransform {
  const options: Partial<TransformSet>[] = [
    { process: 2, opAdd: true, add: 12 },
    { process: 3, opMul: true, mul: 5000 },
    { process: 4, opMul: true, mul: 20000 },
    { mode: 2, process: 5, opAdd: true, add: t.ppq },
    {
      process: 3,
      opRamp: true,
      start: -20,
      end: 20,
      positionCond: "inside",
      position: [t.left, t.right],
    },
    {
      process: 5,
      opRandom: true,
      start: -Math.round(t.ppq / 48),
      end: Math.round(t.ppq / 48),
    },
    { mode: 1, data1Cond: "outside", data1: [60, 61] },
    {
      mode: 1,
      status: 0xb0,
      resultStatus: 0xb0,
      data1Cond: "equal",
      data1: [64, 65],
    },
  ];
  return {
    name: options[i] ? examples[i] : "",
    model: { ...factoryModel(), ...options[i] },
  };
}
export function slotLabel(slot: number) {
  return "P" + (Math.floor(slot / 16) - 1) + " · T" + ((slot % 16) + 1);
}
export function statusLabel(s: number) {
  return (
    eventTypes.find(([v]) => s === v)?.[1] ??
    "Status " + s.toString(16).toUpperCase()
  );
}
export function setTitle(s: NamedTransform, i: number) {
  const title =
    s.name.trim() ||
    (s.model.mode === 1
      ? "Delete"
      : s.model.mode === 2
        ? "TransCOPY"
        : "Transform");
  return i + " · " + title;
}
export function describeSample(s: TransformSample) {
  const key =
    s.status === 9 || s.status === 8 || s.status === 10
      ? midiNoteName(s.data1)
      : s.data1;
  const val = s.status === 12 || s.status === 13 ? "" : " · " + s.data2;
  return [
    s.tick + "t",
    s.kind + " " + key + val,
    "Ch " + (s.channel + 1),
    s.length != null ? s.length + "t" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
export function reviewWarnings(cmd: TransformEdit, p: TransformPreview) {
  const messages: string[] = [];
  const m = cmd.preset.model;
  if (cmd.action === "store") return messages;
  const count = p.tracks.length;
  const removed = p.tracks.reduce((n, t) => n + t.before - t.after, 0);
  const unpaired = p.tracks.reduce(
    (n, t) => n + Math.max(0, t.unpairedAfter - t.unpairedBefore),
    0,
  );
  if (m.mode === 1 && removed > 0)
    messages.push(
      "Removes " +
        removed.toLocaleString() +
        " event records including linked releases.",
    );
  if (m.mode === 2 && count)
    messages.push(
      "TransCOPY adds the original MIDI records back without their notation extensions.",
    );
  if (m.lengthCond === "outside")
    messages.push(
      "Notator 3.21 lets all lengths through Outside. Use Inside or Equals to filter lengths.",
    );
  if (p.commands)
    messages.push(
      p.commands +
        " sequence commands matched. Check the song setup and timing.",
    );
  if (p.setup)
    messages.push(
      p.setup +
        " setup or device messages matched. Check the result before sending to hardware.",
    );
  if (p.wrapped)
    messages.push(p.wrapped + " events wrap past the file time range.");
  if (unpaired)
    messages.push(
      "Adds " + unpaired + " unpaired note events across the affected tracks.",
    );
  if (p.skippedDamaged)
    messages.push("Skipped " + p.skippedDamaged + " damaged tracks.");
  if (m.mode !== 1 && m.opMap && m.map === 4)
    messages.push("Map 4 shares its values with the drum output notes.");
  return messages;
}
export function historyNotice(h: TransformHistory) {
  const what = [
    h.tracks ? h.tracks + " " + (h.tracks === 1 ? "track" : "tracks") : "",
    h.stored ? "the saved set" : "",
  ]
    .filter(Boolean)
    .join(" and ");
  return (h.redo ? "Reapplied" : "Undid") +
    (h.timing ? " timing changes on " : " Transform on ") + what + ".";
}
