"use client";

/**
 * MIDI Settings Panel — device selection, MIDI Thru, SysEx, and panic.
 * Built on shared NativeDialog.
 */

import { useEffect, useState, useCallback } from "react";
import type { UseMidiResult } from "@/lib/midi/use-midi";
import {
  getMidiManager,
  NOTATOR_INPUT_LABELS,
  NOTATOR_PORT_LABELS,
  PORT_OUTPUT_SYNTH,
} from "@/lib/midi/midi-manager";
import { NativeDialog } from "@/components/ui/NativeDialog";

interface MidiSettingsPanelProps {
  midi: UseMidiResult;
  onClose: () => void;
}

export function MidiSettingsPanel({ midi, onClose }: MidiSettingsPanelProps) {
  const [inputActivity, setInputActivity] = useState(false);
  const [outputActivity, setOutputActivity] = useState(false);

  useEffect(() => {
    const mgr = getMidiManager();

    const handleInput = () => {
      setInputActivity(true);
      setTimeout(() => setInputActivity(false), 100);
    };
    const handleOutput = () => {
      setOutputActivity(true);
      setTimeout(() => setOutputActivity(false), 100);
    };

    mgr.on("inputActivity", handleInput);
    mgr.on("outputActivity", handleOutput);

    return () => {
      mgr.off("inputActivity", handleInput);
      mgr.off("outputActivity", handleOutput);
    };
  }, []);

  useEffect(() => {
    if (!midi.initialized && midi.supported) {
      midi.requestAccess();
    }
  }, [midi]);

  const handleOutputChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const value = e.target.value;
      midi.selectOutput(value === "" ? null : value);
    },
    [midi],
  );

  return (
    <NativeDialog
      open
      onClose={onClose}
      title="MIDI Settings"
      widthClass="w-[560px]"
      bodyClassName="p-0"
      id="midi-settings-dialog"
      closeButtonId="midi-settings-close"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="notator-btn rounded border-notator-border bg-notator-bg px-4 py-1 text-[10px] text-notator-text-dim hover:text-notator-text"
        >
          Close
        </button>
      }
    >
      <div className="space-y-0">
        {!midi.supported && (
          <div className="px-4 py-5 text-center text-xs text-notator-red">
            Web MIDI is not supported in this browser.
            <br />
            <span className="text-notator-text-dim">
              Try Chrome, Edge, or Opera for hardware MIDI device support.
            </span>
          </div>
        )}

        {midi.supported && !midi.initialized && (
          <div className="px-4 py-5 text-center">
            <button
              type="button"
              onClick={() => midi.requestAccess()}
              className="notator-btn rounded border-notator-accent bg-notator-accent/10 px-4 py-2 text-xs text-notator-accent hover:bg-notator-accent/20"
              id="midi-request-access"
            >
              Grant MIDI Access
            </button>
            <p className="mt-2 text-[10px] text-notator-text-dim">
              Click to allow Web MIDI access in your browser
            </p>
          </div>
        )}

        {midi.initialized && (
          <>
            <div className="border-b border-notator-border px-4 py-3">
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="midi-output-select"
                  className="text-[11px] font-bold uppercase tracking-wider text-notator-text-muted"
                >
                  Output Device
                </label>
                <div className="flex items-center gap-1.5">
                  <div
                    className={`h-1.5 w-1.5 rounded-full transition-colors ${
                      outputActivity
                        ? "bg-notator-green"
                        : midi.selectedOutputId
                          ? "bg-notator-green/40"
                          : "bg-notator-text-dim/30"
                    }`}
                  />
                  <span className="text-[10px] text-notator-text-dim">OUT</span>
                </div>
              </div>
              <select
                value={midi.selectedOutputId ?? ""}
                onChange={handleOutputChange}
                className="w-full rounded border border-notator-border bg-notator-bg px-2 py-1.5 text-xs text-notator-text"
                id="midi-output-select"
              >
                <option value="">GM Synth (Built-in)</option>
                {midi.outputs.map((device) => (
                  <option
                    key={device.id}
                    value={device.id}
                    disabled={device.state !== "connected"}
                  >
                    {device.name}
                    {device.state !== "connected" ? " (disconnected)" : ""}
                  </option>
                ))}
              </select>
            </div>

            <div className="border-b border-notator-border px-4 py-3">
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="midi-input-select"
                  className="text-[11px] font-bold uppercase tracking-wider text-notator-text-muted"
                >
                  MIDI inputs
                </label>
                <div className="flex items-center gap-1.5">
                  <div
                    className={`h-1.5 w-1.5 rounded-full transition-colors ${
                      inputActivity
                        ? "bg-notator-accent"
                        : midi.portInputIds.some(Boolean)
                          ? "bg-notator-accent/40"
                          : "bg-notator-text-dim/30"
                    }`}
                  />
                  <span className="text-[10px] text-notator-text-dim">IN</span>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {NOTATOR_INPUT_LABELS.map((name, index) => {
                  const id = midi.portInputIds[index];
                  return (
                    <label
                      key={name}
                      className="flex min-w-0 flex-col gap-1 text-[11px] text-notator-text-muted"
                    >
                      {name}
                      <select
                        value={id ?? ""}
                        onChange={(e) =>
                          midi.selectInput(e.target.value || null, index)
                        }
                        className="min-w-0 rounded border border-notator-border bg-notator-bg px-2 py-1.5 text-xs text-notator-text"
                        id={
                          index
                            ? `midi-input-select-${index}`
                            : "midi-input-select"
                        }
                      >
                        <option value="">None</option>
                        {id &&
                          !midi.inputs.some((device) => device.id === id) && (
                            <option value={id} disabled>
                              Disconnected
                            </option>
                          )}
                        {midi.inputs.map((device) => {
                          const assigned = midi.portInputIds.indexOf(device.id);
                          return (
                            <option
                              key={device.id}
                              value={device.id}
                              disabled={device.state !== "connected"}
                            >
                              {device.name}
                              {device.state !== "connected"
                                ? " (disconnected)"
                                : assigned >= 0 && assigned !== index
                                  ? ` (move from ${NOTATOR_INPUT_LABELS[assigned]})`
                                  : ""}
                            </option>
                          );
                        })}
                      </select>
                    </label>
                  );
                })}
              </div>
              <p className="mt-2 text-[11px] text-notator-text-muted">
                Use ST for external clock and byte-count replies. All three
                inputs follow the song’s input filters.
              </p>
            </div>

            <div className="border-b border-notator-border px-4 py-3">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-notator-text-muted">
                  6-Port Output Routing (Ports A–F)
                </span>
                <span className="text-[10px] text-notator-text-dim">
                  Export / Unitor
                </span>
              </div>
              <div className="grid grid-cols-1 gap-x-4 gap-y-2.5 sm:grid-cols-2">
                {NOTATOR_PORT_LABELS.map((label, portIdx) => (
                  <div key={label} className="flex min-w-0 flex-col gap-1">
                    <label
                      htmlFor={`midi-port-select-${portIdx}`}
                      className="text-[11px] text-notator-text-muted"
                    >
                      {label}
                    </label>
                    <select
                      id={`midi-port-select-${portIdx}`}
                      value={midi.portOutputIds[portIdx] ?? ""}
                      onChange={(e) =>
                        midi.selectPortOutput(
                          portIdx,
                          e.target.value === "" ? null : e.target.value,
                        )
                      }
                      className="w-full rounded border border-notator-border bg-notator-bg px-2 py-1.5 text-xs text-notator-text"
                    >
                      <option value="">Default Output</option>
                      <option value={PORT_OUTPUT_SYNTH}>
                        GM Synth (Built-in)
                      </option>
                      {midi.outputs.map((device) => (
                        <option
                          key={device.id}
                          value={device.id}
                          disabled={device.state !== "connected"}
                        >
                          {device.name}
                          {device.state !== "connected" ? " (offline)" : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex border-b border-notator-border">
              <button
                type="button"
                aria-pressed={midi.midiThruEnabled}
                onClick={midi.toggleMidiThru}
                className={`flex-1 border-r border-notator-border px-3 py-2.5 text-left text-xs transition-colors ${
                  midi.midiThruEnabled
                    ? "bg-notator-accent/15 text-notator-accent"
                    : "text-notator-text-dim hover:text-notator-text"
                }`}
                title="Forward MIDI input directly to output in real-time"
                id="midi-thru-toggle"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold">MIDI THRU</span>
                  <span className="text-[10px]">
                    {midi.midiThruEnabled ? "ON" : "OFF"}
                  </span>
                </div>
                <div className="mt-0.5 text-[10px] text-notator-text-dim">
                  Forward input → output
                </div>
              </button>

              <button
                type="button"
                aria-pressed={midi.sysexEnabled}
                onClick={() => midi.toggleSysex()}
                className={`flex-1 px-3 py-2.5 text-left text-xs transition-colors ${
                  midi.sysexEnabled
                    ? "bg-notator-accent/15 text-notator-accent"
                    : "text-notator-text-dim hover:text-notator-text"
                }`}
                title="Enable System Exclusive messages (requires browser permission)"
                id="midi-sysex-toggle"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold">SYSEX</span>
                  <span className="text-[10px]">
                    {midi.sysexEnabled ? "ON" : "OFF"}
                  </span>
                </div>
                <div className="mt-0.5 text-[10px] text-notator-text-dim">
                  System Exclusive msgs
                </div>
              </button>
            </div>

            <div className="px-4 py-3">
              <button
                type="button"
                onClick={midi.panic}
                className="notator-btn w-full rounded border-notator-red bg-notator-red/10 px-3 py-2 text-[10px] font-bold text-notator-red transition-colors hover:bg-notator-red/20"
                title="Send All Notes Off + All Sound Off on all 16 channels"
                id="midi-panic"
              >
                ■ ALL NOTES OFF
              </button>
            </div>

            {(midi.inputs.length > 0 || midi.outputs.length > 0) && (
              <div className="border-t border-notator-border px-4 py-2 text-[9px] text-notator-text-dim">
                {midi.inputs.length} input
                {midi.inputs.length !== 1 ? "s" : ""}, {midi.outputs.length}{" "}
                output
                {midi.outputs.length !== 1 ? "s" : ""} detected
              </div>
            )}
          </>
        )}
      </div>
    </NativeDialog>
  );
}
