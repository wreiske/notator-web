"use client";

import { useEffect, useState } from "react";
import type {
  InputHandling,
  MidiMeaning,
  SongFlags,
} from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import { LiveTransformSlots } from "./LiveTransformSlots";
import { KeyRemoteSettings } from "./KeyRemoteSettings";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

export type MidiOptionsTab = "thru" | "flags" | "transpose" | "meaning";

interface MidiOptionsDialogProps {
  open: boolean;
  doc: SonDocument;
  initialTab?: MidiOptionsTab;
  onDocumentMutated: () => void;
  onClose: () => void;
}

const PORT_NAMES = ["Port A", "Port B", "Port C", "Port D", "Port E", "Port F"];
const DYNAMICS_LABELS = ["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff", "sfz"];

export function MidiOptionsDialog({
  open,
  doc,
  initialTab = "thru",
  onDocumentMutated,
  onClose,
}: MidiOptionsDialogProps) {
  const [tab, setTab] = useState<MidiOptionsTab>(initialTab);
  const [status, setStatus] = useState<string | null>(null);

  const [setNames, setSetNames] = useState<string[]>([]);
  const [inputHandling, setInputHandling] = useState<InputHandling | null>(null);
  const [flags, setFlags] = useState<SongFlags | null>(null);
  const [transposeMasks, setTransposeMasks] = useState<number[]>([0, 0, 0, 0, 0, 0]);
  const [meaning, setMeaning] = useState<MidiMeaning | null>(null);

  const loadAll = () => {
    try {
      setInputHandling(doc.inputHandling());
      setSetNames(doc.liveTransformNames());
    } catch {
      setInputHandling(null);
    }
    try {
      setFlags(doc.songFlags());
    } catch {
      setFlags(null);
    }
    try {
      setTransposeMasks([0, 1, 2, 3, 4, 5].map((p) => doc.arrangeTransposeDisabledMask(p)));
    } catch {
      setTransposeMasks([0, 0, 0, 0, 0, 0]);
    }
    try {
      setMeaning(doc.midiMeaning());
    } catch {
      setMeaning(null);
    }
  };

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setStatus(null);
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab]);

  const thruByte = inputHandling?.thruModeByte ?? 0xff;
  const thruKind: "off" | "autoOff" | "allOn" =
    thruByte === 0 ? "off" : thruByte > 16 ? "allOn" : "autoOff";

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="MIDI Options"
      subtitle="Set up MIDI Thru, input filters and playback for this song."
      widthClass="w-[680px]"
      id="midi-options-dialog"
      footer={
        <>
          {status && (
            <span className="mr-auto truncate text-[10px] text-notator-cyan">
              {status}
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px] text-notator-text-dim"
          >
            Close
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <SegmentedControl
          ariaLabel="MIDI Options sections"
          value={tab}
          onChange={setTab}
          options={[
            { value: "thru", label: "Thru", id: "tab-midi-thru" },
            { value: "flags", label: "Flags", id: "tab-midi-flags" },
            { value: "transpose", label: "Transpose", id: "tab-midi-transpose" },
            { value: "meaning", label: "Meaning", id: "tab-midi-meaning" },
          ]}
        />

        {/* ── Tab 1: Input Handling & 3-State Thru ── */}
        {tab === "thru" && !inputHandling && (
          <p className="text-xs text-notator-text-dim">
            This song has no MIDI setup data. Load a setup to edit input filters and MIDI Thru.
          </p>
        )}
        {tab === "thru" && inputHandling && (
          <div className="space-y-3 rounded border border-notator-border/70 bg-notator-surface/40 p-3">
            <div className="space-y-1.5">
              <div className="text-[10px] font-bold uppercase text-notator-text-dim">
                MIDI Thru
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    ["off", "Off", 0x00],
                    ["autoOff", "Auto-Off", 1],
                    ["allOn", "All On", 0xff],
                  ] as const
                ).map(([mode, label, byteVal]) => (
                  <button
                    key={mode}
                    type="button"
                    id={`btn-thru-${mode}`}
                    aria-pressed={thruKind === mode}
                    onClick={() =>
                      setInputHandling({
                        ...inputHandling,
                        // Both fields represent the same .SON byte (0x329).
                        sysexThru: mode !== "off",
                        thruModeByte:
                          mode === "autoOff" && thruByte >= 1 && thruByte <= 16
                            ? thruByte
                            : byteVal,
                      })
                    }
                    className={`rounded border px-3 py-1.5 text-xs font-bold ${
                      thruKind === mode
                        ? "border-notator-accent bg-notator-accent text-white"
                        : "border-notator-border bg-notator-bg text-notator-text-dim"
                    }`}
                  >
                    {label}
                  </button>
                ))}
                {thruKind === "autoOff" && (
                  <label className="flex items-center gap-1.5 text-[10px]">
                    <span>Skip channel</span>
                    <select
                      value={thruByte}
                      onChange={(e) =>
                        setInputHandling({
                          ...inputHandling,
                          thruModeByte: Number(e.target.value),
                        })
                      }
                      className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-xs tabular-nums"
                    >
                      {Array.from({ length: 16 }, (_, i) => (
                        <option key={i} value={i + 1}>{i + 1}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              <p aria-live="polite" className="pt-1 text-xs text-notator-text-dim">
                {thruKind === "off"
                  ? "Recording stays enabled. MIDI Thru forwards no messages."
                  : thruKind === "autoOff"
                    ? `Forward SysEx and all channels except output channel ${thruByte}.`
                    : "Forward all channels and SysEx."}
              </p>
            </div>

            <div className="space-y-1.5 border-t border-notator-border/40 pt-2">
              <div className="text-[10px] font-bold uppercase text-notator-text-dim">
                Block incoming messages for recording and Thru
              </div>
              {inputHandling.ports.map((port, idx) => (
                <div
                  key={idx}
                  role="group"
                  aria-label={`Input port ${idx + 1}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-notator-border/40 bg-notator-bg/60 px-2.5 py-1.5 text-xs"
                >
                  <span className="font-bold text-notator-cyan w-20">
                    Input Port {idx + 1}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {/* Bit 0 (note-off) is mirrored from bit 1 by the Rust writer. */}
                    {(
                      [
                        [1, "Notes"],
                        [2, "Poly AT"],
                        [3, "CC"],
                        [4, "Program"],
                        [5, "Ch AT"],
                        [6, "Bend"],
                        [7, "SysEx"],
                      ] as const
                    ).map(([bit, label]) => {
                      const checked = ((port.filterMask >> bit) & 1) === 1;
                      return (
                        <label key={bit} className="flex items-center gap-1 py-1 text-[11px]">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = structuredClone(inputHandling);
                              if (e.target.checked)
                                next.ports[idx].filterMask |= 1 << bit;
                              else next.ports[idx].filterMask &= ~(1 << bit);
                              setInputHandling(next);
                            }}
                          />
                          {label}
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <LiveTransformSlots value={inputHandling} names={setNames} onChange={setInputHandling} />

            <button
              type="button"
              id="btn-save-input-handling"
              onClick={() => {
                if (!doc.setInputHandling(inputHandling)) {
                  setStatus("Unable to save MIDI input settings.");
                  return;
                }
                onDocumentMutated();
                setStatus("Applied MIDI input and Thru settings.");
              }}
              className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1 text-[10px] font-bold text-white"
            >
              Apply Input &amp; Thru
            </button>
          </div>
        )}

        {/* ── Tab 2: Song & Chase Flags ── */}
        {tab === "flags" && flags && (
          <div className="space-y-3 rounded border border-notator-border/70 bg-notator-surface/40 p-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(
                [
                  ["flag32bBit5", "TRUE Program (Chase Program Change on Locate)"],
                  ["flag32bBit6", "TRUE Volume (Chase CC7 Volume on Locate)"],
                  ["tracks32PerPattern", "32 Tracks per Pattern (4-Bank Ownership)"],
                  ["hiRes1536", "1/1536 Hi-Res Timing"],
                  ["delayInMsDisplay", "Display Track Delay in Milliseconds"],
                  ["midiResetOnStop", "Send MIDI Reset / All Notes Off on Stop"],
                  ["suppressActiveSensing", "Suppress Active Sensing (0xFE)"],
                  ["lengthTimeDisplay", "Show Pattern Length as Time"],
                  ["swapMouseButtons", "Swap Mouse Buttons (GEM compat)"],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center gap-2 rounded border border-notator-border/40 bg-notator-bg/60 px-2.5 py-1.5 text-[10px]"
                >
                  <input
                    id={`flag-${key}`}
                    type="checkbox"
                    checked={flags[key]}
                    onChange={(e) =>
                      setFlags({ ...flags, [key]: e.target.checked })
                    }
                  />
                  <span>{label}</span>
                </label>
              ))}
              <label className="flex items-center gap-2 rounded border border-notator-border/40 bg-notator-bg/60 px-2.5 py-1.5 text-[10px]">
                <input
                  id="flag-midiClockTx"
                  type="checkbox"
                  checked={!flags.midiClockTxOff}
                  onChange={(e) =>
                    setFlags({ ...flags, midiClockTxOff: !e.target.checked })
                  }
                />
                <span>Transmit 24 PPQN MIDI Clock &amp; SPP (0xF8/0xF2)</span>
              </label>
            </div>

            <KeyRemoteSettings flags={flags} onChange={setFlags} />
            <button
              type="button"
              id="btn-save-song-flags"
              onClick={() => {
                const current = doc.songFlags();
                if (
                  current.hiRes1536 !== flags.hiRes1536 &&
                  !doc.setHiRes1536(flags.hiRes1536)
                ) {
                  setStatus("This song is too long for high-resolution timing.");
                  return;
                }
                // Preserve the Thru mode saved on the other tab.
                doc.setSongFlags({ ...flags, sysexThru: current.sysexThru });
                onDocumentMutated();
                setStatus("Saved Song & Locate Chase Flags.");
              }}
              className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1 text-[10px] font-bold text-white"
            >
              Apply Song Flags
            </button>
          </div>
        )}

        {/* ── Tab 3: Arrange Transpose Disabled Matrix (Ports A–F × Ch 1–16) ── */}
        {tab === "transpose" && (
          <div className="space-y-2.5 rounded border border-notator-border/70 bg-notator-surface/40 p-3">
            <div className="text-[10px] text-notator-text-dim">
              Highlighted channels are <strong className="text-notator-amber">immune</strong> to
              Arrange-row transposition (ideal for drum kits).
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-center text-[9px] tabular-nums">
                <thead>
                  <tr className="text-notator-text-dim">
                    <th className="px-1.5 py-1 text-left">Port</th>
                    {Array.from({ length: 16 }, (_, c) => (
                      <th key={c} className="px-1 py-1">
                        {c + 1}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {PORT_NAMES.map((pName, pIdx) => (
                    <tr key={pName} className="border-t border-notator-border/30">
                      <td className="px-1.5 py-1 text-left font-bold text-notator-cyan whitespace-nowrap">
                        {pName}
                      </td>
                      {Array.from({ length: 16 }, (_, ch) => {
                        const disabled = ((transposeMasks[pIdx] >> ch) & 1) === 1;
                        return (
                          <td key={ch} className="p-0.5">
                            <button
                              type="button"
                              aria-pressed={disabled}
                              onClick={() => {
                                const next = [...transposeMasks];
                                next[pIdx] ^= 1 << ch;
                                setTransposeMasks(next);
                              }}
                              className={`h-5 w-5 rounded border text-[8px] font-bold ${
                                disabled
                                  ? "border-notator-amber bg-notator-amber/25 text-notator-amber"
                                  : "border-notator-border/50 bg-notator-bg text-notator-text-dim"
                              }`}
                            >
                              {disabled ? "✕" : "·"}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button
              type="button"
              onClick={() => {
                transposeMasks.forEach((m, pIdx) =>
                  doc.setArrangeTransposeDisabledMask(pIdx, m),
                );
                onDocumentMutated();
                setStatus("Saved Arrange Transpose exclusion masks (Ports A–F).");
              }}
              className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1 text-[10px] font-bold text-white"
            >
              Save Transpose Masks
            </button>
          </div>
        )}

        {/* ── Tab 4: MIDI Meaning (Dynamics Velocity & Articulation Gate) ── */}
        {tab === "meaning" && meaning && (
          <div className="space-y-3 rounded border border-notator-border/70 bg-notator-surface/40 p-3">
            <div className="text-[10px] font-bold uppercase text-notator-text-dim">
              Dynamic Symbol Velocity Offsets
            </div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-9">
              {meaning.velocityOffsets.slice(0, 9).map((val, i) => (
                <label
                  key={i}
                  className="flex flex-col items-center gap-0.5 rounded border border-notator-border/50 bg-notator-bg p-1.5 text-[9px]"
                >
                  <span className="font-bold italic text-notator-cyan">
                    {DYNAMICS_LABELS[i] ?? `D${i + 1}`}
                  </span>
                  <input
                    type="number"
                    min={-127}
                    max={127}
                    value={val}
                    onChange={(e) => {
                      const next = structuredClone(meaning);
                      next.velocityOffsets[i] = Number(e.target.value);
                      setMeaning(next);
                    }}
                    className="w-full rounded border border-notator-border bg-notator-surface px-1 py-0.5 text-center text-[10px] tabular-nums"
                  />
                </label>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              {meaning.gateValues.slice(0, 2).map((val, i) => (
                <label
                  key={i}
                  className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-bg px-2.5 py-1.5 text-[10px]"
                >
                  <span>{i === 0 ? "Staccato Gate %" : "Legato / Tenuto Gate %"}</span>
                  <input
                    type="number"
                    min={0}
                    max={255}
                    value={val}
                    onChange={(e) => {
                      const next = structuredClone(meaning);
                      next.gateValues[i] = Number(e.target.value);
                      setMeaning(next);
                    }}
                    className="w-16 rounded border border-notator-border bg-notator-surface px-1.5 py-0.5 text-right text-[10px] tabular-nums"
                  />
                </label>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                doc.setMidiMeaning(meaning);
                onDocumentMutated();
                setStatus("Saved MIDI Meaning velocity & gate table to Slot 7.");
              }}
              className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1 text-[10px] font-bold text-white"
            >
              Save MIDI Meaning
            </button>
          </div>
        )}
      </div>
    </NativeDialog>
  );
}
