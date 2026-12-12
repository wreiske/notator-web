/**
 * MIDI Manager — centralized Web MIDI device state management
 *
 * Singleton service that owns the MIDIAccess object, tracks all
 * connected inputs/outputs, handles hot-plug events, provides
 * MIDI Thru functionality, and parses incoming MIDI messages.
 */

import { clearPending } from "./web-midi";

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
  // Typed fields (populated based on message type)
  note?: number;
  velocity?: number;
  controller?: number;
  value?: number;
  program?: number;
  pressure?: number;
}

type MidiEventType =
  | "deviceChange"
  | "midiMessage"
  | "inputActivity"
  | "outputActivity";
type MidiEventCallback = (...args: unknown[]) => void;

// ─── LocalStorage Keys ────────────────────────────────────────────────

const LS_SELECTED_INPUT = "notator_midi_input_id";
const LS_SELECTED_OUTPUT = "notator_midi_output_id";
const LS_PORT_OUTPUTS = "notator_midi_port_outputs";
const LS_MIDI_THRU = "notator_midi_thru";
const LS_SYSEX = "notator_midi_sysex";

/** Special port output ID forcing a port to the built-in GM Synth */
export const PORT_OUTPUT_SYNTH = "__synth__";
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
  private _selectedInputId: string | null = null;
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

  // Active MIDI input listener
  private activeInputPort: MIDIInput | null = null;

  // Event listeners
  private listeners: Map<MidiEventType, Set<MidiEventCallback>> = new Map();

  constructor() {
    // Restore persisted settings (guard against Node 22+ SSR stub localStorage)
    if (
      typeof window !== "undefined" &&
      typeof window.localStorage?.getItem === "function"
    ) {
      this._selectedInputId = window.localStorage.getItem(LS_SELECTED_INPUT);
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
      this.access = await navigator.requestMIDIAccess({
        sysex: this._sysexEnabled,
      });

      // Initial device scan
      this.refreshDevices();

      // Listen for hot-plug events
      this.access.onstatechange = () => {
        this.refreshDevices();
        this.emit("deviceChange");
      };

      // Restore selected input listener
      if (this._selectedInputId) {
        this.attachInputListener(this._selectedInputId);
      }

      // Auto-select first available MIDI output if no persisted selection.
      // This prefers hardware/system GM synth (e.g. macOS DLS Synth) over
      // the built-in WebAudioFont, which generally sounds better.
      if (!this._selectedOutputId && this._outputs.length > 0) {
        const firstConnected = this._outputs.find(
          (d) => d.state === "connected",
        );
        if (firstConnected) {
          this._selectedOutputId = firstConnected.id;
          this.persistSelection();
          console.log(
            `[MidiManager] Auto-selected MIDI output: ${firstConnected.name}`,
          );
        }
      }

      this._initialized = true;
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
    this.access.outputs.forEach((output) => {
      outputs.push({
        id: output.id,
        name: output.name || "Unknown MIDI Output",
        manufacturer: output.manufacturer || "",
        state: output.state,
        type: "output",
      });
    });
    this._outputs = outputs;

    // If selected devices are no longer connected, keep the IDs
    // (they may reconnect) but the UI should show disconnected state
  }

  // ─── Device Selection ─────────────────────────────────────────────

  get selectedInputId(): string | null {
    return this._selectedInputId;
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

  /** Select a MIDI input device (null = none) */
  selectInput(id: string | null): void {
    // Detach old listener
    this.detachInputListener();

    this._selectedInputId = id;
    this.persistSelection();

    // Attach new listener
    if (id) {
      this.attachInputListener(id);
    }

    this.emit("deviceChange");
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
  getMidiOutputForPort(portIndex: number): import("./web-midi").MidiOutput | null {
    return this.wrapOutput(this.getOutputForPort(portIndex));
  }

  private wrapOutput(port: MIDIOutput | null): import("./web-midi").MidiOutput | null {
    if (!port) return null;
    return {
      name: port.name || "MIDI Output",
      id: port.id,
      clear: () => clearPending(port),
      send: (data: number[], timestamp?: number) => {
        if (data[0] === 0xf0 && !this.sysexEnabled) return;
        try {
          port.send(data, timestamp);
        } catch {
          // Disconnected or malformed messages must not stop the scheduler.
          return;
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
    if (!output || bytes.length === 0) return false;
    try {
      output.send(bytes, timestamp);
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

  /** Send a 1-byte MIDI Real-Time message (0xF8 Clock, 0xFA Start, 0xFB Cont, 0xFC Stop) */
  sendRealtime(statusByte: number, timestamp?: number): void {
    const outputs = this.getDistinctActiveOutputs();
    for (const out of outputs) {
      try {
        out.send([statusByte & 0xff], timestamp);
      } catch {
        // Ignore transient disconnect
      }
    }
    if (outputs.length > 0) this.emit("outputActivity");
  }

  /** Send Song Position Pointer (0xF2 lsb msb) in 16th-note MIDI beats */
  sendSpp(midiBeats16th: number, timestamp?: number): void {
    const clamped = Math.max(0, Math.min(16383, Math.floor(midiBeats16th)));
    const lsb = clamped & 0x7f;
    const msb = (clamped >> 7) & 0x7f;
    const outputs = this.getDistinctActiveOutputs();
    for (const out of outputs) {
      try {
        out.send([0xf2, lsb, msb], timestamp);
      } catch {
        // Ignore transient disconnect
      }
    }
    if (outputs.length > 0) this.emit("outputActivity");
  }

  private persistSelection(): void {
    if (
      typeof window === "undefined" ||
      typeof window.localStorage?.setItem !== "function"
    )
      return;
    if (this._selectedInputId) {
      localStorage.setItem(LS_SELECTED_INPUT, this._selectedInputId);
    } else {
      localStorage.removeItem(LS_SELECTED_INPUT);
    }
    if (this._selectedOutputId) {
      localStorage.setItem(LS_SELECTED_OUTPUT, this._selectedOutputId);
    } else {
      localStorage.removeItem(LS_SELECTED_OUTPUT);
    }
    try {
      localStorage.setItem(
        LS_PORT_OUTPUTS,
        JSON.stringify(this._portOutputIds),
      );
    } catch {
      // Ignore quota errors
    }
  }

  // ─── MIDI Input ───────────────────────────────────────────────────

  private attachInputListener(inputId: string): void {
    if (!this.access) return;
    const port = this.access.inputs.get(inputId);
    if (!port) return;

    this.activeInputPort = port;
    port.onmidimessage = ((event: Event) => {
      const midiEvent = event as MIDIMessageEvent;
      if (!midiEvent.data || midiEvent.data.length === 0) return;

      this.emit("inputActivity");

      const msg = this.parseMessage(midiEvent.data, midiEvent.timeStamp);

      // Emit parsed message
      this.emit("midiMessage", msg);

      // MIDI Thru: forward raw data to output
      if (this._midiThruEnabled) {
        const output = this.getSelectedOutput();
        if (output) {
          output.send(Array.from(midiEvent.data));
          this.emit("outputActivity");
        }
      }
    }) as EventListener;
  }

  private detachInputListener(): void {
    if (this.activeInputPort) {
      this.activeInputPort.onmidimessage = null;
      this.activeInputPort = null;
    }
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
    if (
      typeof window !== "undefined" &&
      typeof window.localStorage?.setItem === "function"
    ) {
      window.localStorage.setItem(LS_SYSEX, String(this._sysexEnabled));
    }

    // Re-request access with updated sysex flag
    if (this._initialized) {
      this._initialized = false;
      this.detachInputListener();
      this.access = null;
      await this.init();
    }
  }

  // ─── Panic ────────────────────────────────────────────────────────

  /** Send All Notes Off on all 16 channels to all active configured outputs */
  panic(): void {
    const outputs = this.getDistinctActiveOutputs();
    for (const output of outputs) {
      clearPending(output);
      for (let ch = 0; ch < 16; ch++) {
        try {
          output.send([0xb0 | ch, 64, 0]); // Sustain off
          output.send([0xb0 | ch, 123, 0]); // All notes off
          output.send([0xb0 | ch, 120, 0]); // All sound off
        } catch {
          break; // A disconnected device must not prevent clearing other ports.
        }
      }
    }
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
    this.detachInputListener();
    if (this.access) {
      this.access.onstatechange = null;
    }
    this.listeners.clear();
    this._initialized = false;
  }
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
