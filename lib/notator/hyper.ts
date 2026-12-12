import type {
  HyperHit,
  HyperLane,
  HyperPointer,
  HyperSnapshot,
  SignatureChange,
} from "../son-parser/types";
import { midiNoteName } from "./format";

export const hyperTypes = [
  [6, "Off"],
  [7, "P_USER"],
  [8, "Note off"],
  [9, "Note"],
  [10, "Poly pressure"],
  [11, "Controller"],
  [12, "Program"],
  [13, "Pressure"],
  [14, "Pitch bend"],
  [15, "SysEx"],
] as const;

const commands: Record<number, string> = {
  1: "Tempo",
  2: "Relative tempo",
  100: "MIDI byte",
  101: "MIDI clock",
};
export function laneTarget(lane: HyperLane) {
  const type = lane.statusChannel >> 4,
    key = lane.data1;
  if (type < 7) return "Off";
  if (type === 7) return commands[key] ?? "P_USER " + (key || "all");
  if (type === 9 || type === 8)
    return (type === 8 ? "Off " : "") + (key ? midiNoteName(key) : "All notes");
  if (type === 11) return "CC " + (key || "all");
  if (type === 10) return key ? "Poly " + midiNoteName(key) : "Poly pressure";
  return hyperTypes.find(([v]) => v === type)?.[1] ?? "";
}
export function laneName(lane: HyperLane) {
  const n = lane.name.trim();
  return n && n !== "Name" ? n : laneTarget(lane);
}
export type HyperBar = {
  start: number;
  end: number;
  beats: number;
  denominator: number;
  beatTicks: number;
  bar: number;
};
export const lastHyperTick = 0xffc00 - 0x1e00;

/** Signature anchors are view ticks. Hyper positions, zoom and delay are raw file ticks. */
export function hyperBar(
  signatures: SignatureChange[],
  fallback: number,
  scale: number,
  bar: number,
): HyperBar {
  if (bar === 0)
    return {
      bar: 0,
      start: -0x1e00,
      end: 0,
      beats: 0,
      denominator: 4,
      beatTicks: 192 * scale,
    };
  const idx = Math.max(0, bar - 1);
  let sig = {
    bar: 0,
    tick: 0,
    numerator: 4,
    denominator: 4,
    barTicks: fallback || 768,
  };
  let next = lastHyperTick + 1;
  for (const change of signatures) {
    if (change.bar > idx) {
      next = Math.min(next, Math.round(change.tick * scale));
      break;
    }
    if (change.barTicks > 0 && change.numerator > 0) sig = change;
  }
  const start = Math.round((sig.tick + (idx - sig.bar) * sig.barTicks) * scale);
  const end = Math.min(start + Math.round(sig.barTicks * scale), next);
  return {
    bar,
    start,
    end,
    beats: sig.numerator,
    denominator: sig.denominator,
    beatTicks: (sig.barTicks * scale) / sig.numerator,
  };
}

export function gridCenters(
  snapshot: HyperSnapshot,
  lane: HyperLane,
  bar: HyperBar,
) {
  const grid = snapshot.grids[lane.quantizeIdx];
  const first =
    Math.ceil((bar.start + 0x1e00 - lane.delay) / grid) * grid +
    lane.delay -
    0x1e00;
  const points: number[] = [];
  for (let t = first; t < bar.end; t += grid) points.push(t);
  return points;
}

export function lanePointer(
  x: number,
  y: number,
  width: number,
  height: number,
  bar: HyperBar,
  zoom: number,
): HyperPointer {
  const span = Math.max(1, bar.end - bar.start);
  const raw =
    Math.floor(((Math.max(0, x) / Math.max(1, width)) * span) / zoom) * zoom;
  return {
    fileTick: bar.start + Math.min(span - 1, raw),
    value: Math.min(
      127,
      Math.max(0, Math.round((1 - y / Math.max(height, 1)) * 127)),
    ),
  };
}

/** Paint at file resolution without rendering a DOM node per hit. */
export function lanePath(
  hits: HyperHit[],
  bar: HyperBar,
  width: number,
  height: number,
  delta = 0,
) {
  let path = "";
  for (const h of hits) {
    if (h.fileTick < bar.start || h.fileTick >= bar.end) continue;
    const x = Math.floor(
      ((h.fileTick - bar.start) * width) / (bar.end - bar.start),
    );
    const y = Math.min(
      height - 1,
      Math.max(0, Math.round(((127 - h.value - delta) * height) / 127)),
    );
    path += "M" + x + " " + height + "V" + y;
  }
  return path;
}
