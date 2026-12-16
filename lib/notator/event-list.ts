import {touchLabel} from "@/lib/midi/human-touch";
import { handshakeEvent } from "@/lib/midi/handshake";
import type {
  EventInfo,
  InsertRecord,
  SignatureChange,
} from "@/lib/son-parser/types";
import { formatNotatorPos, midiNoteName } from "./format";

export const FIRST_TICK = -0x1e00;
export const LAST_TICK = 0xffffe + FIRST_TICK;

export const realtime = [
  { value: 0xfa, name: "Start" },
  { value: 0xfb, name: "Continue" },
  { value: 0xfc, name: "Stop" },
  { value: 0xf8, name: "Clock pulse" },
];

export const filters = [
  "All",
  "Notes",
  "Controllers",
  "Program",
  "Pressure / Bend",
  "Commands",
  "Score",
  "Other",
] as const;
export type Filter = (typeof filters)[number];

export function category(e: EventInfo): Filter {
  if (e.note) return "Notes";
  if (e.status === 11) return "Controllers";
  if (e.status === 12) return "Program";
  if ([10, 13, 14].includes(e.status)) return "Pressure / Bend";
  if (e.commandValue != null || handshakeEvent(e)) return "Commands";
  if (e.status === 7 && (e.data1 === 56 || (e.data1 >= 58 && e.data1 <= 85)))
    return "Score";
  return "Other";
}

export const ccNames: Record<number, string> = {
  0: "Bank MSB",
  1: "Modulation",
  2: "Breath",
  4: "Foot controller",
  5: "Portamento time",
  6: "Data entry",
  7: "Volume",
  8: "Balance",
  10: "Pan",
  11: "Expression",
  32: "Bank LSB",
  38: "Data entry LSB",
  64: "Sustain",
  65: "Portamento",
  66: "Sostenuto",
  67: "Soft pedal",
  71: "Resonance",
  74: "Brightness",
  91: "Reverb",
  93: "Chorus",
  98: "NRPN LSB",
  99: "NRPN MSB",
  100: "RPN LSB",
  101: "RPN MSB",
  120: "All sound off",
  121: "Reset controllers",
  123: "All notes off",
};

export function hasChannel(e: EventInfo) {
  return (
    (e.status >= 8 && e.status <= 14) ||
    (e.status === 7 && e.data1 >= 5 && e.data1 <= 12)
  );
}

export function eventLabel(e: EventInfo, drumNames?: string[]) {
  if (e.note || e.status === 10)
    return drumNames?.[e.data1]?.trim() || midiNoteName(e.data1);
  if (e.status === 11) return ccNames[e.data1] ?? "";
  if (e.status === 14) return "Pitch bend";
  const wait = handshakeEvent(e);
  if (wait) return wait.name + (wait.detail ? " · " + wait.detail : "");
  if (e.status === 15) {
    const hex = [e.data1, e.data2].map(v => v.toString(16).padStart(2, "0").toUpperCase());
    return hex.join(" ") + (e.extRecords ? ` · +${e.extRecords} ext.` : " · No F7");
  }
  if (e.commandValue != null) {
    if (e.data1>=21 && e.data1<=25) return touchLabel(e.data1,e.commandValue);
    if (e.data1 === 100)
      return (
        realtime.find((v) => v.value === e.commandValue)?.name ?? "MIDI byte"
      );
    if (e.data1 === 101) return e.commandValue ? "Clock on" : "Clock off";
    if (e.data1 === 1) return (e.commandValue / 10000).toFixed(4) + " BPM";
    if (e.data1 === 2)
      return (e.commandValue >= 0 ? "+" : "") + e.commandValue + " BPM";
    if (e.data1 === 3 || e.data1 === 4) return "Track " + e.commandValue;
  }
  if (e.status === 7) {
    if (e.data1 >= 16 && e.data1 <= 19) return `HD audio cmd (${e.data2})`;
    if (e.data1 === 20) return e.text ? `Song ${e.text.trim()}` : `Load Song (${e.data2})`;
    if (e.data1 === 24) return `Unitor parallel (${e.data2.toString(16).padStart(2, "0").toUpperCase()})`;
    if (e.data1 === 25) return e.data2 ? "DIN Sync On" : "DIN Sync Off";
    if (e.data1 >= 31 && e.data1 <= 34) {
      const col = ["A", "B", "C", "D"][(e.data1 - 21) & 3];
      return e.data2 === 0 ? `Col ${col} -> Stop` : `Col ${col} -> Pat ${e.data2}`;
    }
    if (e.data1 === 56) return e.data2 <= 1 ? "Single repeat (score)" : `Repeat ${e.data2} bars (score)`;
  }
  return e.text?.trim() || (e.extRecords ? `+${e.extRecords} records` : "");
}

export function eventPosition(
  fileTick: number,
  scale: number,
  signatures?: SignatureChange[],
) {
  return fileTick < 0
    ? `Pickup ${fileTick}`
    : formatNotatorPos(fileTick / scale, signatures, scale).compact;
}

export function fileTickForBar(
  bar: number,
  scale: number,
  signatures: SignatureChange[],
) {
  const index = Math.max(0, bar - 1);
  let origin = 0,
    start = 0,
    length = 768;
  for (const sig of signatures) {
    if (sig.bar > index) break;
    origin = sig.bar;
    start = sig.tick;
    length = sig.barTicks;
  }
  return Math.min(
    LAST_TICK,
    Math.round((start + (index - origin) * length) * scale),
  );
}

/** Quantize advances from the new position, skipping any filtered rows.
 * If the event moved past the end, keep the last row selected. */
