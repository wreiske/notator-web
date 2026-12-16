/**
 * MIDI Manager — centralized Web MIDI device state management
 *
 * Singleton service that owns the MIDIAccess object, tracks all
 * connected inputs/outputs, handles hot-plug events, provides
 * MIDI Thru functionality, and parses incoming MIDI messages.
 */

import {
  cancelStagedDumps,
  clearPending,
  discardStaged,
  portControls,
  sendToPort,
} from "./port-queue";
import type { SendMidiCommandName } from "@/lib/son-parser/types";

// ─── Types ────────────────────────────────────────────────────────────

export interface MidiDeviceInfo {
  id: string;
  name: string;
  manufacturer: string;
  state: "connected" | "disconnected";
  type: "input" | "output";
}

export interface MidiInputMessage {
  type:
    | "note_on"
    | "note_off"
    | "control_change"
    | "program_change"
    | "pitch_wheel"
    | "aftertouch"
    | "channel_pressure"
    | "sysex"
    | "clock"
    | "other";
  channel: number;
  data: number[];
  timestamp: number;
  /** 0 = ST In 1, 1 = Unitor In 2, 2 = Unitor In 3. */
  port?: number;
  // Typed fields (populated based on message type)
  note?: number;
  velocity?: number;
  controller?: number;
  value?: number;
  program?: number;
  pressure?: number;
}

type MidiEventType =
  "deviceChange" | "midiMessage" | "inputActivity" | "outputActivity" | "panic";
type MidiEventCallback = (...args: unknown[]) => void;

// ─── LocalStorage Keys ────────────────────────────────────────────────

const LS_SELECTED_INPUT = "notator_midi_input_id";
const LS_PORT_INPUTS = "notator_midi_port_inputs";
const LS_SELECTED_OUTPUT = "notator_midi_output_id";
const LS_PORT_OUTPUTS = "notator_midi_port_outputs";
const LS_MIDI_THRU = "notator_midi_thru";
const LS_SYSEX = "notator_midi_sysex";

/** Special port output ID forcing a port to the built-in GM Synth */
export const PORT_OUTPUT_SYNTH = "__synth__";
export const NOTATOR_INPUT_LABELS = [
  "ST In 1",
  "Unitor In 2",
  "Unitor In 3",
] as const;
export const NOTATOR_PORT_LABELS = [
  "A (Internal)",
  "B (Export 1)",
  "C (Export 2)",
  "D (Export 3)",
  "E (Unitor 1)",
  "F (Unitor 2)",
] as const;

// ─── MidiManager ──────────────────────────────────────────────────────

export class MidiManager {
  private access: MIDIAccess | null = null;
  private _inputs: MidiDeviceInfo[] = [];
  private _outputs: MidiDeviceInfo[] = [];
  private connectedOutputs = new Set<MIDIOutput>();
  private _portInputIds: (string | null)[] = [null, null, null];
  private _selectedOutputId: string | null = null;
  /** Per-port (0..5 = Ports A..F) output overrides: null = follow default, PORT_OUTPUT_SYNTH = built-in synth, else Web MIDI output ID */
  private _portOutputIds: (string | null)[] = [
    null,
    null,
    null,
    null,
    null,
    null,
  ];
  private _midiThruEnabled: boolean = false;
  private _sysexEnabled: boolean = false;
  private _initialized: boolean = false;

  private activeInputs = new Map<number, MIDIInput>();
  private consumeInput?: (message: MidiInputMessage) => boolean;

  // Event listeners
  private listeners: Map<MidiEventType, Set<MidiEventCallback>> = new Map();

