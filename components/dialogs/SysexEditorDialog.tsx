"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BYTE_TIMEOUT_MS,
  dumpCommands,
  eoxTimeoutMs,
  validSysEx,
  type DumpCommand,
  type ReplyIssue,
  type ReplyReview,
} from "@/lib/midi/bulk-transfer";
import { canReviewReplies, sendSerialDump, serialAvailable } from "@/lib/midi/serial-dump";
import type {
  AtariDumpStep,
  BulkDumpStep,
  EventSnapshot,
  SongData,
  SysExHandshake,
  SysExStream,
  SysExTiming,
} from "@/lib/son-parser/types";
import {
  sysexManufacturerName,
  type SonDocument,
} from "@/lib/son-parser/wasm-adapter";
import { getMidiManager } from "@/lib/midi/midi-manager";
import { formatNotatorPos } from "@/lib/notator/format";
import { chooseLanding, jumpSteps, type JumpCheck, type SetupJump } from "@/lib/playback/setup-jump";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { TransferCheck } from "./TransferCheck";
import { PacketRecovery } from "./PacketRecovery";
import {
  framePacket,
  packetChecksum,
  parsePacket,
  type ChecksumMode,
  type ChecksumResult,
} from "@/lib/midi/packet-checksum";
import { transferRows } from "@/lib/midi/transfer-rows";
import { handshakeEvent, handshakeLabel, handshakes } from "@/lib/midi/handshake";

type WaitStep = Extract<BulkDumpStep, { step: "handshake" }>;
type WaitEdit = {
  step: WaitStep;
  snapshot: EventSnapshot;
  kind: SysExHandshake["kind"];
  text: string;
};

interface SysexEditorDialogProps {
  open: boolean;
  doc: SonDocument;
  song: SongData;
  patternIndex: number;
  selectedTrack: number;
  sysexEnabled: boolean;
  onEnableSysex: () => Promise<void>;
  local: boolean;
  onSendDump: (
    port: number,
    commands: DumpCommand[],
    status: (message: string, done: boolean) => void,
  ) => () => void;
  onPause: () => void;
  onCheckJump?: () => JumpCheck;
  onPlayJump?: (plan: SetupJump, signal: AbortSignal) => Promise<void>;
  onDocumentMutated: () => void;
  onClose: () => void;
}

function toHex(bytes: number[]): string {
  return bytes
    .map((b) => (b & 0xff).toString(16).toUpperCase().padStart(2, "0"))
    .join(" ");
}

function ReplyDecision({
  issue,
  stop,
  resume,
}: {
  issue: ReplyIssue;
  stop: () => void;
  resume: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancel.current?.focus({ preventScroll: true });
    cancel.current?.closest("section")?.scrollIntoView?.({ block: "nearest" });
  }, [issue]);
  return (
    <section
      aria-label="Review device reply"
      className="mb-3 space-y-2 rounded-lg border border-notator-amber/60 bg-notator-amber/10 p-3 text-xs leading-relaxed text-notator-text"
    >
      <h3 className="font-semibold text-notator-amber">
        Transfer paused at wait {issue.wait}
      </h3>
      <p role="alert">
        {issue.reason === "interrupted"
          ? `Status ${toHex([issue.status])} ended the Atari wait before F7.`
          : issue.reason === "immediate"
            ? "This EOX value is below 128. Notator 3.21 gives the device no time to reply."
            : issue.remaining === "F7"
              ? "The device did not send F7 in time."
              : `The reply timed out with ${issue.remaining} ${issue.remaining === 1 ? "byte" : "bytes"} still needed.`}{" "}
        3.21 would continue. Stop if the instrument is busy or the reply looks
        wrong.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          ref={cancel}
          type="button"
          className="notator-btn min-h-10 rounded border-notator-red px-3 text-notator-red"
          onClick={stop}
        >
          Stop transfer
        </button>
        <button
          type="button"
          className="notator-btn min-h-10 rounded border-notator-amber px-3 text-notator-amber"
          onClick={resume}
        >
          Continue once
        </button>
      </div>
    </section>
  );
}

