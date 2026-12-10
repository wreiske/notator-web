"use client";

import { useEffect, useState } from "react";
import type {
  MidiMixerEvent,
  TrackMidiMixerEvent,
} from "@/lib/son-parser/types";
import {
  midiMixerToPitchBend,
  type SonDocument,
} from "@/lib/son-parser/wasm-adapter";
import { NativeDialog } from "@/components/ui/NativeDialog";

interface MidiMixerDialogProps {
  open: boolean;
  doc: SonDocument;
  patternIndex: number;
  selectedTrack: number;
  currentTick: number;
  onSendMidi: (bytes: number[]) => void;
  onDocumentMutated: () => void;
  onClose: () => void;
}

function hexBytes(bytes: number[]): string {
  return bytes
    .map((b) => (b & 0xff).toString(16).toUpperCase().padStart(2, "0"))
    .join(" ");
}

export function MidiMixerDialog({
  open,
  doc,
  patternIndex,
  selectedTrack,
  currentTick,
  onSendMidi,
  onDocumentMutated,
  onClose,
}: MidiMixerDialogProps) {
  const [bank, setBank] = useState(0); // 0..3 => Mixer Channels 1..16, 17..32, 33..48, 49..64
  const [levels, setLevels] = useState<number[]>(() => new Array(64).fill(180));
  const [mutes, setMutes] = useState<boolean[]>(() => new Array(64).fill(false));
  const [writeAutomation, setWriteAutomation] = useState(true);
  const [events, setEvents] = useState<TrackMidiMixerEvent[]>([]);
  const [lastPbHex, setLastPbHex] = useState("—");
  const [status, setStatus] = useState<string | null>(null);

  const reload = () => {
    try {
      const list = doc.midiMixerEvents(patternIndex, selectedTrack);
      setEvents(list);
      // Hydrate latest levels/mutes from stored track automation
      const nextLvls = new Array(64).fill(180);
      const nextMutes = new Array(64).fill(false);
      for (const item of list) {
        if (item.event.kind === "trackLoop") continue;
        const idx = item.event.index - 1;
        if (idx < 0 || idx >= 64) continue;
        if (item.event.kind === "level") {
          nextLvls[idx] = item.event.level;
        } else if (item.event.kind === "flag" && item.event.flagType === 6) {
          nextMutes[idx] = item.event.on;
        }
      }
      setLevels(nextLvls);
      setMutes(nextMutes);
    } catch {
      setEvents([]);
    }
  };

  useEffect(() => {
    if (!open) return;
    setStatus(null);
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, patternIndex, selectedTrack]);

  const emitMixerEvent = async (
    ev: MidiMixerEvent,
    muted: boolean,
    restoredLevel?: number,
    recordToTrack: boolean = writeAutomation,
  ) => {
    const pb = await midiMixerToPitchBend(ev, muted, restoredLevel);
    if (pb && pb.length === 3) {
      setLastPbHex(hexBytes(pb));
      onSendMidi(pb);
    }
    if (recordToTrack) {
      try {
        doc.addMidiMixerEvent(
          patternIndex,
          selectedTrack,
          Math.max(0, Math.round(currentTick)),
          ev,
        );
        setEvents(doc.midiMixerEvents(patternIndex, selectedTrack));
        onDocumentMutated();
      } catch (err) {
        setStatus(
          `Automation write failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  };

  const baseIdx = bank * 16;

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="MIDI Mixer Automation Console (64 Ch)"
      subtitle={`P_LEVEL / P_FLAG · N:0x115f0 Hardware PB · P${patternIndex} T${selectedTrack + 1}`}
      widthClass="w-[740px]"
      id="midi-mixer-dialog"
      footer={
        <>
          {status && (
            <span className="mr-auto truncate text-[10px] text-notator-cyan">
              {status}
            </span>
          )}
          <span
            id="mixer-pb-monitor"
            className="font-mono text-[10px] text-notator-green"
          >
            HW PB TX: {lastPbHex}
          </span>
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
        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-notator-border bg-notator-surface p-2">
          <div className="flex items-center gap-1">
            {[0, 1, 2, 3].map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => setBank(b)}
                className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                  bank === b
                    ? "border-notator-accent bg-notator-accent text-white"
                    : "border-notator-border bg-notator-bg text-notator-text-dim"
                }`}
              >
                Ch {b * 16 + 1}–{b * 16 + 16}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-[10px]">
            <input
              type="checkbox"
              checked={writeAutomation}
              onChange={(e) => setWriteAutomation(e.target.checked)}
            />
            <span>Write P_LEVEL / P_FLAG at tick {currentTick}</span>
          </label>
        </div>

        {/* 16 Channel Strips */}
        <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
          {Array.from({ length: 16 }, (_, i) => {
            const idx = baseIdx + i;
            const mixerNum = idx + 1;
            const level = levels[idx];
            const muted = mutes[idx];
            return (
              <div
                key={mixerNum}
                className="flex flex-col items-center gap-1 rounded border border-notator-border/60 bg-notator-surface/50 p-1.5"
              >
                <span className="text-[9px] font-bold text-notator-cyan">
                  M{mixerNum}
                </span>
                <input
                  id={`mixer-fader-${i}`}
                  type="range"
                  min={0}
                  max={255}
                  value={level}
                  aria-label={`MIDI Mixer channel ${mixerNum} level`}
                  aria-valuetext={`${level} of 255`}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    const next = [...levels];
                    next[idx] = val;
                    setLevels(next);
                    void emitMixerEvent(
                      { kind: "level", index: mixerNum, level: val },
                      muted,
                      undefined,
                      false,
                    );
                  }}
                  onMouseUp={(e) => {
                    if (!writeAutomation) return;
                    const val = Number(e.currentTarget.value);
                    void emitMixerEvent(
                      {
                        kind: "level",
                        index: mixerNum,
                        level: val,
                      },
                      muted,
                      undefined,
                      true,
                    );
                    setStatus(
                      `Recorded P_LEVEL M${mixerNum} = ${val} at tick ${currentTick}.`,
                    );
                  }}
                  onKeyUp={(e) => {
                    if (!writeAutomation) return;
                    const val = Number(e.currentTarget.value);
                    void emitMixerEvent(
                      {
                        kind: "level",
                        index: mixerNum,
                        level: val,
                      },
                      muted,
                      undefined,
                      true,
                    );
                    setStatus(
                      `Recorded P_LEVEL M${mixerNum} = ${val} at tick ${currentTick}.`,
                    );
                  }}
                  onTouchEnd={(e) => {
                    if (!writeAutomation) return;
                    const val = Number(e.currentTarget.value);
                    void emitMixerEvent(
                      {
                        kind: "level",
                        index: mixerNum,
                        level: val,
                      },
                      muted,
                      undefined,
                      true,
                    );
                  }}
                  className="w-full accent-notator-accent cursor-pointer focus-visible:outline-2 focus-visible:outline-notator-accent"
                />
                <span className="text-[9px] tabular-nums text-notator-text">
                  {level}
                </span>
                <button
                  type="button"
                  id={`mixer-mute-${i}`}
                  aria-pressed={muted}
                  onClick={() => {
                    const nextMuted = !muted;
                    const next = [...mutes];
                    next[idx] = nextMuted;
                    setMutes(next);
                    void emitMixerEvent(
                      {
                        kind: "flag",
                        index: mixerNum,
                        flagType: 6,
                        on: nextMuted,
                      },
                      nextMuted,
                      nextMuted ? undefined : levels[idx],
                      writeAutomation,
                    );
                    setStatus(
                      `M${mixerNum} ${nextMuted ? "MUTED" : "UNMUTED"} (${writeAutomation ? `recorded at tick ${currentTick}` : "live TX"}).`,
                    );
                  }}
                  className={`w-full rounded border py-0.5 text-[8px] font-bold ${
                    muted
                      ? "border-notator-red bg-notator-red/25 text-notator-red"
                      : "border-notator-border bg-notator-bg text-notator-text-dim hover:text-notator-text"
                  }`}
                >
                  {muted ? "MUTE" : "ON"}
                </button>
              </div>
            );
          })}
        </div>

        {/* Recorded Automation List */}
        <div className="rounded border border-notator-border bg-notator-bg">
          <div className="border-b border-notator-border bg-notator-surface px-2.5 py-1 text-[9px] font-bold uppercase text-notator-text-dim">
            Track MIDI Mixer Automation Events ({events.length})
          </div>
          <div className="max-h-36 overflow-y-auto divide-y divide-notator-border/30">
            {events.length === 0 ? (
              <div className="p-2.5 text-center text-[10px] text-notator-text-dim">
                No P_LEVEL / P_FLAG mixer events in P{patternIndex} T
                {selectedTrack + 1} yet. Move a fader or click MUTE to record automation.
              </div>
            ) : (
              events.slice(0, 100).map((item) => (
                <div
                  key={`${item.eventIndex}-${item.tick}`}
                  className="flex items-center justify-between px-2.5 py-1 text-[10px] tabular-nums"
                >
                  <span className="font-mono text-[9px] text-notator-text-dim">
                    tick {item.tick}
                  </span>
                  <span className="font-bold text-notator-cyan">
                    {item.event.kind === "trackLoop"
                      ? "LOOP"
                      : `M${item.event.index}`}
                  </span>
                  <span>
                    {item.event.kind === "level"
                      ? `P_LEVEL = ${item.event.level}`
                      : item.event.kind === "flag"
                        ? `P_FLAG type ${item.event.flagType} = ${item.event.on ? "ON" : "OFF"}`
                        : "TRACK LOOP"}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </NativeDialog>
  );
}