  constructor() {
    // Restore persisted settings (guard against Node 22+ SSR stub localStorage)
    if (
      typeof window !== "undefined" &&
      typeof window.localStorage?.getItem === "function"
    ) {
      this._portInputIds[0] = window.localStorage.getItem(LS_SELECTED_INPUT);
      try {
        const saved = JSON.parse(
          window.localStorage.getItem(LS_PORT_INPUTS) ?? "null",
        );
        if (Array.isArray(saved) && saved.length === 3) {
          this._portInputIds = saved.map((id, port) =>
            typeof id === "string" && id && saved.indexOf(id) === port
              ? id
              : null,
          );
        }
      } catch {
        // Keep the previous single-input preference.
      }
      this._selectedOutputId = window.localStorage.getItem(LS_SELECTED_OUTPUT);
      try {
        const rawPorts = window.localStorage.getItem(LS_PORT_OUTPUTS);
        if (rawPorts) {
          const parsed = JSON.parse(rawPorts);
          if (Array.isArray(parsed) && parsed.length === 6) {
            this._portOutputIds = parsed.map((v) =>
              typeof v === "string" ? v : null,
            );
          }
        }
      } catch {
        // Ignore malformed localStorage
      }
      this._midiThruEnabled =
        window.localStorage.getItem(LS_MIDI_THRU) === "true";
      this._sysexEnabled = window.localStorage.getItem(LS_SYSEX) === "true";
    }
  }

  // ─── Initialization ───────────────────────────────────────────────

  /** Check if Web MIDI API is available in this browser */
  get supported(): boolean {
    return typeof navigator !== "undefined" && "requestMIDIAccess" in navigator;
  }

  /** Whether the manager has been initialized with MIDI access */
  get initialized(): boolean {
    return this._initialized;
  }

  /**
   * Request MIDI access and start tracking devices.
   * Call this once when the app / player page mounts.
   */
  async init(): Promise<boolean> {
    if (this._initialized) return true;
    if (!this.supported) return false;

    try {
      let access: MIDIAccess;
      try {
        access = await navigator.requestMIDIAccess({
          sysex: this._sysexEnabled,
        });
      } catch (error) {
        if (!this._sysexEnabled) throw error;
        // Declining the extra permission must leave ordinary MIDI usable.
        this._sysexEnabled = false;
        this.persistSysex();
        access = await navigator.requestMIDIAccess({ sysex: false });
      }
      if (this.access) this.access.onstatechange = null;
      this.detachInputs();
      this.access = access;
      if (this._sysexEnabled && !access.sysexEnabled) {
        this._sysexEnabled = false;
        this.persistSysex();
      }
      this.refreshDevices();
      this.syncInputs();
      access.onstatechange = () => {
        this.refreshDevices();
        this.syncInputs();
        this.emit("deviceChange");
      };

      // Leave the built-in synth selected until the musician chooses a
      // destination. Never auto-send a song's setup to a newly found device.
      this._initialized = true;
      this.emit("deviceChange");
      return true;
    } catch (err) {
      console.warn("[MidiManager] MIDI access denied:", err);
      return false;
    }
  }

  // ─── Device Enumeration ───────────────────────────────────────────

  /** All available MIDI inputs */
  get inputs(): MidiDeviceInfo[] {
    return this._inputs;
  }

  /** All available MIDI outputs */
  get outputs(): MidiDeviceInfo[] {
    return this._outputs;
  }

  /** Refresh device lists from the MIDIAccess object */
  private refreshDevices(): void {
    if (!this.access) return;

    const inputs: MidiDeviceInfo[] = [];
    this.access.inputs.forEach((input) => {
      inputs.push({
        id: input.id,
        name: input.name || "Unknown MIDI Input",
        manufacturer: input.manufacturer || "",
        state: input.state,
        type: "input",
      });
    });
    this._inputs = inputs;

    const outputs: MidiDeviceInfo[] = [];
    const connected = new Set<MIDIOutput>();
    this.access.outputs.forEach((output) => {
      if (output.state === "connected") connected.add(output);
      outputs.push({
        id: output.id,
        name: output.name || "Unknown MIDI Output",
        manufacturer: output.manufacturer || "",
        state: output.state,
        type: "output",
      });
    });
    for (const old of this.connectedOutputs)
      if (!connected.has(old)) discardStaged(old);
    this.connectedOutputs = connected;
    this._outputs = outputs;

    // If selected devices are no longer connected, keep the IDs
    // (they may reconnect) but the UI should show disconnected state
  }

  // ─── Device Selection ─────────────────────────────────────────────

  get selectedInputId(): string | null {
    return this._portInputIds[0];
  }