export function afterTimingEdit(rows: EventInfo[], index: number): number {
  return rows.find((row) => row.index > index)?.index ?? rows.at(-1)?.index ?? -1;
}

export function canTimeEvent(row?: EventInfo) {
  return !!row?.movable && ((row.status === 9 && row.data2 > 0) || (row.status >= 10 && row.status <= 14));
}

/** E display switches affect the list only. Data hidden here still plays
 * and keeps its place in an Insert Mode operation. */
export const eventTypes = [
  "Note on", "Note off", "Control", "Program", "Poly pressure", "Channel pressure",
  "Pitch bend", "Commands", "Score", "SysEx", "Loop", "Other",
] as const;
export type EventType = typeof eventTypes[number];
export type EventFilter = Filter | ReadonlySet<EventType>;

export function eventType(e: EventInfo): EventType {
  if (handshakeEvent(e)) return "SysEx";
  switch (e.status) {
    case 8: return "Note off";
    case 9: return e.data2 > 0 ? "Note on" : "Note off";
    case 10: return "Poly pressure";
    case 11: return "Control";
    case 12: return "Program";
    case 13: return "Channel pressure";
    case 14: return "Pitch bend";
    case 15: return "SysEx";
    case 4: return "Loop";
    default: {
      const f = category(e);
      return f === "Score" || f === "Commands" ? f : "Other";
    }
  }
}

export function commentable(e?: EventInfo) {
  return !!e && e.status >= 8 && e.status <= 14
    && (e.extRecords <= 1 || e.comment != null);
}

export function filterEvents(
  events: EventInfo[],
  filter: EventFilter,
  search: string,
  channel: number,
  scale: number,
  signatures: SignatureChange[],
  drumNames?: string[],
  globalOffset = 0,
) {
  const words = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return events.filter((e) => {
    if (typeof filter === "string") {
      if (filter !== "All" && category(e) !== filter) return false;
    } else if (!filter.has(eventType(e))) return false;
    if (channel >= 0 && (!hasChannel(e) || e.channel !== channel)) return false;
    if (!words.length) return true;
    const haystack = [
      e.kind,
      eventLabel(e, drumNames),
      e.text,
      e.comment,
      e.data1,
      e.data2,
      handshakeEvent(e)?.value,
      e.fileTick,
      e.commandValue,
      eventPosition(e.fileTick + globalOffset, scale, signatures),
      hasChannel(e) ? "ch" + (e.channel + 1) : "",
    ]
      .join(" ")
      .toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}

export interface InsertChoice {
  label: string;
  group: "MIDI" | "Commands" | "Score";
  record: InsertRecord;
}

export function insertChoices(scale: number, barTicks: number): InsertChoice[] {
  const choices: InsertChoice[] = [
    {
      label: "Control",
      group: "MIDI",
      record: { kind: "midi", status: 11, data1: 7, data2: 100, channel: 0 },
    },
    {
      label: "Note",
      group: "MIDI",
      record: {
        kind: "note",
        key: 60,
        velocity: 96,
        length: 192 * scale,
        channel: 0,
      },
    },
    {
      label: "Program",
      group: "MIDI",
      record: { kind: "midi", status: 12, data1: 0, data2: 0, channel: 0 },
    },
    {
      label: "Pitch bend",
      group: "MIDI",
      record: { kind: "midi", status: 14, data1: 0, data2: 64, channel: 0 },
    },
    {
      label: "Channel pressure",
      group: "MIDI",
      record: { kind: "midi", status: 13, data1: 80, data2: 0, channel: 0 },
    },
    {
      label: "Poly pressure",
      group: "MIDI",
      record: { kind: "midi", status: 10, data1: 60, data2: 80, channel: 0 },
    },
  ];
  function command(label: string, subtype: number, value: number) {
    choices.push({
      group: "Commands",
      label,
      record: { kind: "command", subtype, value, channel: 0 },
    });
  }
  command("Absolute tempo", 1, 1200000);
  command("Relative tempo", 2, 0);
  command("Mute track", 3, 1);
  command("Unmute track", 4, 1);
  command("MIDI transport", 100, 0xfa);
  command("Switch MIDI Clock", 101, 1);
  command("Song select", 50, 0);
  command("Touch · click",21,1);
  command("Touch · raise",22,1);
  command("Touch · lower",23,1);
  command("Touch · strobe",24,0);
  command("Touch · auto sync",25,1);
  for (let i = 0; i < 8; i++)
    command(`RMG ${i < 4 ? "fader" : "knob"} ${(i % 4) + 1}`, 5 + i, 100);
  function mark(
    label: string,
    subtype: number,
    value = 0,
    kind = 0,
    text?: string,
  ) {
    choices.push({
      group: "Score",
      label,
      record: {
        kind: "symbol",
        symbol: {
          subtype,
          tick: 0,
          value,
          kind,
          text,
          lengthTicks: subtype === 64 || subtype === 65 ? barTicks : 0,
        },
      },
    });
  }
  mark("Text", 60, 0, 0, "");
  mark("Lyrics", 61, 0, 0, "");
  mark("Chord", 59, 0, 0, "");
  mark("Dynamics", 62);
  mark("Trill", 66);
  mark("Accent", 67, 22);
  mark("Slur", 64, 56);
  mark("Crescendo", 65, 64, 0);
  mark("Decrescendo", 65, 64, 1);
  mark("Line", 65, 64, 2);
  mark("Repeat ending", 65, 64, 3, "1.");
  mark("Repeat bar", 68, 1);
  mark("Multibar rest", 69, 2);
  return choices;
}
