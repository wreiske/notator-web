import type { EventInfo, FastAction, FastField } from "@/lib/son-parser/types";
import { midiNoteName } from "./format";

export function fastSource(e?: EventInfo) {
  if (!e || !e.movable) return false;
  return (
    e.status === 7 ||
    (e.status === 9 && e.data2 > 0) ||
    (e.status >= 10 && e.status <= 14)
  );
}

// Shift-Delete matches by pitch, controller or P_USER number. For other
// statuses Alt+Shift+Delete would remove the entire status as well.
export function fastSummary(source: EventInfo, events: EventInfo[]) {
  const { status, data1, index } = source;
  const fields: Partial<Record<FastField, string>> = {};
  if (status !== 7) {
    fields.channel = "Channel";
    fields.data1 = (
      {
        9: "Pitch",
        10: "Pitch",
        11: "Controller",
        12: "Program",
        13: "Pressure",
        14: "Wheel LSB",
      } as Record<number, string>
    )[status];
    if (status !== 12 && status !== 13)
      fields.data2 =
        status === 9 ? "Velocity" : status === 14 ? "Wheel MSB" : "Value";
    if (status === 9 && source.partner != null) fields.length = "Length";
  }
  let protectedCommands = false;
  let following = 0,
    matches = 0,
    others = 0;
  const group =
    status === 9
      ? midiNoteName(data1)
      : status === 11
        ? "CC " + data1
        : status === 7
          ? "P_USER " + data1
          : null;
  for (const e of events) {
    if (e.status !== status || (status === 9 && e.data2 === 0)) continue;
    if (status === 7 && !e.movable) protectedCommands = true;
    if (e.index > index && (status !== 9 || (e.data1 !== 0 && e.data1 !== 127)))
      following++;
    if (!group || e.data1 === data1) matches++;
    else others++;
  }
  return {
    fields,
    protectedCommands,
    following,
    matches,
    others,
    group,
    kind: status === 7 ? "P_USER" : source.kind,
  };
}
export function fastKey(e: {
  key: string;
  code: string;
  altKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
}): FastAction | undefined {
  if (e.metaKey || e.ctrlKey || e.repeat) return;
  if (e.code === "KeyT" || e.key.toLowerCase() === "t") {
    if (!e.altKey || e.shiftKey) return e.shiftKey ? "all" : "next";
  }
  if (e.shiftKey && e.key === "Delete") return e.altKey ? "keep" : "delete";
}