  get portInputIds(): (string | null)[] {
    return [...this._portInputIds];
  }

  get selectedOutputId(): string | null {
    return this._selectedOutputId;
  }

  /** Per-port (0..5 = Ports A..F) output overrides */
  get portOutputIds(): (string | null)[] {
    return [...this._portOutputIds];
  }

  /** Select a MIDI output override for a Notator port (0..5 = A..F; null = Default) */
  selectPortOutput(portIndex: number, id: string | null): void {
    if (portIndex < 0 || portIndex >= 6) return;
    this._portOutputIds[portIndex] = id;
    this.persistSelection();
    this.emit("deviceChange");
  }

  /** Assign each physical device to exactly one Notator input. */
  selectInput(id: string | null, port = 0): void {
    if (!Number.isInteger(port) || port < 0 || port > 2) return;
    if (id) {
      const previous = this._portInputIds.indexOf(id);
      if (previous >= 0) this._portInputIds[previous] = null;
    }
    this._portInputIds[port] = id;
    this.persistSelection();
    this.syncInputs();
    this.emit("deviceChange");
  }

  /** Intercept device replies before recording and Thru. */
  setInputConsumer(
    consume: (message: MidiInputMessage) => boolean,
  ): () => void {
    this.consumeInput = consume;
    return () => {
      if (this.consumeInput === consume) this.consumeInput = undefined;
    };
  }

  /** Select a MIDI output device (null = use built-in synth) */
  selectOutput(id: string | null): void {
    this._selectedOutputId = id;
    this.persistSelection();
    this.emit("deviceChange");
  }

  /** Get the selected MIDIOutput port (for the PlaybackEngine) */
  getSelectedOutput(): MIDIOutput | null {
    if (!this.access || !this._selectedOutputId) return null;
    const port = this.access.outputs.get(this._selectedOutputId);
    return port && port.state === "connected" ? port : null;
  }

  /** Get the hardware MIDIOutput resolved for a Notator port (0..5 = A..F) */
  getOutputForPort(portIndex: number): MIDIOutput | null {
    if (!this.access) return null;
    const idx = Math.max(0, Math.min(5, portIndex | 0));
    const override = this._portOutputIds[idx];
    if (override === PORT_OUTPUT_SYNTH) return null;
    const targetId = override ?? this._selectedOutputId;
    if (!targetId) return null;
    const port = this.access.outputs.get(targetId);
    return port && port.state === "connected" ? port : null;
  }

  /**
   * Build a MidiOutput interface compatible with the PlaybackEngine
   * from the currently selected hardware output.
   */
  getMidiOutputForEngine(): import("./web-midi").MidiOutput | null {
    return this.wrapOutput(this.getSelectedOutput());
  }

  /** Build a PlaybackEngine-compatible MidiOutput for Notator Port A..F (0..5) */
  getMidiOutputForPort(
    portIndex: number,
  ): import("./web-midi").MidiOutput | null {
    return this.wrapOutput(this.getOutputForPort(portIndex));
  }

  private wrapOutput(
    port: MIDIOutput | null,
  ): import("./web-midi").MidiOutput | null {
    if (!port) return null;
    return {
      name: port.name || "MIDI Output",
      sysexEnabled: this.sysexEnabled,
      id: port.id,
      ...portControls(port),
      send: (data: number[], timestamp?: number) => {
        if (!this.sysexEnabled && data.includes(0xf0)) return false;
        try {
          sendToPort(port, data, timestamp);
        } catch {
          // Disconnected or malformed messages must not stop the scheduler.
          return false;
        }
        this.emit("outputActivity");
      },
    };
  }

  /** Send raw MIDI bytes (including SysEx or RMG) to a specific Notator port (default: Port A / default output) */
  sendRaw(bytes: number[], portIndex?: number, timestamp?: number): boolean {
    const output =
      portIndex !== undefined
        ? this.getOutputForPort(portIndex)
        : this.getSelectedOutput();
    if (
      !output ||
      bytes.length === 0 ||
      (!this.sysexEnabled && bytes.includes(0xf0))
    )
      return false;
    try {
      sendToPort(output, bytes, timestamp);
      this.emit("outputActivity");
      return true;
    } catch (err) {
      console.warn("[MidiManager] Failed to send raw MIDI:", err);
      return false;
    }
  }

