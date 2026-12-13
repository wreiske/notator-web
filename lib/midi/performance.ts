import type {
  MidiMixerEvent,
  PlaySource,
  TrackEvent,
} from "@/lib/son-parser/types";
import type { MidiOutput } from "./web-midi";
import { BulkTransfer, validSysEx, type DumpCommand } from "./bulk-transfer";

/** Slot 7 templates come from the file. Accept one well-formed message.
 * Convert it to the ordinary playback type so GM routing, overrides,
 * the internal synth and note tracking work the same as on a MIDI track. */
export function templateMessage(
  bytes: number[],
  tick: number,
): { event: TrackEvent; channel: number } | null {
  const [status, a, b] = bytes;
  if (status === 0xf0 && validSysEx(bytes)) {
    return { event: { type: "sysex", tick, data: bytes }, channel: 0 };
  }
  if (!(status >= 128 && status < 240 && Number.isInteger(status))) return null;
  const kind = status >> 4;
  const channel = status & 15;
  if (
    bytes.length !== (kind === 12 || kind === 13 ? 2 : 3) ||
    !bytes.slice(1).every((v) => Number.isInteger(v) && v >= 0 && v < 128)
  )
    return null;
  let event: TrackEvent;
  switch (kind) {
    case 8:
      event = { type: "note_off", tick, note: a, velocity: b };
      break;
    case 9:
      event = b
        ? { type: "note_on", tick, note: a, velocity: b }
        : { type: "note_off", tick, note: a, velocity: 0, viaNoteOn: true };
      break;
    case 10:
      event = { type: "aftertouch", tick, note: a, pressure: b };
      break;
    case 11:
      event = { type: "control_change", tick, controller: a, value: b };
      break;
    case 12:
      event = { type: "program_change", tick, program: a };
      break;
    case 13:
      event = { type: "channel_pressure", tick, pressure: a };
      break;
    case 14:
      event = { type: "pitch_wheel", tick, value: ((b << 7) | a) - 8192 };
      break;
    default:
      return null;
  }
  return { event, channel };
}

export class MidiPerformance {
  // The 64 mixer faders are independent of the musical channel map.
  private levels = new Uint8Array(64);
  private muted = new Uint8Array(64);
  private transfers = new Map<string, BulkTransfer>();
  private manual?: { transfer: BulkTransfer; cancel: () => void };

  constructor(private readonly warn: (message: string) => void) {}

  reset() {
    this.levels.fill(0);
    this.muted.fill(0);
    this.cancelTransfers();
  }

  cancelTransfers() {
    this.manual?.cancel();
    for (const transfer of this.transfers.values()) transfer.cancel();
    this.transfers.clear();
  }

  get waiting() {
    for (const transfer of this.transfers.values())
      if (transfer.waiting) return true;
    return false;
  }

  cancelMuted(audible: (slot: number) => boolean) {
    for (const transfer of this.transfers.values())
      transfer.cancelMuted(audible);
  }

  mixer(
    event: MidiMixerEvent,
    source: PlaySource | null,
    out: MidiOutput | null,
    time?: number,
  ) {
    if (event.kind === "trackLoop" || event.index < 1 || event.index > 64)
      return;
    const index = event.index - 1;
    if (event.kind === "level") this.levels[index] = event.level;
    else if (event.flagType === 6) this.muted[index] = Number(event.on);
    else return;
    const bytes = source?.mixerBytes?.(
      event,
      Boolean(this.muted[index]),
      this.levels[index],
    );
    if (bytes) out?.send(Array.from(bytes), time);
  }

  chaseMixer(bytes: number[], out: MidiOutput | null, time?: number) {
    if (bytes.length !== 3 || (bytes[0] & 0xf0) !== 0xe0) return;
    const index = (bytes[0] & 15) + ((bytes[1] & 3) << 4);
    // A mute command is preceded by the remembered level on a locate.
    if (!(bytes[1] & 0x20))
      this.levels[index] = (bytes[2] << 1) | ((bytes[1] >> 6) & 1);
    this.muted[index] = Number(!!(bytes[1] & 0x30));
    out?.send(bytes, time);
  }

  queue(out: MidiOutput, command: DumpCommand, time?: number, slot?: number) {
    if (out.sysexEnabled === false || this.manual) return;
    let transfer = this.transfers.get(out.id);
    if (!transfer) {
      transfer = new BulkTransfer({
        send: (data, stamp, source) =>
          out.sendDump
            ? out.sendDump(data, stamp, source)
            : out.send(data, stamp),
        afterSend: out.afterSend,
        error: this.warn,
      });
      this.transfers.set(out.id, transfer);
    }
    transfer.enqueue([command], time, slot);
  }

  manualDump(
    out: MidiOutput,
    commands: DumpCommand[],
    status: (message: string, done: boolean) => void,
  ) {
    this.cancelTransfers();
    const end = (text: string) => {
      this.manual = undefined;
      status(text, true);
    };
    const transfer = new BulkTransfer({
      send: (data) => out.send(data),
      error: end,
      progress: (text) => status(text, false),
    });
    const cancel = () => {
      if (this.manual?.transfer === transfer) {
        transfer.cancel();
        end("Transfer cancelled.");
      }
    };
    this.manual = { transfer, cancel };
    transfer.enqueue(commands, undefined, undefined, () =>
      end("SysEx transfer complete."),
    );
    return cancel;
  }

  receive(bytes: number[], port: number, time: number) {
    if (this.manual) return this.manual.transfer.receive(bytes, port, time);
    // An incoming reply can satisfy only one pending transaction.
    for (const transfer of this.transfers.values()) {
      if (transfer.receive(bytes, port, time)) return true;
    }
    return false;
  }
}