function RestartChoices({
  song,
  plan,
  busy,
  choose,
}: {
  song: SongData;
  plan: SetupJump;
  busy: boolean;
  choose: (next: SetupJump) => void;
}) {
  const steps = jumpSteps(plan);
  const several = steps.length > 1;
  const pos = (tick: number) => formatNotatorPos(tick, song.signatures).compact;
  return (
    <>
      {several && (
        <p>
          <strong>{steps.length} Atari jumps</strong> · Each restart releases held notes.
        </p>
      )}
      <div
        role={several ? "group" : undefined}
        aria-label={several ? "Restart positions" : undefined}
        tabIndex={several ? 0 : undefined}
        className={
          several
            ? "max-h-[min(16rem,29dvh)] overflow-y-auto rounded border border-notator-border bg-notator-surface"
            : "space-y-2"
        }
      >
        {steps.map((step, index) => (
          <div
            key={step.through}
            className={
              several
                ? "space-y-2 border-b border-notator-border p-2 last:border-b-0"
                : "space-y-2"
            }
          >
            {several ? (
              <strong>
                Jump {index + 1} · Transfer at {pos(step.through)}
              </strong>
            ) : (
              step.through > 0 && (
                <p>
                  <strong>Transfer at {pos(step.through)}</strong>
                  {" · "}Earlier notes play normally. At the restart the player
                  releases any keys still held.
                </p>
              )
            )}
            {step.alternate && (
              <fieldset className="space-y-1">
                <legend>
                  {several
                    ? `Choose restart ${index + 1}`
                    : "Timer phase can move this jump by a sixteenth. Choose a restart to compare."}
                </legend>
                <div className="flex flex-wrap gap-1.5">
                  {[step, step.alternate]
                    .sort((a, b) => a.position - b.position)
                    .map((option) => (
                      <button
                        key={option.position}
                        type="button"
                        disabled={busy}
                        aria-pressed={option.position === step.position}
                        className="notator-btn flex-1 rounded px-2 py-1.5 text-xs aria-pressed:border-notator-cyan aria-pressed:bg-notator-cyan/10 aria-pressed:text-notator-cyan"
                        onClick={() =>
                          choose(chooseLanding(plan, option.position, index))
                        }
                      >
                        {pos(option.resume)}
                        {option.position === step.primary && (
                          <span className="block text-[10px]">Estimated</span>
                        )}
                      </button>
                    ))}
                </div>
              </fieldset>
            )}
            <p role="status">
              <strong>
                {step.alternate ? "Restart" : "Estimated restart"} at{" "}
                {pos(step.resume)}
                {step.destination && (
                  <>
                    {" · "}<span className="whitespace-nowrap">Arrange row {step.destination.row}</span>
                    {" · "}<span className="whitespace-nowrap">Pattern {step.destination.pattern}</span>
                  </>
                )}
              </strong>
              {" · "}
              {step.attacks} note starts and {step.releases} releases skipped.
              {step.changes > 0 && (
                <> {step.changes} other MIDI {step.changes === 1 ? "change" : "changes"} skipped.</>
              )}
              {!several &&
                !step.alternate &&
                " Timing can vary on the original."}
            </p>
            {step.chase.length > 0 && (
              <details className="rounded border border-notator-border bg-notator-bg px-2 py-1.5">
                <summary className="cursor-pointer font-semibold text-notator-accent">
                  Restored at restart ({step.chase.length})
                </summary>
                <ul className="mt-1 divide-y divide-notator-border tabular-nums">
                  {step.chase.map(([status, key, value]) => (
                    <li key={status} className="flex flex-wrap justify-between gap-x-2 py-1">
                      <span>Ch {(status & 15) + 1}</span>
                      <strong>
                        {status < 0xc0 ? `Volume (CC7) · ${value}` : `Program · PC ${key}`}
                      </strong>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-notator-text-muted">
                  Saved channels before mapping. Program numbers start at 0.
                </p>
              </details>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

function OpeningPackets({ song, jump }: { song: SongData; jump: SetupJump }) {
  if (jump.packets.length < 2) return null;
  const lanes = new Map<number, string>();
  for (const packet of jump.packets) {
    if (lanes.has(packet.slot)) continue;
    for (const pattern of song.patterns) {
      const track = pattern.tracks.find((t) => t.slot === packet.slot);
      if (track) {
        lanes.set(
          packet.slot,
          `P${pattern.index} T${track.trackIndex + 1} ${track.name}`.trim(),
        );
        break;
      }
    }
  }
  const count = jump.packets.length;
  const opening = jump.packets.every((p) => p.tick < 8);
  return (
    <details
      className="rounded border border-notator-border bg-notator-surface p-2"
      onToggle={(e) => {
        if (e.currentTarget.open)
          e.currentTarget
            .closest("section")
            ?.scrollIntoView({ block: "nearest" });
      }}
    >
      <summary className="cursor-pointer text-notator-cyan">
        {count} {opening && "opening "}packets on port A ·{" "}
        {jump.bytes.toLocaleString("en-US")} bytes
        {opening ? " before the jump" : jump.skipped ? " played" : " total"}
      </summary>
      <ol
        aria-label={
          opening
            ? "Opening packets in playback order"
            : "Packets in playback order"
        }
        tabIndex={0}
        className="mt-1 max-h-[min(9rem,17dvh)] overflow-y-auto text-[11px]"
      >
        {jump.packets.map((p, i) => (
          <li
            key={i}
            className="flex flex-wrap justify-between gap-x-2 border-t border-notator-border py-1"
          >
            <span className="wrap-anywhere">
              {!opening &&
                formatNotatorPos(p.tick, song.signatures).compact + " · "}
              {lanes.get(p.slot) ?? "Setup track"}
            </span>
            <span className="tabular-nums">
              {!!p.between && !p.skipped && (
                <span className="text-notator-text-muted">
                  ~{p.between.toLocaleString("en-US")} intervening MIDI {p.between === 1 ? "byte" : "bytes"} ·{" "}
                </span>
              )}
              {p.data.length.toLocaleString("en-US")} bytes
              {p.skipped && (
                <strong className="text-notator-amber"> · skipped</strong>
              )}
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}

function TransferEstimate({ timing }: { timing: SysExTiming }) {
  const { bytes, dinMs, risk, peakLag, lagLimit, songPosition } = timing;
  if (!bytes) return null;
  const duration =
    dinMs >= 1000 ? `${(dinMs / 1000).toFixed(2)} s` : `${dinMs.toFixed(1)} ms`;
  const warning = risk === "likely" || risk === "nearLimit";
  return (
    <section
      aria-label="MIDI transfer estimate"
      aria-live="polite"
      className="space-y-1 border-b border-notator-border px-2.5 py-2 text-[11px] leading-relaxed text-notator-text-muted"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 tabular-nums">
        <strong className="text-notator-text">
          {bytes.toLocaleString("en-US")} bytes · {duration} on DIN
        </strong>
        <span>Minimum for this track, excluding gaps and replies</span>
      </div>
      {warning && (
        <div className="rounded border border-notator-amber/40 bg-notator-amber/10 px-2 py-1.5">
          <strong className="text-notator-amber">
            {timing.watchdog
              ? "Notator 3.21 could stop during setup"
              : risk === "likely"
              ? "Notator 3.21 could skip notes"
              : "Near the Notator 3.21 timing limit"}
          </strong>
          <p className="text-notator-text">
            At {timing.bpm} BPM and {timing.ppqn} PPQN, this track alone could
            put the ST about {peakLag?.toLocaleString("en-US")} file ticks
            behind. Notator can jump ahead at {lagLimit.toLocaleString("en-US")}{" "}
            ticks.
            {timing.watchdog && " The interrupt timer can stop playback even after the jump."}
            {songPosition !== undefined &&
              ` The estimated landing point is MIDI song position ${songPosition}.`}{" "}
            Normal Start keeps all notes. Leave time for the transfer before
            the next notes.
          </p>
        </div>
      )}
      {risk === "waitForReply" && (
        <p>
          Device replies determine the total time. The 3.21 playback delay is
          unknown.
        </p>
      )}
    </section>
  );
}

export function SysexEditorDialog({
  open,
  doc,
  song,
  patternIndex,
  selectedTrack,
  sysexEnabled,
  onEnableSysex,
  onSendDump,
  onPause,
  onCheckJump,
  onPlayJump,
  local,
  onDocumentMutated,
  onClose,
}: SysexEditorDialogProps) {
  const [steps, setSteps] = useState<BulkDumpStep[]>([]);
  const [generation, setGeneration] = useState(0);
  const [plan, setPlan] = useState<AtariDumpStep[]>([]);
  const rows = useMemo(() => transferRows(steps, plan), [steps, plan]);
  const warnings = useMemo(() => rows.filter(r => r.warning), [rows]);
  const invalid = warnings.some(r => !!r.invalid);
  const [reviewRow, setReviewRow] = useState(-1);
  const sequence = useRef<HTMLDivElement>(null);
  const [streams, setStreams] = useState<SysExStream[]>([]);
  const [timing, setTiming] = useState<SysExTiming>();
  const [jump, setJump] = useState<JumpCheck>();
  const jumpPanel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!jump || !jumpPanel.current) return;
    if (!jumpPanel.current.contains(document.activeElement))
      jumpPanel.current.focus({ preventScroll: true });
    jumpPanel.current.scrollIntoView({ block: "nearest" });
  }, [jump]);
  const [status, setStatus] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<{ issue: ReplyIssue; resume: () => void }>();
  const [autoContinue, setAutoContinue] = useState(false);
  const cancelSend = useRef<(() => void) | null>(null);
  const port =
    song.patterns
      .find((p) => p.index === patternIndex)
      ?.tracks.find((t) => t.trackIndex === selectedTrack)?.params?.port ?? 0;
  const split = streams.some((s) => s.waits.some(([, count]) => count > 0));
  const eligible = local && !invalid && streams.length > 0 && canReviewReplies(steps, plan);
  const linked = new Set<number>();
  for (const stream of streams) {
    if (stream.lastEventIndex === stream.eventIndex) continue;
    for (let i = stream.eventIndex; i <= stream.lastEventIndex; i++)
      linked.add(i);
  }

  const send = (single?: SysExStream, mode: "midi" | "serial" | "review" = "midi") => {
    if (!local || busy || invalid) return;
    if (mode === "review" && (!eligible || single)) return;
    const automatic = mode === "review" && autoContinue;
    setAutoContinue(false);
    try {
      const commands: DumpCommand[] = single
        ? [{ kind: "packet", bytes: single.bytes, waits: single.waits }]
        : dumpCommands(steps, streams);
      setBusy(true);
      if (mode === "midi") {
        cancelSend.current = onSendDump(port, commands, (text, done) => {
          setStatus(text);
          if (done) setBusy(false);
        });
        return;
      }
      onPause();
      const controller = new AbortController();
      cancelSend.current = () => controller.abort();
      let exceptions = 0;
      const decide: ReplyReview = (issue, proceed) => {
        if (controller.signal.aborted) return;
        setStatus(`Paused at wait ${issue.wait}.`);
        setReview({ issue, resume() {
          if (controller.signal.aborted) return;
          exceptions++;
          setReview(undefined);
          setStatus("Continuing serial transfer…");
          proceed();
        } });
      };
      setStatus("Choose a dedicated 31,250 baud MIDI adapter.");
      const handling = automatic
        ? { mode: "continue" as const, report(issue: ReplyIssue) {
            exceptions++;
            setStatus(`Continued past wait ${issue.wait} · ${issue.reason}.`);
          } }
        : mode === "review" ? decide : undefined;
      void sendSerialDump(commands, setStatus, controller.signal, undefined, handling)
        .then(() => {
          if (!controller.signal.aborted)
            setStatus(exceptions
              ? `Serial transfer finished with ${exceptions} ${exceptions === 1 ? "exception" : "exceptions"}. Verify the instrument.`
              : "Serial transfer complete.");
        })
        .catch((e: unknown) => {
          if (!controller.signal.aborted)
            setStatus(
              e instanceof Error ? e.message : "Serial transfer failed.",
            );
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setReview(undefined);
            cancelSend.current = null;
            setBusy(false);
          }
        });
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Invalid transfer sequence.");
      setBusy(false);
    }
  };

  const cancel = () => {
    cancelSend.current?.();
    cancelSend.current = null;
    setReview(undefined);
    setStatus("Transfer cancelled.");
    setBusy(false);
  };
  useEffect(() => {
    if (!busy) return;
    const manager = getMidiManager();
    manager.on("panic", cancel);
    return () => manager.off("panic", cancel);
  }, [busy]);

  // Packet composer
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const editingRow = editingIndex !== null ? rows.find(r => r.step.eventIndex === editingIndex) : undefined;
  const continuing = !!editingRow?.continued;
  const [pktTick, setPktTick] = useState(0);
  const [pktHex, setPktHex] = useState("F0 41 10 16 12 01 00 00 00 7F F7");
  const [mfgLabel, setMfgLabel] = useState<string | null>("Roland");
  const [checksumInfo, setChecksumInfo] = useState<ChecksumResult>();
  const checksumRequest = useRef<symbol | undefined>(undefined);
  const clearChecksum = () => {
    checksumRequest.current = undefined;
    setChecksumInfo(undefined);
  };

  // Handshake composer
  const [hsTick, setHsTick] = useState(0);
  const [addKind, setAddKind] = useState<SysExHandshake["kind"]>("waitEox");
  const [waitEdit, setWaitEdit] = useState<WaitEdit>();
  const [waitUndo, setWaitUndo] = useState<EventSnapshot>();
  const waitForm = useRef<HTMLDivElement>(null);
  const editingWait = waitEdit?.step.eventIndex;
  useEffect(() => {
    if (editingWait == null) return;
    waitForm.current?.querySelector("select")?.focus({ preventScroll: true });
    waitForm.current?.scrollIntoView?.({ block: "nearest" });
  }, [editingWait]);
  const hsKind = waitEdit?.kind ?? addKind;
  const [hsValues, setHsValues] = useState({
    waitEox: 128,
    ignoreBytes: 10,
    waitBytesContinue: 0,
    waitBytesRestart: 3,
  });
  const hsValue = waitEdit ? Number(waitEdit.text) : hsValues[hsKind];
  const countWait = hsKind.startsWith("waitBytes");
  const hsMax = !waitEdit && countWait ? 127 : 255;
  const hsValid = waitEdit?.text !== "" && Number.isInteger(hsValue) && hsValue >= 0 && hsValue <= hsMax;
  const replyBytes = hsValue & 127;

  const reload = () => {
    setGeneration(n => n + 1);
    setWaitEdit(undefined);
    setWaitUndo(undefined);
    setReviewRow(-1);
    clearChecksum();
    setAutoContinue(false);
    setJump(undefined);
    try {
      setSteps(doc.extractBulkDump(patternIndex, selectedTrack));
      setStreams(doc.reassembleSysexStreams(patternIndex, selectedTrack));
      setTiming(doc.sysexTiming(patternIndex, selectedTrack));
      setPlan(doc.atariDumpPlan(patternIndex, selectedTrack));
    } catch {
      setSteps([]);
      setStreams([]);
      setTiming(undefined);
      setPlan([]);
    }
  };

  const playJump = async (plan: SetupJump) => {
    if (!local || !onPlayJump || busy) return;
    setAutoContinue(false);
    const controller = new AbortController();
    cancelSend.current = () => controller.abort();
    setBusy(true);
    try {
      await onPlayJump(plan, controller.signal);
      if (!controller.signal.aborted) onClose();
    } catch (e) {
      if (!controller.signal.aborted)
        setJump({ reason: e instanceof Error ? e.message : "Could not start the setup replay." });
    } finally {
      if (!controller.signal.aborted) {
        cancelSend.current = null;
        setBusy(false);
      }
    }
  };

  useEffect(() => {
    if (!open) return;
    setEditingIndex(null);
    setStatus(null);
    setReview(undefined);
    reload();
    setBusy(false);
    return () => {
      checksumRequest.current = undefined;
      cancelSend.current?.();
      cancelSend.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, patternIndex, selectedTrack, doc, local]);

  // Live manufacturer lookup
  useEffect(() => {
    const bytes = parsePacket(pktHex);
    const id = bytes[0] === 0xf0 ? bytes[1] : bytes[0];
    if (continuing || !Number.isInteger(id) || id < 0 || id > 127) {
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
  }, [pktHex, continuing]);

  const handleSavePacket = () => {
    const bytes = framePacket(pktHex);
    if (
      bytes.length < 4 ||
      !validSysEx(bytes) ||
      !Number.isSafeInteger(pktTick) ||
      pktTick < 0 ||
      pktTick > 0xffffffff
    ) {
      setStatus(
        "Enter a valid tick and at least two 7-bit hex bytes. F0 and F7 framing is optional.",
      );
      return;
    }
    try {
      if (editingIndex !== null) {
        if (
          !doc.updateSysexPacket(
            patternIndex,
            selectedTrack,
            editingIndex,
            bytes,
          )
        )
          throw new Error("Packet changed. Reopen the editor.");
        setStatus(
          `Updated SysEx packet #${editingIndex} (${bytes.length} bytes).`,
        );
        setEditingIndex(null);
      } else {
        if (doc.addSysexPacket(patternIndex, selectedTrack, pktTick, bytes) < 0)
          throw new Error("Cannot add this packet.");
        setStatus(
          `Inserted SysEx packet at tick ${pktTick} (${bytes.length} bytes).`,
        );
      }
      reload();
      onDocumentMutated();
    } catch (err) {
      setStatus(
        `SysEx error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const handleComputeChecksum = async (mode: ChecksumMode) => {
    const request = Symbol();
    checksumRequest.current = request;
    try {
      const result = await packetChecksum(
        mode, doc, patternIndex, selectedTrack, editingIndex, pktTick, pktHex,
      );
      if (request === checksumRequest.current) setChecksumInfo(result);
    } catch (error) {
      if (request === checksumRequest.current)
        setChecksumInfo({
          kind: "error",
          text: error instanceof Error ? error.message : "Cannot check this message.",
        });
    }
  };

  const useChecksum = () => {
    if (checksumInfo?.replacement === undefined) return;
    const data = parsePacket(pktHex);
    data[data.length - (data.at(-1) === 0xf7 ? 2 : 1)] = checksumInfo.replacement;
    setPktHex(toHex(data));
    clearChecksum();
  };

  const beginWaitEdit = (step: WaitStep) => {
    try {
      const snapshot = doc.eventSnapshot(patternIndex, selectedTrack);
      const row = snapshot.events[step.eventIndex];
      const current = handshakeEvent(row);
      const hs = step.handshake;
      const value = step.storedValue ?? ("count" in hs ? hs.count : hs.timeoutUnits);
      if (!current || current.code !== handshakes[hs.kind].code || current.value !== value || row.tick !== step.tick)
        throw new Error("The handshake changed. Reopen the editor.");
      setWaitEdit({ step, snapshot, kind: hs.kind, text: String(value) });
      setStatus(null);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Cannot edit this handshake.");
    }
  };
  const undoWaitEdit = () => {
    if (!waitUndo) return;
    try {
      doc.applyEventEdit(patternIndex, selectedTrack, waitUndo, { kind: "undo" });
      reload();
      onDocumentMutated();
      setStatus("Handshake restored.");
    } catch {
      setStatus("The track changed. Reopen the editor to review it.");
    }
  };
  const handleSaveHandshake = () => {
    if (!hsValid || (!waitEdit && (!Number.isSafeInteger(hsTick) || hsTick < 0))) {
      setStatus(`Use an integer tick and a value between 0 and ${hsMax}.`);
      return;
    }
    if (waitEdit) {
      try {
        const index = waitEdit.step.eventIndex;
        doc.applyEventEdit(patternIndex, selectedTrack, waitEdit.snapshot, {
          kind: "handshake", index, command: handshakes[hsKind].code, value: hsValue,
        });
        const snapshot = doc.eventSnapshot(patternIndex, selectedTrack);
        const changed = snapshot.revision !== waitEdit.snapshot.revision;
        reload();
        if (changed) {
          if (snapshot.canUndo) setWaitUndo(snapshot);
          onDocumentMutated();
        }
        setStatus(changed ? `Updated handshake at tick ${waitEdit.step.tick}.` : "Handshake unchanged.");
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Reopen the editor to review this track.");
      }
      return;
    }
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
      if (doc.addSysexHandshake(patternIndex, selectedTrack, hsTick, hs) < 0)
        throw new Error("Cannot add this handshake.");
      setEditingIndex(null);
      reload();
      onDocumentMutated();
      setStatus(`Added ${handshakes[hsKind].name} at tick ${hsTick}.`);
    } catch (err) {
      setStatus(
        `Handshake error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="SysEx & Bulk Dump Editor"
      subtitle={`P${patternIndex} T${selectedTrack + 1} · MIDI Port ${"ABCDEF"[port]}`}
      widthClass="w-[700px]"
      id="sysex-editor-dialog"
      footer={
        <>
          {status && (
            <span
              role="status"
              className="mr-auto text-[11px] text-notator-cyan"
            >
              {status}
            </span>
          )}
          {busy && !review && (
            <button
              type="button"
              className="notator-btn rounded border-notator-red px-2 py-1 text-notator-red"
              onClick={cancel}
            >
              Cancel transfer
            </button>
          )}
          {local && !invalid && !sysexEnabled && !busy && (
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
      {review && <ReplyDecision issue={review.issue} stop={cancel} resume={review.resume} />}
      <fieldset disabled={busy} className="min-w-0 space-y-3 disabled:opacity-60">
        {!local && (
          <p className="text-xs text-notator-text-muted">
            Transmission is disabled for cloud and shared songs. You can still
            inspect and edit packets.
          </p>
        )}
        {local && !invalid && split && (
          <div className="space-y-2 rounded border border-notator-border p-3 text-xs text-notator-text">
            <p>
              This device needs a reply during a packet. Web MIDI only accepts
              complete packets. Use a dedicated duplex serial MIDI adapter at
              31,250 baud.
            </p>
            {serialAvailable() ? (
              <button
                type="button"
                className="notator-btn rounded border-notator-accent px-3 py-1 text-notator-accent"
                onClick={() => send(undefined, "serial")}
              >
                Choose serial MIDI adapter and send
              </button>
            ) : (
              <span className="text-notator-text-dim">
                Web Serial is unavailable in this browser.
              </span>
            )}
          </div>
        )}
        {/* Bulk dump sequence list */}
        <div className="rounded border border-notator-border bg-notator-bg">
          <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-notator-border bg-notator-surface px-2.5 py-1.5 text-[10px]">
            <span className="font-bold uppercase text-notator-text-dim">
              Bulk Dump Sequence ({steps.length} step{steps.length === 1 ? "" : "s"} · {streams.length} stream
              {streams.length === 1 ? "" : "s"})
            </span>
            {local && !invalid && !split && streams.length > 0 && (
              <button
                type="button"
                disabled={!sysexEnabled}
                onClick={() => send()}
                className="notator-btn rounded border-notator-green/70 bg-notator-green/15 px-2 py-0.5 text-[9px] text-notator-green"
              >
                Send sequence
              </button>
            )}
          </div>
          {invalid ? (
            <p role="status" className="p-2.5 text-xs leading-relaxed text-notator-amber">
              A stored byte count is outside the range 1–6. This track’s SysEx and waits are off.
              Notes still play. Review the warning and replace the affected packet from a trusted copy.
            </p>
          ) : timing && <TransferEstimate timing={timing} />}
          {open && local && invalid && (
            <PacketRecovery key={`${patternIndex}:${selectedTrack}:${generation}`} doc={doc} pattern={patternIndex} track={selectedTrack} />
          )}
          {local && !invalid && !!timing?.bytes && timing.risk !== "waitForReply" && onCheckJump && onPlayJump && (
            <section aria-label="Atari jump replay" ref={jumpPanel} tabIndex={-1}
              className="scroll-my-2 space-y-2 border-b border-notator-border bg-notator-bg/60 p-2.5 text-xs leading-relaxed text-notator-text">
              {jump && !("reason" in jump) ? (
                <>
                  <RestartChoices song={song} plan={jump} busy={!!busy} choose={setJump} />
                  <OpeningPackets song={song} jump={jump} />
                  {jump.skipped > 0 && (
                    <p className="text-notator-amber">
                      The ST could skip {jump.skipped} of {jump.packets.length} packets.
                      Replay is limited to the built-in synth.
                    </p>
                  )}
                  <p className="break-words text-notator-text-muted">
                    {jump.output
                      ? `This starts playback and sends the ${jump.bytes.toLocaleString("en-US")}-byte setup to ${jump.output.name}. Check the destination first.`
                      : "Use the built-in synth without sending the setup."}
                    {" "}One pass. Other MIDI routing stays active.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button id="btn-play-setup-jump" type="button"
                      className="notator-btn rounded border-notator-amber/60 bg-notator-amber/10 px-3 py-1.5 text-notator-amber"
                      onClick={() => void playJump(jump)}>
                      {jump.output ? "Send setup & play Atari jump" : "Play Atari jump"}
                    </button>
                    <button type="button" onClick={() => setJump(undefined)}
                      className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1.5">
                      Cancel
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {jump && <p role="status">{jump.reason}</p>}
                  <button type="button" id="btn-check-setup-jump"
                    className="notator-btn rounded border-notator-cyan/60 bg-notator-cyan/10 px-3 py-1.5 text-notator-cyan"
                    onClick={() => {
                      try { setJump(onCheckJump()); }
                      catch { setJump({ reason: "This setup could not be checked. Reopen the song and try again." }); }
                    }}>
                    {jump ? "Check again" : timing.songPosition || (timing.risk === "likely" && !timing.watchdog) ? "Compare Atari jump" : "Check opening tracks"}
                  </button>
                </>
              )}
            </section>
          )}
          {!invalid && <TransferCheck key={`${patternIndex}:${selectedTrack}`} steps={steps} streams={streams} plan={plan} />}
          {eligible && serialAvailable() && (
            <details className="border-b border-notator-border text-xs leading-relaxed"
              onToggle={event => { if (!event.currentTarget.open) setAutoContinue(false); }}>
              <summary className="cursor-pointer px-2.5 py-2 font-semibold text-notator-accent">
                Review 3.21 replies · Serial MIDI
              </summary>
              <div className="space-y-2 px-2.5 pb-3 text-notator-text-muted">
                <p>Send this sequence to a dedicated 31,250 baud adapter. By default, you decide at each timeout or interrupted SysEx reply. EOX values below 128 pause immediately.</p>
                <p className="text-notator-amber">This can overwrite instrument memory. Check the device ID, back up its sounds and use an isolated MIDI connection.</p>
                <label className="flex cursor-pointer items-start gap-2 py-1 text-notator-text">
                  <input type="checkbox" className="mt-0.5 size-4 shrink-0"
                    disabled={busy} checked={autoContinue} id="serial-auto-continue" aria-describedby={autoContinue ? "serial-continuation-note" : undefined}
                    onChange={event => setAutoContinue(event.target.checked)} />
                  Continue automatically for this send
                </label>
                {autoContinue && (
                  <p id="serial-continuation-note" role="status" className="text-notator-amber">
                    Like 3.21, the player will keep sending after missing or interrupted replies.
                    The instrument could receive an incomplete setup. Cancel transfer to stop.
                  </p>
                )}
                <button type="button" className="notator-btn min-h-10 rounded border-notator-amber/60 px-3 py-1 text-notator-amber"
                  onClick={() => send(undefined, "review")}>
                  {autoContinue ? "Choose adapter and send despite missing replies" : "Choose adapter and send with review"}
                </button>
              </div>
            </details>
          )}
          {rows.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-notator-border px-2.5 py-1.5 text-xs">
              <strong>3.21 packet framing</strong>
              {warnings.length > 0 && (
                <button type="button"
                  className="notator-btn min-h-8 rounded border border-notator-amber/50 px-2 py-1 text-notator-amber"
                  onClick={() => {
                    const index = (reviewRow + 1) % warnings.length;
                    setReviewRow(index);
                    const id = warnings[index].step.eventIndex;
                    sequence.current?.querySelector(`[data-record="${id}"]`)
                      ?.scrollIntoView?.({ block: "nearest" });
                  }}>
                  {reviewRow < 0
                    ? `Review ${warnings.length} ${warnings.length === 1 ? "warning" : "warnings"}`
                    : `Warning ${reviewRow + 1} of ${warnings.length}${warnings.length > 1 ? " · Next" : ""}`}
                </button>
              )}
              {reviewRow >= 0 && warnings[reviewRow] && (
                <p role="status" className="w-full text-notator-amber">
                  Tick {warnings[reviewRow].saved} · {warnings[reviewRow].warning}
                </p>
              )}
            </div>
          )}
          <div ref={sequence} role="region" aria-label="Saved packets and waits" tabIndex={0}
            className="max-h-52 overflow-y-auto divide-y divide-notator-border/50">
            {steps.length === 0 ? (
              <div className="p-3 text-center text-xs text-notator-text-muted">
                No SysEx packets or handshakes in this track yet.
              </div>
            ) : (
              rows.map(({ step, saved, tick, continued, framing, warning, storage, invalid: badCount }, i) => (
                <div
                  key={`${step.eventIndex}-${i}`}
                  data-record={step.eventIndex}
                  aria-current={warnings[reviewRow]?.step === step ? "step" : undefined}
                  className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 text-xs aria-[current=step]:bg-notator-amber/10"
                >
                  {step.step === "packet" ? (
                    <>
                      <div className="min-w-0 flex-[1_1_11rem] space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[11px] text-notator-text-muted">
                            tick {step.message.tick}
                          </span>
                          <span className="rounded bg-notator-accent/20 px-1.5 py-0.5 text-[11px] font-bold text-notator-accent">
                            {continued ? "Continuation" : step.message.manufacturer ?? "Unknown Mfg"}
                          </span>
                          <span className="text-[11px] text-notator-text-muted">
                            {badCount ? "Uncertain length" : `${step.message.data.length} B`}{framing && " · " + framing}
                          </span>
                        </div>
                        <div className="truncate font-mono text-[11px] text-notator-cyan">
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
                            clearChecksum();
                            setPktHex(badCount ? "" : toHex(continued ? step.message.data : [0xf0, ...step.message.data, 0xf7]));
                          }}
                          className="notator-btn rounded border-notator-border bg-notator-surface min-h-9 px-2.5 py-1 text-xs"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={
                            !local ||
                            !sysexEnabled ||
                            invalid ||
                            linked.has(step.eventIndex)
                          }
                          title={
                            invalid ? "Repair the stored byte counts first" : linked.has(step.eventIndex)
                              ? "Send split packets as a sequence"
                              : "Send this complete packet"
                          }
                          onClick={() => {
                            const packet = streams.find(
                              (s) => s.eventIndex === step.eventIndex,
                            );
                            if (packet) send(packet);
                          }}
                          className="notator-btn rounded border-notator-green/60 bg-notator-green/10 min-h-9 px-2.5 py-1 text-xs text-notator-green"
                        >
                          Send
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                    <div className="flex min-w-0 flex-[1_1_11rem] flex-wrap items-center gap-x-2 gap-y-1 text-xs text-notator-amber">
                      <span className="font-mono text-[11px] text-notator-text-muted">
                        tick {step.tick}
                      </span>
                      <span className="font-bold">
                        {handshakeLabel(step.handshake.kind)}
                      </span>
                      <span className="text-[11px]">
                        (
                        {"count" in step.handshake
                          ? `count=${step.handshake.count}`
                          : `value ${step.handshake.timeoutUnits} · ${eoxTimeoutMs(step.handshake.timeoutUnits)} ms here · ${step.handshake.timeoutUnits >= 128 ? "waits" : "immediate timeout"} in 3.21`}
                        )
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => beginWaitEdit(step)}
                      aria-label={`Edit handshake at tick ${step.tick}`}
                      aria-controls="sysex-handshake-editor"
                      className="notator-btn min-h-9 rounded border-notator-border bg-notator-surface px-2.5 py-1 text-xs"
                    >
                      Edit wait
                    </button>
                    </>
                  )}
                  {(tick !== saved || warning) && (
                    <span className={"w-full " + (warning ? "text-notator-amber" : "text-notator-text-muted")}>
                      {tick !== saved && `3.21 reads this at tick ${tick}`}
                      {tick !== saved && warning && " · "}
                      {warning}
                    </span>
                  )}
                  {storage && (
                    <details className="w-full min-w-0 text-[11px] leading-relaxed text-notator-text-muted">
                      <summary className="cursor-pointer py-1 text-notator-accent">Packet storage</summary>
                      <p>{storage}</p>
                      {!badCount && <p>3.21 uses the byte counts. The marker alone does not send F7.</p>}
                    </details>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Add / Edit SysEx Packet */}
        <div className="rounded border border-notator-border/70 bg-notator-surface/40 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="text-xs font-bold uppercase text-notator-text">
              {editingIndex !== null
                ? `Editing Packet #${editingIndex}`
                : "Insert SysEx Packet"}
            </span>
            <span
              id="sysex-mfg-badge"
              className="rounded border border-notator-cyan/40 bg-notator-cyan/10 px-2 py-0.5 text-[11px] font-bold text-notator-cyan"
            >
              {continuing ? "Continuation" : `Mfg: ${mfgLabel ?? "Unknown"}`}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="flex flex-col gap-0.5 text-[11px] text-notator-text-dim w-24">
              Tick
              <input
                type="number"
                min={0}
                value={pktTick}
                onChange={(e) => {
                  setPktTick(Number(e.target.value));
                  clearChecksum();
                }}
                disabled={editingIndex !== null}
                className="min-h-8 min-w-0 rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-xs tabular-nums disabled:opacity-50"
              />
            </label>
            <label className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5 text-[11px] text-notator-text-dim">
              SysEx Bytes (Hex)
              <textarea
                id="sysex-hex-input"
                rows={2}
                spellCheck={false}
                value={pktHex}
                onChange={(e) => {
                  setPktHex(e.target.value);
                  clearChecksum();
                }}
                className="min-h-8 min-w-0 rounded border border-notator-border bg-notator-bg px-2 py-1 font-mono text-xs text-notator-text"
              />
            </label>
          </div>
          {editingRow?.storage && (
            <p className="text-xs leading-relaxed text-notator-text-muted">
              {editingRow.invalid
                ? "Enter the known payload from another copy. Updating replaces the damaged extension records."
                : "Keep the same byte count to preserve the original markers and padding. A different length repacks the extensions."}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              id="btn-sysex-insert"
              onClick={handleSavePacket}
              className="notator-btn min-h-8 rounded border-notator-accent bg-notator-accent px-3 py-1 text-xs font-bold text-white"
            >
              {editingIndex !== null ? "Update Packet" : "Insert Packet"}
            </button>
            {editingIndex !== null && (
              <button
                type="button"
                onClick={() => {
                  setEditingIndex(null);
                  clearChecksum();
                }}
                className="notator-btn min-h-8 rounded border-notator-border bg-notator-bg px-2 py-1 text-xs"
              >
                Cancel Edit
              </button>
            )}
            <button
              type="button"
              id="btn-sysex-roland-cs"
              onClick={() => handleComputeChecksum("dt1")}
              className="notator-btn min-h-8 rounded border border-notator-border bg-notator-bg px-2 py-1 text-xs"
            >
              Check Roland DT1
            </button>
          </div>
          <details className="text-xs">
            <summary className="cursor-pointer py-1 text-notator-text-muted">
              Manual checksum
            </summary>
            <p className="my-1 text-notator-text-muted">
              Enter just the bytes to count. Only F0 and F7 at the edges are
              excluded. For a Yamaha bulk checksum, use the data range in the
              instrument manual.
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => handleComputeChecksum("complement")}
                className="notator-btn min-h-8 rounded border border-notator-border bg-notator-bg px-2 py-1"
              >
                7-bit complement
              </button>
              <button
                type="button"
                onClick={() => handleComputeChecksum("xor")}
                className="notator-btn min-h-8 rounded border border-notator-border bg-notator-bg px-2 py-1"
              >
                XOR Checksum
              </button>
            </div>
          </details>
          {checksumInfo && (
            <div
              id="sysex-checksum-result"
              role="status"
              className={`text-xs ${
                checksumInfo.kind === "match"
                  ? "text-notator-green"
                  : checksumInfo.kind === "raw"
                    ? "text-notator-text"
                    : "text-notator-amber"
              }`}
            >
              {checksumInfo.text}
              {checksumInfo.replacement !== undefined && (
                <button
                  type="button"
                  onClick={useChecksum}
                  className="notator-btn mt-1 block min-h-8 rounded border border-notator-border bg-notator-bg px-2 py-1 text-notator-text"
                >
                  Use {toHex([checksumInfo.replacement])} in draft
                </button>
              )}
            </div>
          )}
        </div>

        <div id="sysex-handshake-editor" ref={waitForm}
          className="space-y-2 rounded border border-notator-border/70 bg-notator-surface/40 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="text-xs font-bold uppercase text-notator-text">
              {waitEdit ? `Edit handshake at tick ${waitEdit.step.tick}` : "Insert bulk dump handshake"}
            </span>
            {waitEdit && waitEdit.snapshot.fileTickScale === 2 && (
              <span className="text-xs tabular-nums text-notator-text-muted">
                File tick {waitEdit.snapshot.events[waitEdit.step.eventIndex].fileTick} in E
              </span>
            )}
            {waitUndo && !waitEdit && (
              <button type="button" onClick={undoWaitEdit}
                className="notator-btn min-h-9 rounded border-notator-border px-2 text-xs">
                Undo handshake edit
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-0 flex-col gap-0.5 text-[9px] text-notator-text-dim max-sm:w-full sm:min-w-[160px] sm:flex-1">
              Handshake Type
              <select
                value={hsKind}
                onChange={(e) => {
                  const kind = e.target.value as SysExHandshake["kind"];
                  if (waitEdit) setWaitEdit({ ...waitEdit, kind });
                  else setAddKind(kind);
                }}
                className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px]"
              >
                {Object.keys(handshakes).map((kind) => (
                  <option key={kind} value={kind}>{handshakeLabel(kind as SysExHandshake["kind"])}</option>
                ))}
              </select>
            </label>
            {!waitEdit && <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim w-20">
              Tick
              <input
                type="number"
                min={0}
                value={hsTick}
                onChange={(e) => setHsTick(Number(e.target.value))}
                className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
              />
            </label>}
            <label className="flex flex-col gap-0.5 text-[9px] text-notator-text-dim w-24">
              {waitEdit ? "Stored value" : hsKind === "waitEox" ? "EOX value" : "Byte count"}
              <input
                type="number"
                min={0}
                max={hsMax}
                value={waitEdit?.text ?? hsValue}
                aria-invalid={!hsValid}
                aria-describedby="sysex-handshake-help"
                onChange={(e) => {
                  if (waitEdit) setWaitEdit({ ...waitEdit, text: e.target.value });
                  else setHsValues({ ...hsValues, [hsKind]: Number(e.target.value) });
                }}
                className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-[10px] tabular-nums"
              />
            </label>
            <button
              type="button"
              disabled={!hsValid}
              onClick={handleSaveHandshake}
              className="notator-btn min-h-9 rounded border-notator-amber/70 bg-notator-amber/15 px-2.5 py-1 text-xs text-notator-amber"
            >
              {waitEdit ? "Update Handshake" : "Add Handshake"}
            </button>
            {waitEdit && (
              <button type="button" onClick={() => setWaitEdit(undefined)}
                className="notator-btn min-h-9 rounded border-notator-border px-2.5 py-1 text-xs">
                Cancel edit
              </button>
            )}
          </div>
          <p id="sysex-handshake-help" className="mt-2 text-xs leading-relaxed text-notator-text-muted" aria-live="polite">
            {!hsValid ? `Enter a whole number from 0 to ${hsMax}.` : hsKind === "waitEox" ? (
              <>
                Wait up to {eoxTimeoutMs(hsValue).toLocaleString("en-US")} ms for the end of a SysEx reply on any input.
                {" "}Values below 128 time out immediately in 3.21. All values from 128 to 255 use the same Atari wait.
              </>
            ) : hsKind === "ignoreBytes" ? (
              "Discard bytes 00–F0 on ST In 1. They still count toward an active byte wait. F1–FF do not count."
            ) : (
              <>
                {hsValue >= 128 && (
                  <strong className="text-notator-amber">
                    3.21 saves {hsValue} but counts {replyBytes} reply {replyBytes === 1 ? "byte" : "bytes"}.{" "}
                  </strong>
                )}
                {hsKind === "waitBytesRestart"
                  ? "Place between packets. The next packet can start as soon as the reply arrives, even ahead of its saved tick."
                  : replyBytes
                    ? "A pause inside one packet needs a raw serial adapter."
                    : "Join adjacent fragments as one message without waiting."}
                {replyBytes > 0 && ` Allow ${BYTE_TIMEOUT_MS / 1000} seconds per reply byte on ST In 1. Count 00–F0, including F0. F7 only ends SysEx.`}
              </>
            )}
          </p>
        </div>
      </fieldset>
    </NativeDialog>
  );
}