  /** Return all distinct connected outputs currently configured (default + Ports A..F) */
  private getDistinctActiveOutputs(): MIDIOutput[] {
    const map = new Map<string, MIDIOutput>();
    const def = this.getSelectedOutput();
    if (def) map.set(def.id, def);
    for (let p = 0; p < 6; p++) {
      const out = this.getOutputForPort(p);
      if (out) map.set(out.id, out);
    }
    return [...map.values()];
  }

  /** Clock, transport and position follow the song's dedicated output. */
  sendRealtime(statusByte: number, timestamp?: number, port = 0): void {
    this.sendRaw([statusByte & 0xff], port, timestamp);
  }

  sendSpp(midiBeats16th: number, timestamp?: number, port = 0): void {
    const clamped = Math.max(0, Math.min(16383, Math.floor(midiBeats16th)));
    this.sendRaw(
      [0xf2, clamped & 0x7f, (clamped >> 7) & 0x7f],
      port,
      timestamp,
    );
  }

  private persistSelection(): void {
    if (
      typeof window === "undefined" ||
      typeof window.localStorage?.setItem !== "function"
    )
      return;
    try {
      const store = window.localStorage;
      if (this.selectedInputId)
        store.setItem(LS_SELECTED_INPUT, this.selectedInputId);
      else store.removeItem(LS_SELECTED_INPUT);
      if (this._selectedOutputId)
        store.setItem(LS_SELECTED_OUTPUT, this._selectedOutputId);
      else store.removeItem(LS_SELECTED_OUTPUT);
      store.setItem(LS_PORT_INPUTS, JSON.stringify(this._portInputIds));
      store.setItem(LS_PORT_OUTPUTS, JSON.stringify(this._portOutputIds));
    } catch {
      // Ignore quota errors
    }
  }

  // ─── MIDI Input ───────────────────────────────────────────────────

  private syncInputs(): void {
    // Remove stale handlers before assigning any moved or reconnected port.
    for (const [index, input] of this.activeInputs) {
      const id = this._portInputIds[index];
      if (
        !id ||
        this.access?.inputs.get(id) !== input ||
        input.state !== "connected"
      ) {
        input.onmidimessage = null;
        this.activeInputs.delete(index);
      }
    }
    this._portInputIds.forEach((id, index) => {
      if (!id || this.activeInputs.has(index)) return;
      const port = this.access?.inputs.get(id);
      if (!port || port.state !== "connected") return;
      this.activeInputs.set(index, port);
      port.onmidimessage = (event) => {
        if (!event.data?.length || this.activeInputs.get(index) !== port)
          return;
        this.emit("inputActivity");
        const msg = this.parseMessage(event.data, event.timeStamp);
        msg.port = index;
        if (this.consumeInput?.(msg)) return;
        this.emit("midiMessage", msg);
        // Clock, transport and position are handled by the sync engine.
        if (this._midiThruEnabled && msg.data[0] <= 0xf0)
          this.sendRaw(msg.data);
      };
    });
  }

  private detachInputs(): void {
    for (const input of this.activeInputs.values()) input.onmidimessage = null;
    this.activeInputs.clear();
  }

