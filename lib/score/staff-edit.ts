import type {
  StaffChange,
  Track,
  TrackScoreMetadata,
  TrackStaffStyle,
} from "@/lib/son-parser/types";
import {
  STAFF_BRACE,
  STAFF_BRACKET,
  STAFF_EMPTY,
  STAFF_JOIN,
  STAFF_VOCAL,
} from "./staff-layout";

export const staffSwitches = {
  mini: 1,
  vocal: STAFF_VOCAL,
  empty: STAFF_EMPTY,
  brace: STAFF_BRACE,
  bracket: STAFF_BRACKET,
  join: STAFF_JOIN,
};
export type Switch = keyof typeof staffSwitches | "rest" | "interpret";
export type StaffGesture =
  | { kind: "toggle"; control: Switch; all?: boolean }
  | { kind: "move"; lower: boolean; delta: number; independent: boolean };

export function enabled(style: TrackStaffStyle, control: Switch) {
  if (control === "rest") return style.showRests;
  if (control === "interpret") return style.interpretation;
  return !!(style.raw25 & staffSwitches[control]);
}

export type Part = Pick<Track, "slot" | "trackIndex">;

export function changeStaff(
  parts: Part[],
  meta: Record<number, TrackScoreMetadata>,
  slot: number,
  gesture: StaffGesture,
): StaffChange[] {
  const i = parts.findIndex((p) => p.trackIndex === slot);
  if (i === -1) throw Error("Select a visible part.");
  function target(part: Part) {
    const data = meta[part.trackIndex];
    const style = data?.staffStyle;
    const revision = data?.styleRevision;
    if (!style || !revision) throw Error("Select an existing part.");
    return { style, base: { slot: part.slot, revision } };
  }
  const { style, base } = target(parts[i]);
  if (gesture.kind === "toggle") {
    const { control, all } = gesture;
    if (control === "interpret")
      return [{ ...base, interpretation: !style.interpretation }];
    if (control === "rest")
      return [{ ...base, restCorrection: !style.showRests }];
    const mask = staffSwitches[control];
    const set = !(style.raw25 & mask);
    return (all ? parts : [parts[i]]).map((p) => {
      const t = target(p);
      return {
        ...t.base,
        flags: set ? t.style.raw25 | mask : t.style.raw25 & ~mask,
      };
    });
  }
  // Native gap units are sixths of a staff space. A right-button drag
  // transfers space between adjacent staves and keeps the next one fixed.
  const { lower, delta, independent } = gesture;
  if (!Number.isFinite(delta)) throw Error("Invalid staff position.");
  if (lower && !style.splitEnabled) throw Error("Choose a split staff.");
  const key = lower ? "lowerGap" : "upperGap";
  const old = style[key] ?? (lower ? 32 : 34);
  const size = (s: TrackStaffStyle) => (s.raw25 & 1 ? 4 : 6);
  const minimum = (s: TrackStaffStyle) => Math.ceil(120 / size(s));
  const gap = Math.max(minimum(style), Math.min(255, old + Math.round(delta)));
  const moved: StaffChange = { ...base, [key]: gap };
  const nextIsLower = !lower && style.splitEnabled;
  if (!independent || (!nextIsLower && !parts[i + 1])) return [moved];
  const next = target(nextIsLower ? parts[i] : parts[i + 1]);
  const other = nextIsLower ? "lowerGap" : "upperGap";
  const following = next.style[other] ?? (nextIsLower ? 32 : 34);
  const ratio = size(style) / size(next.style);
  const cost = Math.max(
    following - 255,
    Math.min(following - minimum(next.style), Math.round((gap - old) * ratio)),
  );
  moved[key] = Math.max(
    minimum(style),
    Math.min(255, old + Math.round(cost / ratio)),
  );
  const fix = following - cost;
  return nextIsLower
    ? [{ ...moved, lowerGap: fix }]
    : [moved, { ...next.base, upperGap: fix }];
}
