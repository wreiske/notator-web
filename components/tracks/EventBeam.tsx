"use client";

import { useRef, type PointerEvent } from "react";
import type {
  EventEdit,
  EventInfo,
  EventSnapshot,
  SignatureChange,
} from "@/lib/son-parser/types";
import {
  attack,
  barAt,
  beamGate,
  beamLasso,
  beamMove,
  matrixSource,
} from "@/lib/notator/event-graphics";
import { eventPosition } from "@/lib/notator/event-list";

export interface BeamPreview {
  indices: number[];
  title: string;
  edit: EventEdit;
  revision: string;
}

interface Props {
  event: EventInfo;
  rows: EventInfo[];
  snapshot: EventSnapshot;
  signatures: SignatureChange[];
  snap: number;
  selected: boolean;
  preview?: BeamPreview;
  setPreview: (data?: BeamPreview) => void;
  edit: (command: EventEdit) => void;
}

export function EventBeam({
  event,
  rows,
  snapshot,
  signatures,
  snap,
  selected,
  preview,
  setPreview,
  edit,
}: Props) {
  const { fileTickScale: scale, events, revision } = snapshot;
  const note = attack(event) ? matrixSource(events, event.index) : undefined;
  const drag = useRef<{
    id: number;
    origin: number;
    y: number;
    resize: boolean;
    revision: string;
    pending?: BeamPreview;
  } | null>(null);
  const active =
    preview?.revision === revision && preview.indices.includes(event.index)
      ? preview.edit
      : undefined;
  const tick = active?.kind === "set" ? active.value : event.fileTick;
  const bar = barAt(signatures, scale, tick);
  const unit = scale * 8;
  const columns = bar.barTicks / unit;
  const gate =
    active?.kind === "matrix" ? active.notes[0].length : note?.length;
  const left = (Math.floor((tick - bar.start) / unit) / columns) * 100;
  const width = gate == null ? 2.5 : Math.max(2.5, (gate / bar.barTicks) * 100);
  const writable = event.movable && (!event.note || !!note);
  function start(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0 || !writable || drag.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      id: e.pointerId,
      origin: e.clientX,
      y: e.clientY,
      resize: !!note && !!(e.target as Element).closest("[data-gate]"),
      revision,
    };
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || d.revision !== revision) return;
    if (Math.abs(e.clientX - d.origin) + Math.abs(e.clientY - d.y) < 2) {
      if (d.pending) {
        d.pending = undefined;
        setPreview();
      }
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const original = barAt(signatures, scale, event.fileTick);
    const step = original.barTicks / (unit * Math.max(1, rect.width));
    if (d.resize && note) {
      const length = beamGate(
        note,
        (e.clientX - rect.left) * step,
        original.start,
        scale,
      );
      const entries = e.currentTarget
        .closest("tbody")
        ?.querySelectorAll<HTMLElement>("tr[data-event]");
      const keys = [event.index];
      for (const tr of entries ?? []) {
        const i = Number(tr.dataset.event);
        if (i === event.index) continue;
        const r = tr.getBoundingClientRect();
        if (
          e.clientY > d.y
            ? i > event.index && r.top <= e.clientY
            : i < event.index && r.bottom >= e.clientY
        )
          keys.push(i);
      }
      const command = beamLasso(
        events,
        rows.filter((row) => keys.includes(row.index)),
        length,
      );
      const count = command.notes.length;
      d.pending = {
        revision,
        indices: command.notes.map((n) => n.index!),
        title: `${count} ${count === 1 ? "note" : "notes"} · ${length} ticks`,
        edit: command,
      };
    } else {
      const command = beamMove(
        event,
        (e.clientX - d.origin) * step,
        scale,
        snap,
      );
      if (command.kind !== "set") return;
      d.pending = {
        revision,
        indices: [event.index],
        title:
          eventPosition(command.value, scale, signatures) +
          " · " +
          command.value +
          " ticks",
        edit: command,
      };
    }
    setPreview(d.pending);
  }
  function finish(e: PointerEvent<HTMLDivElement>, commit: boolean) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    drag.current = null;
    setPreview();
    if (commit && d.pending && d.revision === revision) edit(d.pending.edit);
  }
  return (
    <div
      className={`relative h-6 w-full touch-none overflow-hidden rounded-sm bg-notator-bg ${writable ? "cursor-grab active:cursor-grabbing" : "opacity-50"}`}
      data-beam={event.index}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={(e) => finish(e, true)}
      onLostPointerCapture={(e) => finish(e, false)}
      onPointerCancel={(e) => finish(e, false)}
      title={
        writable
          ? note
            ? "Drag to move. Pull the end to set length or drag down across notes to give them one length."
            : "Drag to move this event."
          : event.note
            ? "Move the attack or edit the release time in the list."
            : "Open the dedicated editor for this event."
      }
    >
      <div
        className="absolute inset-0"
        style={{
          backgroundImage:
            "linear-gradient(to right, var(--color-notator-border-bright) 1px, transparent 1px), linear-gradient(to right,var(--color-notator-border) 1px, transparent 1px)",
          backgroundSize: `${100 / bar.count}% 100%, ${(100 * 48 * scale) / bar.barTicks}% 100%`,
        }}
      />
      <div
        className={`absolute top-1.5 h-3 rounded-xs ${active ? "bg-notator-cyan" : selected ? "bg-notator-amber" : note ? "bg-notator-accent" : "bg-notator-text-muted"}`}
        style={{ left: left + "%", width: width + "%" }}
      />
      {note && (
        <div
          data-gate
          className="absolute top-2 h-4 w-2.5 cursor-ew-resize rounded-sm border-r-2 border-notator-text"
          style={{ right: Math.max(0, 100 - left - width) + "%" }}
        />
      )}
    </div>
  );
}