  /** Parse raw MIDI bytes into a typed MidiInputMessage */
  private parseMessage(data: Uint8Array, timestamp: number): MidiInputMessage {
    const status = data[0];
    const rawData = Array.from(data);

    // System messages (status >= 0xF0)
    if (status >= 0xf0) {
      if (status === 0xf0) {
        return { type: "sysex", channel: 0, data: rawData, timestamp };
      }
      if (status === 0xf8) {
        return { type: "clock", channel: 0, data: rawData, timestamp };
      }
      return { type: "other", channel: 0, data: rawData, timestamp };
    }

    const channel = status & 0x0f;
    const msgType = status & 0xf0;

    switch (msgType) {
      case 0x90: // Note On
        return {
          type: data[2] > 0 ? "note_on" : "note_off",
          channel,
          data: rawData,
          timestamp,
          note: data[1],
          velocity: data[2],
        };

      case 0x80: // Note Off
        return {
          type: "note_off",
          channel,
          data: rawData,
          timestamp,
          note: data[1],
          velocity: data[2],
        };

      case 0xb0: // Control Change
        return {
          type: "control_change",
          channel,
          data: rawData,
          timestamp,
          controller: data[1],
          value: data[2],
        };

      case 0xc0: // Program Change
        return {
          type: "program_change",
          channel,
          data: rawData,
          timestamp,
          program: data[1],
        };

      case 0xe0: // Pitch Wheel
        return {
          type: "pitch_wheel",
          channel,
          data: rawData,
          timestamp,
          value: ((data[2] << 7) | data[1]) - 8192,
        };

      case 0xa0: // Polyphonic Aftertouch
        return {
          type: "aftertouch",
          channel,
          data: rawData,
          timestamp,
          note: data[1],
          pressure: data[2],
        };

      case 0xd0: // Channel Pressure
        return {
          type: "channel_pressure",
          channel,
          data: rawData,
          timestamp,
          pressure: data[1],
        };

      default:
        return { type: "other", channel, data: rawData, timestamp };
    }
  }

  // ─── MIDI Thru ────────────────────────────────────────────────────

  get midiThruEnabled(): boolean {
    return this._midiThruEnabled;
  }

  toggleMidiThru(): void {
    this._midiThruEnabled = !this._midiThruEnabled;
    if (
      typeof window !== "undefined" &&
      typeof window.localStorage?.setItem === "function"
    ) {
      window.localStorage.setItem(LS_MIDI_THRU, String(this._midiThruEnabled));
    }
    this.emit("deviceChange");
  }

  // ─── SysEx ────────────────────────────────────────────────────────

  get sysexEnabled(): boolean {
    return this._sysexEnabled;
  }

  /**
   * Toggle SysEx support. When enabling, this re-requests MIDI access
   * with sysex: true (browser will prompt the user).
   */
  async toggleSysex(): Promise<void> {
    this._sysexEnabled = !this._sysexEnabled;
    if (!this._sysexEnabled)
      for (const port of this.connectedOutputs) cancelStagedDumps(port);
    this._initialized = false;
    if (!(await this.init())) {
      this._sysexEnabled = false;
      this._initialized = !!this.access;
    }
    this.persistSysex();
    this.emit("deviceChange");
  }

  private persistSysex(): void {
    try {
      if (typeof window !== "undefined")
        window.localStorage?.setItem(LS_SYSEX, String(this._sysexEnabled));
    } catch {
      // Permission still applies to this session.
    }
  }

  // ─── Panic ────────────────────────────────────────────────────────

  /** Send All Notes Off on all 16 channels to all active configured outputs */
  panic(): void {
    this.emit("panic");
    const outputs = this.getDistinctActiveOutputs();
    for (const output of outputs) {
      clearPending(output);
      for (let ch = 0; ch < 16; ch++) {
        try {
          sendToPort(output, [0xb0 | ch, 64, 0]); // Sustain off
          sendToPort(output, [0xb0 | ch, 123, 0]); // All notes off
          sendToPort(output, [0xb0 | ch, 120, 0]); // All sound off
        } catch {
          break; // A disconnected device must not prevent clearing other ports.
        }
      }
    }
  }

  /**
   * Send Notator SL 3.21's Stop-time Active Sensing (`0xFE`) burst (`hdr 0x375 bit 3` inverted):
   * when `suppressActiveSensing` (`Active-Sense NoBreak`) is false, sends `0xFE` x3 on port A
   * and x1 on additional active ports B..F (`N:0x173a6..0x173ea`); when true, suppresses `0xFE`.
   */
  sendActiveSenseStop(suppressActiveSensing = false): number {
    if (suppressActiveSensing) return 0;
    let sent = 0;
    const seen = new Set<string>();
    const portA = this.getOutputForPort(0) ?? this.getSelectedOutput();
    if (portA) {
      seen.add(portA.id);
      for (let i = 0; i < 3; i++) {
        try {
          sendToPort(portA, [0xfe]);
        } catch {
          break;
        }
      }
      sent++;
    }
    for (let p = 1; p < 6; p++) {
      const out = this.getOutputForPort(p);
      if (out && !seen.has(out.id)) {
        seen.add(out.id);
        try {
          sendToPort(out, [0xfe]);
          sent++;
        } catch {
          // Ignore disconnected secondary port.
        }
      }
    }
    if (sent > 0) this.emit("outputActivity");
    return sent;
  }

