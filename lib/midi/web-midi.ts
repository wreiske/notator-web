/**
 * Web MIDI API integration
 *
 * Handles requesting MIDI access and sending MIDI messages
 * to connected output devices.
 */

/** Some Web MIDI implementations omit clear(), and ports can disconnect
 * between scheduling a note and cancelling it. */
export function clearPending(output: MIDIOutput): void {
  try {
    (output as MIDIOutput & { clear?: () => void }).clear?.();
  } catch {
    // Disconnected ports have no usable queue.
  }
}

export interface MidiOutput {
  name: string;
  id: string;
  clear?: () => void;
  sysexEnabled?: boolean;
  send: (data: number[], timestamp?: number) => void | boolean;
  /** A scheduled DIN transfer may span several playback frames. */
  sendDump?: (
    data: number[],
    timestamp?: number,
    slot?: number,
  ) => void | boolean;
  afterSend?: (at: number, ready: (at: number) => void) => void;
}

/** Check if Web MIDI API is available */
export function isMidiSupported(): boolean {
  return typeof navigator !== "undefined" && "requestMIDIAccess" in navigator;
}

/** Request MIDI access and return available outputs */
export async function getMidiAccess(): Promise<{
  outputs: MidiOutput[];
  access: MIDIAccess;
} | null> {
  if (!isMidiSupported()) return null;

  try {
    const access = await navigator.requestMIDIAccess({ sysex: false });
    const outputs: MidiOutput[] = [];

    access.outputs.forEach((output) => {
      outputs.push({
        name: output.name || "Unknown MIDI Device",
        id: output.id,
        clear: () => clearPending(output),
        send: (data: number[], timestamp?: number) => {
          output.send(data, timestamp);
        },
      });
    });

    return { outputs, access };
  } catch (err) {
    console.warn("Web MIDI access denied:", err);
    return null;
  }
}

/** Send a Note On message */
export function noteOn(
  output: MidiOutput,
  channel: number,
  note: number,
  velocity: number,
  timestamp?: number,
): void {
  const status = 0x90 | (channel & 0x0f);
  output.send([status, note & 0x7f, velocity & 0x7f], timestamp);
}

/** Send a Note Off message */
export function noteOff(
  output: MidiOutput,
  channel: number,
  note: number,
  timestamp?: number,
  velocity: number = 0,
): void {
  const status = 0x80 | (channel & 0x0f);
  output.send([status, note & 0x7f, velocity & 0x7f], timestamp);
}

/** Send a Pitch Wheel change message */
export function pitchWheel(
  output: MidiOutput,
  channel: number,
  value: number,
  timestamp?: number,
): void {
  const status = 0xe0 | (channel & 0x0f);
  // Convert -8192..8191 range to 14-bit value (0..16383)
  const midiValue = Math.max(0, Math.min(16383, value + 8192));
  const lsb = midiValue & 0x7f;
  const msb = (midiValue >> 7) & 0x7f;
  output.send([status, lsb, msb], timestamp);
}

/** Send All Notes Off on a channel */
export function allNotesOff(
  output: MidiOutput,
  channel: number,
  timestamp?: number,
): void {
  const status = 0xb0 | (channel & 0x0f);
  output.send([status, 123, 0], timestamp); // CC 123 = All Notes Off
}

/** Send All Notes Off on all 16 channels */
export function panic(output: MidiOutput): void {
  output.clear?.();
  for (let ch = 0; ch < 16; ch++) {
    controlChange(output, ch, 64, 0);
    allNotesOff(output, ch);
  }
}

/** Send a Control Change message */
export function controlChange(
  output: MidiOutput,
  channel: number,
  controller: number,
  value: number,
  timestamp?: number,
): void {
  const status = 0xb0 | (channel & 0x0f);
  output.send([status, controller & 0x7f, value & 0x7f], timestamp);
}

/** Send a Program Change message */
export function programChange(
  output: MidiOutput,
  channel: number,
  program: number,
  timestamp?: number,
): void {
  const status = 0xc0 | (channel & 0x0f);
  output.send([status, program & 0x7f], timestamp);
}

/** Send a Polyphonic Aftertouch (Key Pressure) message */
export function aftertouch(
  output: MidiOutput,
  channel: number,
  note: number,
  pressure: number,
  timestamp?: number,
): void {
  const status = 0xa0 | (channel & 0x0f);
  output.send([status, note & 0x7f, pressure & 0x7f], timestamp);
}

/** Send a Channel Pressure (Aftertouch) message */
export function channelPressure(
  output: MidiOutput,
  channel: number,
  pressure: number,
  timestamp?: number,
): void {
  const status = 0xd0 | (channel & 0x0f);
  output.send([status, pressure & 0x7f], timestamp);
}

/** Send a System Exclusive message (requires sysex access) */
export function sendSysEx(
  output: MidiOutput,
  data: Uint8Array | number[],
  timestamp?: number,
): void {
  output.send(Array.from(data), timestamp);
}

/** Send raw MIDI bytes */
export function sendRaw(
  output: MidiOutput,
  data: number[],
  timestamp?: number,
): void {
  output.send(data, timestamp);
}
