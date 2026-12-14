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
export type RemoteSource = "key" | "pedal";

/** N:146e6,14720 keep one pending key and one pending pedal press.
 * C:1b076,1b084 read and clear them independently, key first. */
export class RemotePanel {
  private key?: RemoteCommand;
  private pedal?: RemoteCommand;

  press(command: RemoteCommand, source: RemoteSource) {
    this[source] = command;
  }

  poll(source: RemoteSource) {
    const command = this[source];
    this[source] = undefined;
    return command;
  }

  clear() {
    this.key = this.pedal = undefined;
  }
}

/** Optional foreground polls. Use the next two browser frames as the
 * display passes. Always stop immediately, even if a frame is suspended. */
export function remoteDisplayQueue(
  run: (command: RemoteCommand) => void,
  request = requestAnimationFrame,
  cancel = cancelAnimationFrame,
) {
  const panel = new RemotePanel();
  let frame: number | undefined;
  const clear = () => {
    if (frame != null) cancel(frame);
    frame = undefined;
    panel.clear();
  };
  const flush = () => {
    frame = undefined;
    for (const source of ["key", "pedal"] as const) {
      const command = panel.poll(source);
      if (command) run(command);
    }
  };
  return {
    clear,
    press(command: RemoteCommand, source: RemoteSource) {
      if (command === "Stop") {
        clear();
        run(command);
        return;
      }
      panel.press(command, source);
      if (frame == null)
        frame = request(() => {
          frame = request(flush);
        });
    },
  };
}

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
  run: (command: RemoteCommand, source: RemoteSource) => void,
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
    if (command) run(command, "key");
  } else if (r.control === "dropControl" && r.controlValue) {
    run("Drop", "pedal");
  }
  // A transformed copy can be a command alongside a recordable original.
  // Raw hardware Thru remains independent for unrelated filtered messages.
  return (
    !r.recordable && (r.control !== null || pedal || inRange || !!r.transformed)
  );
}