  /**
   * Send one of Notator SL 3.21's `MIDI -> SEND TO MIDI` 16-channel commands
   * (`CR3 0x6a..0x6d`, `NOTATOR.PRG 0x018d64..0x018d82`).
   * When `command === "resetControls"` and `!opts?.suppressActiveSensing`, also
   * sends trailing `0xFE` Active Sensing (`N:0x18980..0x18990`).
   * Returns the number of connected outputs the packets were sent to.
   */
  sendMidiCommand(
    command: SendMidiCommandName,
    opts?: { suppressActiveSensing?: boolean },
  ): number {
    const packets = midiCommandPackets(command);
    const outputs = this.getDistinctActiveOutputs();
    let sentOutputs = 0;
    for (const output of outputs) {
      if (command === "resetControls") clearPending(output);
      let ok = true;
      for (const bytes of packets) {
        try {
          sendToPort(output, bytes);
        } catch {
          ok = false;
          break;
        }
      }
      if (ok && command === "resetControls" && !opts?.suppressActiveSensing) {
        try {
          sendToPort(output, [0xfe]);
        } catch {
          ok = false;
        }
      }
      if (ok) sentOutputs++;
    }
    if (command === "resetControls") this.emit("panic");
    return sentOutputs;
  }

  // ─── Event Emitter ────────────────────────────────────────────────

  on(event: MidiEventType, callback: MidiEventCallback): void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(callback);
  }

  off(event: MidiEventType, callback: MidiEventCallback): void {
    this.listeners.get(event)?.delete(callback);
  }

  private emit(event: MidiEventType, ...args: unknown[]): void {
    this.listeners.get(event)?.forEach((cb) => {
      try {
        cb(...args);
      } catch (err) {
        console.warn(`[MidiManager] Error in ${event} listener:`, err);
      }
    });
  }

  // ─── Cleanup ──────────────────────────────────────────────────────

  destroy(): void {
    this.detachInputs();
    for (const port of this.connectedOutputs) discardStaged(port);
    this.connectedOutputs.clear();
    this.consumeInput = undefined;
    if (this.access) {
      this.access.onstatechange = null;
    }
    this.access = null;
    this.listeners.clear();
    this._initialized = false;
  }
}

/** Exact 16-channel MIDI packets emitted by `NOTATOR.PRG` (`0x018d64..0x018d82`). */
export function midiCommandPackets(command: SendMidiCommandName): number[][] {
  const out: number[][] = [];
  for (let ch = 0; ch < 16; ch++) {
    switch (command) {
      case "resetControls":
        out.push([0xd0 | ch, 0x00]);
        out.push([0xe0 | ch, 0x00, 0x40]);
        out.push([0xb0 | ch, 0x01, 0x00]);
        out.push([0xb0 | ch, 0x40, 0x00]);
        out.push([0xb0 | ch, 0x7b, 0x00]);
        break;
      case "omniOffPoly":
        out.push([0xb0 | ch, 0x7c, 0x00]);
        out.push([0xb0 | ch, 0x7f, 0x00]);
        break;
      case "omniOnPoly":
        out.push([0xb0 | ch, 0x7d, 0x00]);
        break;
      case "maxVolume":
        out.push([0xb0 | ch, 0x07, 0x7f]);
        break;
    }
  }
  return out;
}

// ─── Singleton ──────────────────────────────────────────────────────

let _instance: MidiManager | null = null;

/** Get the singleton MidiManager instance */
export function getMidiManager(): MidiManager {
  if (!_instance) {
    _instance = new MidiManager();
  }
  return _instance;
}
