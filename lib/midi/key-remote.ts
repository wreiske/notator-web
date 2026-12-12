import type { SongFlags, ThruProcessResult } from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import type { MidiInputMessage } from "./midi-manager";

// C:17fee dispatches these eleven offsets via the words at C:43d1e.
// Both the UI and transport use the order of the keys, including sharps.
export const remoteKeys = [
  "Start",
  "Record",
  "Stop",
  "Punch",
  "Continue",
  "Rewind",
  "Drop",
  "Forward",
  "Previous track",
  "Cycle",
  "Next track",
] as const;
export type RemoteCommand = (typeof remoteKeys)[number];

export function remotePitch(note: number) {
  const pitch = [
    "C",
    "C♯",
    "D",
    "D♯",
    "E",
    "F",
    "F♯",
    "G",
    "G♯",
    "A",
    "A♯",
    "B",
  ][note % 12];
  return pitch + (Math.floor(note / 12) - 2);
}

/** Key Remote is global. The input filter still wins, even with raw
 * hardware Thru. Consume both releases and pedal zero without retriggering. */
export function keyRemote(
  doc: Pick<SonDocument, "thruProcessMidi">,
  flags: SongFlags,
  msg: MidiInputMessage,
  run: (command: RemoteCommand) => void,
): boolean {
  const [status, key] = msg.data;
  const kind = status >> 4;
  const base = flags.remoteBasicNote ?? 36;
  if (!flags.midiRemoteControl || kind < 8 || kind > 14 || msg.data.length < 2)
    return false;
  const pedal = kind === 11 && key === (flags.dropControlCc ?? 65);
  const inRange =
    (kind === 8 || kind === 9) && key >= base && key < base + remoteKeys.length;
  // A live Transform may turn e.g. a wheel or pressure message into a
  // remote key. Only Rust knows the final event and the port's data latch.
  // Transport interception occurs before track filtering. Use a valid
  // slot even on an empty pattern or while switching the upper bank.
  const r: ThruProcessResult = doc.thruProcessMidi(
    1,
    0,
    msg.port ?? 0,
    msg.data,
  );
  if (r.control === "keyRemote" && r.controlValue != null) {
    const command = remoteKeys[r.controlValue - base];
    if (command) run(command);
  } else if (r.control === "dropControl" && r.controlValue) {
    run("Drop");
  }
  // A transformed copy can be a command alongside a recordable original.
  // Raw hardware Thru remains independent for unrelated filtered messages.
  return (
    !r.recordable && (r.control !== null || pedal || inRange || !!r.transformed)
  );
}
