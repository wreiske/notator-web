/**
 * useMidi — React hook wrapping MidiManager
 *
 * Provides reactive MIDI device state for components.
 * Uses the MidiManager singleton and subscribes to device changes.
 */

"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  getMidiManager,
  type MidiDeviceInfo,
  type MidiInputMessage,
} from "./midi-manager";
import type { SendMidiCommandName } from "@/lib/son-parser/types";

export interface UseMidiResult {
  /** Whether the Web MIDI API is available in this browser */
  supported: boolean;
  /** Whether MIDI access has been granted and initialized */
  initialized: boolean;
  /** All connected MIDI input devices */
  inputs: MidiDeviceInfo[];
  /** All connected MIDI output devices */
  outputs: MidiDeviceInfo[];
  /** Currently selected input device ID (null = none) */
  selectedInputId: string | null;
  portInputIds: (string | null)[];
  /** Currently selected output device ID (null = built-in synth) */
  selectedOutputId: string | null;
  /** Per-port (0..5 = Ports A..F) output overrides */
  portOutputIds: (string | null)[];
  /** Select a MIDI input device */
  selectInput: (id: string | null, port?: number) => void;
  /** Select a MIDI output device */
  selectOutput: (id: string | null) => void;
  /** Select a per-port output override (port 0..5 = A..F, null = Default) */
  selectPortOutput: (portIndex: number, id: string | null) => void;
  /** Send raw MIDI bytes to a port (or default output) */
  sendRaw: (bytes: number[], portIndex?: number) => boolean;
  /** Whether MIDI Thru is enabled (input → output forwarding) */
  midiThruEnabled: boolean;
  /** Toggle MIDI Thru on/off */
  toggleMidiThru: () => void;
  /** Whether SysEx is enabled */
  sysexEnabled: boolean;
  /** Toggle SysEx support (re-requests MIDI access) */
  toggleSysex: () => Promise<void>;
  /** Most recent MIDI input message (for activity indicators) */
  lastInputMessage: MidiInputMessage | null;
  /** Send All Notes Off on all channels */
  panic: () => void;
  /** Send one of Notator's `MIDI -> SEND TO MIDI` 16-channel commands */
  sendMidiCommand: (
    command: SendMidiCommandName,
    options?: { suppressActiveSensing?: boolean },
  ) => number;
  /** Send Active Sensing (0xFE) on Stop unless Active-Sense NoBreak is enabled */
  sendActiveSenseStop: (suppressActiveSensing: boolean) => number;
  /** Request MIDI access (call on user gesture) */
  requestAccess: () => Promise<boolean>;
}

export function useMidi(monitorInput = true): UseMidiResult {
  const manager = getMidiManager();

  const [supported] = useState(() => manager.supported);
  const [initialized, setInitialized] = useState(manager.initialized);
  const [inputs, setInputs] = useState<MidiDeviceInfo[]>(manager.inputs);
  const [outputs, setOutputs] = useState<MidiDeviceInfo[]>(manager.outputs);
  const [portInputIds, setPortInputIds] = useState(manager.portInputIds);
  const [selectedOutputId, setSelectedOutputId] = useState<string | null>(
    manager.selectedOutputId,
  );
  const [portOutputIds, setPortOutputIds] = useState<(string | null)[]>(
    manager.portOutputIds,
  );
  const [midiThruEnabled, setMidiThruEnabled] = useState(
    manager.midiThruEnabled,
  );
  const [sysexEnabled, setSysexEnabled] = useState(manager.sysexEnabled);
  const [lastInputMessage, setLastInputMessage] =
    useState<MidiInputMessage | null>(null);

  // Ref to prevent stale closure in event callbacks
  const managerRef = useRef(manager);
  useEffect(() => {
    managerRef.current = manager;
  });

  // Sync state from MidiManager when devices change
  useEffect(() => {
    const handleDeviceChange = () => {
      const m = managerRef.current;
      setInitialized(m.initialized);
      setInputs([...m.inputs]);
      setOutputs([...m.outputs]);
      setPortInputIds(m.portInputIds);
      setSelectedOutputId(m.selectedOutputId);
      setPortOutputIds(m.portOutputIds);
      setMidiThruEnabled(m.midiThruEnabled);
      setSysexEnabled(m.sysexEnabled);
    };

    const handleMidiMessage = (...args: unknown[]) => {
      const msg = args[0] as MidiInputMessage;
      if (msg.data[0] < 0xf8) setLastInputMessage(msg);
    };

    manager.on("deviceChange", handleDeviceChange);
    if (monitorInput) manager.on("midiMessage", handleMidiMessage);

    return () => {
      manager.off("deviceChange", handleDeviceChange);
      manager.off("midiMessage", handleMidiMessage);
    };
  }, [manager, monitorInput]);

  const selectInput = useCallback(
    (id: string | null, port = 0) => {
      manager.selectInput(id, port);
    },
    [manager],
  );

  const selectOutput = useCallback(
    (id: string | null) => {
      manager.selectOutput(id);
      setSelectedOutputId(id);
    },
    [manager],
  );

  const selectPortOutput = useCallback(
    (portIndex: number, id: string | null) => {
      manager.selectPortOutput(portIndex, id);
      setPortOutputIds(manager.portOutputIds);
    },
    [manager],
  );

  const sendRaw = useCallback(
    (bytes: number[], portIndex?: number) => manager.sendRaw(bytes, portIndex),
    [manager],
  );

  const toggleMidiThru = useCallback(() => {
    manager.toggleMidiThru();
    setMidiThruEnabled(manager.midiThruEnabled);
  }, [manager]);

  const toggleSysex = useCallback(async () => {
    await manager.toggleSysex();
    setSysexEnabled(manager.sysexEnabled);
  }, [manager]);

  const panic = useCallback(() => {
    manager.panic();
  }, [manager]);

  const sendMidiCommand = useCallback(
    (command: SendMidiCommandName, opts?: { suppressActiveSensing?: boolean }) =>
      manager.sendMidiCommand(command, opts),
    [manager],
  );

  const sendActiveSenseStop = useCallback(
    (suppressActiveSensing = false) =>
      manager.sendActiveSenseStop(suppressActiveSensing),
    [manager],
  );

  const requestAccess = useCallback(async () => {
    const ok = await manager.init();
    if (ok) {
      setInitialized(true);
      setInputs([...manager.inputs]);
      setOutputs([...manager.outputs]);
      setPortInputIds(manager.portInputIds);
      setSelectedOutputId(manager.selectedOutputId);
    }
    return ok;
  }, [manager]);

  return {
    supported,
    initialized,
    inputs,
    outputs,
    selectedInputId: portInputIds[0],
    portInputIds,
    selectedOutputId,
    portOutputIds,
    selectInput,
    selectOutput,
    selectPortOutput,
    sendRaw,
    midiThruEnabled,
    toggleMidiThru,
    sysexEnabled,
    toggleSysex,
    lastInputMessage,
    panic,
    sendMidiCommand,
    sendActiveSenseStop,
    requestAccess,
  };
}
