"use client";

import { useEffect, useState } from "react";
import type {
  BulkDumpStep,
  SongData,
  SysExHandshake,
  SysExStream,
} from "@/lib/son-parser/types";
import {
  rolandChecksum,
  sysexManufacturerName,
  xorChecksum,
  type SonDocument,
} from "@/lib/son-parser/wasm-adapter";
import { NativeDialog } from "@/components/ui/NativeDialog";

interface SysexEditorDialogProps {
  open: boolean;
  doc: SonDocument;
  song: SongData;
  patternIndex: number;
  selectedTrack: number;
  sysexEnabled: boolean;
  onEnableSysex: () => Promise<void>;
  onSendMidi: (bytes: number[]) => boolean;
  onDocumentMutated: () => void;
  onClose: () => void;
}

function toHex(bytes: number[]): string {
  return bytes
    .map((b) => (b & 0xff).toString(16).toUpperCase().padStart(2, "0"))
    .join(" ");
}

function parseHex(str: string): number[] {
  return str
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((t) => parseInt(t, 16))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 255);
}

export function SysexEditorDialog({
  open,
  doc,
  patternIndex,
  selectedTrack,
  sysexEnabled,
  onEnableSysex,
  onSendMidi,
  onDocumentMutated,
  onClose,
}: SysexEditorDialogProps) {
  const [steps, setSteps] = useState<BulkDumpStep[]>([]);
  const [streams, setStreams] = useState<SysExStream[]>([]);
  const [status, setStatus] = useState<string | null>(null);

  // Packet composer
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [pktTick, setPktTick] = useState(0);
  const [pktHex, setPktHex] = useState("F0 41 10 16 12 01 00 00 00 7F F7");
  const [mfgLabel, setMfgLabel] = useState<string | null>("Roland");
  const [checksumInfo, setChecksumInfo] = useState<string | null>(null);

  // Handshake composer
  const [hsTick, setHsTick] = useState(0);
  const [hsKind, setHsKind] = useState<SysExHandshake["kind"]>("waitEox");
  const [hsValue, setHsValue] = useState(10);

  const reload = () => {
    try {
      setSteps(doc.extractBulkDump(patternIndex, selectedTrack));
      setStreams(doc.reassembleSysexStreams(patternIndex, selectedTrack));
    } catch {
      setSteps([]);
      setStreams([]);
    }
  };

  useEffect(() => {
    if (!open) return;
    setEditingIndex(null);
    setStatus(null);
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, patternIndex, selectedTrack]);

  // Live manufacturer lookup
  useEffect(() => {
    const bytes = parseHex(pktHex);
    const id = bytes[0] === 0xf0 ? bytes[1] : bytes[0];
    if (id === undefined) {
      setMfgLabel(null);
      return;
    }
    let cancelled = false;
    sysexManufacturerName(id)
      .then((name) => {
        if (!cancelled) setMfgLabel(name);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pktHex]);

  const handleSavePacket = () => {
    const bytes = parseHex(pktHex);
    if (bytes.length < 2) {
      setStatus("Enter at least 2 hex bytes (e.g., F0 41 ... F7).");
      return;
    }
    try {
      if (editingIndex !== null) {
        doc.updateSysexPacket(patternIndex, selectedTrack, editingIndex, bytes);
        setStatus(`Updated SysEx packet #${editingIndex} (${bytes.length} bytes).`);
        setEditingIndex(null);
      } else {
        doc.addSysexPacket(patternIndex, selectedTrack, pktTick, bytes);
        setStatus(`Inserted SysEx packet at tick ${pktTick} (${bytes.length} bytes).`);
      }
      reload();
      onDocumentMutated();
    } catch (err) {
      setStatus(`SysEx error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleComputeChecksum = async (mode: "roland" | "xor") => {
    const bytes = parseHex(pktHex);
    // Strip leading F0 / mfg header if typical Roland payload, or compute over bytes[1..len-1]
    const payload =
      bytes[0] === 0xf0 && bytes[bytes.length - 1] === 0xf7 && bytes.length > 6
        ? bytes.slice(5, bytes.length - 2)
        : bytes.filter((b) => b !== 0xf0 && b !== 0xf7);
    const cs =
      mode === "roland"
        ? await rolandChecksum(payload)
        : await xorChecksum(payload);
    setChecksumInfo(
      `${mode === "roland" ? "Roland/Yamaha 2's-comp" : "XOR"} checksum over ${payload.length} payload bytes = 0x${cs.toString(16).toUpperCase().padStart(2, "0")} (${cs})`,
    );
  };

  const handleAddHandshake = () => {
    let hs: SysExHandshake;
    switch (hsKind) {
      case "ignoreBytes":
        hs = { kind: "ignoreBytes", count: hsValue };
        break;
      case "waitEox":
        hs = { kind: "waitEox", timeoutUnits: hsValue };
        break;
      case "waitBytesContinue":
        hs = { kind: "waitBytesContinue", count: hsValue };
        break;
      case "waitBytesRestart":
        hs = { kind: "waitBytesRestart", count: hsValue };
        break;
    }
    try {
      doc.addSysexHandshake(patternIndex, selectedTrack, hsTick, hs);
      reload();
      onDocumentMutated();
      setStatus(`Added P_USER handshake (${hsKind}) at tick ${hsTick}.`);
    } catch (err) {
      setStatus(`Handshake error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="SysEx & Bulk Dump Editor"
      subtitle={`P${patternIndex} T${selectedTrack + 1} · P_USER 120/125/126/127 · 49 Mfg IDs`}
      widthClass="w-[700px]"
      id="sysex-editor-dialog"
      footer={
        <>
          {status && (
            <span className="mr-auto truncate text-[10px] text-notator-cyan">
              {status}
            </span>
          )}
          {!sysexEnabled && (
            <button
              type="button"
              onClick={() => onEnableSysex()}
              className="notator-btn rounded border-notator-amber/70 bg-notator-amber/15 px-2.5 py-1 text-[10px] text-notator-amber"
            >
              Enable Web MIDI SysEx
            </button>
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
        {/* Bulk dump sequence list */}
        <div className="rounded border border-notator-border bg-notator-bg">
          <div className="flex items-center justify-between border-b border-notator-border bg-notator-surface px-2.5 py-1.5 text-[10px]">
            <span className="font-bold uppercase text-notator-text-dim">
              Bulk Dump Sequence ({steps.length} steps · {streams.length} stream
              {streams.length === 1 ? "" : "s"})
            </span>
            {streams.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  let sent = 0;
                  for (const s of streams) {
                    if (onSendMidi(s.bytes)) sent++;
                  }
                  setStatus(
                    sent > 0
                      ? `Transmitted ${sent} reassembled SysEx stream(s).`
                      : "Connect a hardware MIDI output with SysEx enabled to transmit.",
                  );
                }}
                className="notator-btn rounded border-notator-green/70 bg-notator-green/15 px-2 py-0.5 text-[9px] text-notator-green"
              >
                Transmit All Streams
              </button>
            )}
          </div>
          <div className="max-h-44 overflow-y-auto divide-y divide-notator-border/30">
            {steps.length === 0 ? (
              <div className="p-3 text-center text-[10px] text-notator-text-dim">
                No SysEx packets or handshakes in this track yet.
              </div>
            ) : (
              steps.map((step, i) => (
                <div
                  key={`${step.eventIndex}-${i}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 text-[10px]"
                >
                  {step.step === "packet" ? (
                    <>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[9px] text-notator-text-dim">
                            tick {step.message.tick}
                          </span>
                          <span className="rounded bg-notator-accent/20 px-1.5 py-0.2 text-[9px] font-bold text-notator-accent">
                            {step.message.manufacturer ?? "Unknown Mfg"}
                          </span>
                          <span className="text-[9px] text-notator-text-dim">
                            {step.message.data.length} B{" "}
                            {step.message.hasEox ? "(EOX)" : "(cont)"}
                          </span>
                        </div>
                        <div className="truncate font-mono text-[9px] text-notator-cyan">
                          {toHex(step.message.data.slice(0, 24))}
                          {step.message.data.length > 24 ? " …" : ""}
                        </div>
                      </div>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingIndex(step.eventIndex);
                            setPktTick(step.message.tick);
                            setPktHex(toHex(step.message.data));
                          }}
                          className="notator-btn rounded border-notator-border bg-notator-surface px-2 py-0.5 text-[9px]"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const ok = onSendMidi(step.message.data);
                            setStatus(
                              ok
                                ? `Sent ${step.message.data.length}-byte SysEx packet.`
                                : "No connected Web MIDI output (or SysEx disabled).",
                            );
                          }}
                          className="notator-btn rounded border-notator-green/60 bg-notator-green/10 px-2 py-0.5 text-[9px] text-notator-green"
                        >
                          Send
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="flex items-center gap-2 text-[10px] text-notator-amber">
                      <span className="font-mono text-[9px] text-notator-text-dim">
                        tick {step.tick}
                      </span>
                      <span className="font-bold uppercase">
                        Handshake: {step.handshake.kind}
                      </span>
                      <span className="text-[9px]">
                        (
                        {"count" in step.handshake
                          ? `count=${step.handshake.count}`
                          : `timeout=${step.handshake.timeoutUnits}`}
                        )
                      </span>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Add / Edit SysEx Packet */}
        <div className="rounded border border-notator-border/70 bg-notator-surface/40 p-2.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase text-notator-text">
              {editingIndex !== null
                ? `Editing Packet #${editingIndex}`
                : "Insert SysEx Packet"}
            </span>
            <span
              id="sysex-mfg-badge"
              className="rounded border border-notator-cyan/40 bg-notator-cyan/10 px-2 py-0.5 text-[9px] font-bold text-notator-cyan"
            >
              Mfg: {mfgLabel ?? "Unknown"}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim w-24">
              Tick
              <input
                type="number"
                min={0}
                value={pktTick}
                onChange={(e) => setPktTick(Number(e.target.value))}
                disabled={editingIndex !== null}
                className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums disabled:opacity-50"
              />
            </label>
            <label className="flex min-w-0 flex-1 flex-col gap-0.5 text-[9px] text-notator-text-dim">
              SysEx Bytes (Hex)
              <input
                id="sysex-hex-input"
                type="text"
                value={pktHex}
                onChange={(e) => setPktHex(e.target.value)}
                className="rounded border border-notator-border bg-notator-bg px-2 py-1 font-mono text-[10px] text-notator-text"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              id="btn-sysex-insert"
              onClick={handleSavePacket}
              className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1 text-[10px] font-bold text-white"
            >
              {editingIndex !== null ? "Update Packet" : "Insert Packet"}
            </button>
            {editingIndex !== null && (
              <button
                type="button"
                onClick={() => setEditingIndex(null)}
                className="notator-btn rounded border-notator-border bg-notator-bg px-2 py-1 text-[10px]"
              >
                Cancel Edit
              </button>
            )}
            <button
              type="button"
              id="btn-sysex-roland-cs"
              onClick={() => handleComputeChecksum("roland")}
              className="notator-btn rounded border-notator-border bg-notator-bg px-2 py-1 text-[10px]"
            >
              Roland/Yamaha Checksum
            </button>
            <button
              type="button"
              onClick={() => handleComputeChecksum("xor")}
              className="notator-btn rounded border-notator-border bg-notator-bg px-2 py-1 text-[10px]"
            >
              XOR Checksum
            </button>
          </div>
          {checksumInfo && (
            <div
              id="sysex-checksum-result"
              className="font-mono text-[10px] text-notator-green"
            >
              {checksumInfo}
            </div>
          )}
        </div>

        {/* Add Handshake */}
        <div className="rounded border border-notator-border/70 bg-notator-surface/40 p-2.5 space-y-2">
          <div className="text-[10px] font-bold uppercase text-notator-text-dim">
            Insert Bulk Dump Handshake (P_USER 120 / 125 / 126 / 127)
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim w-20">
              Tick
              <input
                type="number"
                min={0}
                value={hsTick}
                onChange={(e) => setHsTick(Number(e.target.value))}
                className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
              />
            </label>
            <label className="flex flex-1 flex-col gap-0.5 text-[9px] text-notator-text-dim min-w-[160px]">
              Handshake Type
              <select
                value={hsKind}
                onChange={(e) =>
                  setHsKind(e.target.value as SysExHandshake["kind"])
                }
                className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px]"
              >
                <option value="ignoreBytes">P_USER 120 — Ignore N Bytes</option>
                <option value="waitEox">P_USER 125 — Wait EOX (Timeout)</option>
                <option value="waitBytesContinue">
                  P_USER 126 — Wait N Bytes &amp; Continue
                </option>
                <option value="waitBytesRestart">
                  P_USER 127 — Wait N Bytes &amp; Restart
                </option>
              </select>
            </label>
            <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim w-24">
              {hsKind === "waitEox" ? "Timeout" : "Byte Count"}
              <input
                type="number"
                min={0}
                max={255}
                value={hsValue}
                onChange={(e) => setHsValue(Number(e.target.value))}
                className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
              />
            </label>
            <button
              type="button"
              onClick={handleAddHandshake}
              className="notator-btn rounded border-notator-amber/70 bg-notator-amber/15 px-3 py-1 text-[10px] text-notator-amber"
            >
              Add Handshake
            </button>
          </div>
        </div>
      </div>
    </NativeDialog>
  );
}
