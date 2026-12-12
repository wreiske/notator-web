import type { EventEdit, EventInfo, MidiColumn } from "@/lib/son-parser/types";

export type MidiRowEdit = Extract<EventEdit, { kind: "midiInput" }>;
export type MidiLearnHost = {
  connected: boolean;
  connect: (receive: ((bytes: Uint8Array | number[]) => void) | null) => void;
};

export function midiEditable(event?: EventInfo) {
  return (
    !!event &&
    ((event.status === 9 && event.data2 > 0) ||
      (event.status >= 10 && event.status <= 14))
  );
}

export function entryLabels(event: EventInfo) {
  if (event.status === 9) return ["Pitch and velocity", "Pitch", "Velocity"];
  if (event.status === 10) return ["Pitch and pressure", "Pitch", "Pressure"];
  if (event.status === 11) return ["Number and value", "Number", "Value"];
  if (event.status === 14) return ["Full wheel", "Low byte", "High byte"];
  return [event.status === 12 ? "Program" : "Pressure"];
}

/** The original MIDI In field accepts the first matching value until
 * the event cursor moves. Claim synchronously even for a rapid CC sweep. */
export class MidiEntry {
  private received = false;
  constructor(
    readonly event: EventInfo,
    readonly column: MidiColumn,
  ) {}
  take(message: Uint8Array | number[]): MidiRowEdit | null {
    const { event: e, column } = this;
    if (this.received || !midiEditable(e) || message[0] >> 4 !== e.status)
      return null;
    if (
      message.length !== ([12, 13].includes(e.status) ? 2 : 3) ||
      (e.status === 9 && message[2] === 0)
    )
      return null;
    const bytes = Array.from(message);
    if (
      bytes.some((b, i) => !Number.isInteger(b) || b < 0 || b > (i ? 127 : 255))
    )
      return null;
    this.received = true;
    return { kind: "midiInput", index: e.index, column, bytes };
  }
}
