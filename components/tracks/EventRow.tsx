"use client";
import { memo, type RefObject } from "react";
import { MessageSquarePlus, Trash2 } from "lucide-react";
import type {
  EventEdit,
  EventInfo,
  EventSnapshot,
  SignatureChange,
} from "@/lib/son-parser/types";
import {
  commentable,
  eventPosition,
  FIRST_TICK,
  LAST_TICK,
} from "@/lib/notator/event-list";
import { fastSource } from "@/lib/notator/fast-events";
import { midiEditable } from "@/lib/notator/midi-entry";
import { formatTicksAsMs } from "@/lib/notator/mouse-ux";
import { CommitNumberInput } from "@/components/ui/CommitInput";
import { EventBeam, type BeamPreview } from "./EventBeam";
import { EventFields } from "./EventFields";

export interface EventRowCommands {
  edit: (command: EventEdit) => void;
  arm: (event: EventInfo) => void;
  toggle: (indices: number[], include: boolean) => void;
  chooseCell: (event: EventInfo, target: EventTarget) => void;
  fast: (index: number) => void;
  comment: (event: EventInfo) => void;
}
interface Props {
  actions: RefObject<EventRowCommands | null>;
  event: EventInfo;
  snapshot: EventSnapshot;
  signatures: SignatureChange[];
  drumNames?: string[];
  focused: boolean;
  selected: boolean;
  graphic: boolean;
  comments: boolean;
  allowComment: boolean;
  globalOffset: number;
  insertMode: boolean;
  snap: number;
  learn: boolean;
  learningIndex?: number;
  beam?: BeamPreview;
  setBeam: (preview?: BeamPreview) => void;
  lengthTimeDisplay?: boolean;
  positionInFrames?: boolean;
  fps?: number;
  bpm?: number;
  hiRes1536?: boolean;
}

// Catch changes two rows per attack. Keep other fields, in-progress edits
// and pointer capture intact until the document or page changes.
export const EventRow = memo(function EventRow({
  actions,
  event: e,
  snapshot,
  signatures,
  drumNames,
  focused,
  selected,
  graphic,
  comments,
  allowComment,
  globalOffset,
  insertMode,
  snap,
  learn,
  learningIndex,
  beam,
  setBeam,
  lengthTimeDisplay = false,
  positionInFrames = false,
  fps = 25,
  bpm = 120,
  hiRes1536 = false,
}: Props) {
  const { events, fileTickScale: scale } = snapshot;
  const edit = (command: EventEdit) => actions.current?.edit(command);
  return (
    <tr
      data-event={e.index}
      aria-current={focused ? "true" : undefined}
      onFocusCapture={(event) => actions.current?.chooseCell(e, event.target)}
      onPointerDown={(event) => actions.current?.chooseCell(e, event.target)}
      className={`scroll-mt-9 border-t border-notator-border/50 ${selected ? "bg-notator-accent/10" : focused ? "bg-notator-cyan/5" : "hover:bg-notator-surface-hover"}`}
    >
      <td className="event-check px-2">
        <input
          type="checkbox"
          aria-label={`Select event ${e.index}`}
          disabled={!e.movable}
          checked={selected}
          onChange={(v) => actions.current?.toggle([e.index], v.target.checked)}
        />
      </td>
      {graphic && (
        <td className="event-beam min-w-36 px-1">
          <EventBeam
            event={e}
            selected={focused}
            snapshot={snapshot}
            signatures={signatures}
            snap={snap}
            preview={beam}
            setPreview={setBeam}
            edit={edit}
          />
        </td>
      )}
      <td className="event-position whitespace-nowrap px-2 text-notator-text-dim">
        {(() => {
          const posTick = e.fileTick + globalOffset;
          if (positionInFrames) {
            const viewTicks = posTick / scale;
            const secs = (viewTicks / 192) * (60 / Math.max(1, bpm));
            const totalFrames = Math.round(secs * fps);
            const sign = totalFrames < 0 ? "-" : "";
            const abs = Math.abs(totalFrames);
            const ff = abs % Math.round(fps);
            const ss = Math.floor(abs / Math.round(fps)) % 60;
            const mm = Math.floor(abs / (Math.round(fps) * 60)) % 60;
            const hh = Math.floor(abs / (Math.round(fps) * 3600));
            return `${sign}${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}:${String(ff).padStart(2, "0")}`;
          }
          if (lengthTimeDisplay) {
            return formatTicksAsMs(posTick, bpm, hiRes1536);
          }
          return eventPosition(posTick, scale, signatures);
        })()}
      </td>
      <td
        data-heading="Tick"
        className={insertMode ? "bg-notator-amber/10 px-2" : "px-2"}
        title={
          insertMode
            ? "Insert mode moves this and every later record"
            : undefined
        }
      >
        <CommitNumberInput
          width={76}
          min={FIRST_TICK}
          max={LAST_TICK}
          value={e.fileTick}
          disabled={!e.movable && !e.loopMarker}
          ariaLabel={`Event ${e.index} file tick`}
          onCommit={(value) =>
            edit({
              kind: "set",
              index: e.index,
              field: "fileTick",
              value,
            })
          }
        />
      </td>
      <td
        className={`event-kind whitespace-nowrap px-2 font-semibold ${e.commandValue != null ? "text-notator-amber" : e.note ? "text-notator-accent" : "text-notator-text"}`}
      >
        {learn ? (
          midiEditable(e) ? (
            <button
              type="button"
              aria-pressed={e.index === learningIndex}
              title="Set MIDI In target"
              onClick={() => actions.current?.arm(e)}
              className={
                "rounded px-1 py-1 underline decoration-dotted underline-offset-2" +
                (learningIndex === e.index
                  ? " bg-notator-cyan/20 text-notator-cyan"
                  : "")
              }
            >
              {e.kind}
            </button>
          ) : (
            e.kind
          )
        ) : fastSource(e) ? (
          <button
            type="button"
            className="underline decoration-dotted underline-offset-2"
            title="Fast Transform and Delete / Keep"
            data-fast-edit
            aria-pressed={focused}
            onClick={() => {
              actions.current?.fast(e.index);
            }}
          >
            {e.kind}
          </button>
        ) : (
          e.kind
        )}
      </td>
      {comments && e.comment && !learn ? (
        <td className="px-2" colSpan={4}>
          <button
            type="button"
            disabled={!allowComment}
            className="block max-w-[24em] truncate text-left text-notator-cyan underline decoration-dotted underline-offset-2"
            title={e.comment}
            onClick={() => actions.current?.comment(e)}
          >
            {e.comment}
          </button>
        </td>
      ) : (
        <EventFields
          event={e}
          partner={e.partner == null ? undefined : events[e.partner]}
          drumNames={drumNames}
          lengthTimeDisplay={lengthTimeDisplay}
          bpm={bpm}
          hiRes1536={hiRes1536}
          onEdit={edit}
        />
      )}
      <td className="event-actions-cell whitespace-nowrap px-2 text-right">
        {commentable(e) && (
          <button
            type="button"
            aria-label={`${e.comment ? "Edit" : "Add"} comment on event ${e.index}`}
            title={e.comment || "Add comment · Shift+Esc"}
            disabled={!allowComment}
            className={`rounded p-1.5 hover:enabled:text-notator-cyan disabled:opacity-25 ${e.comment ? "text-notator-cyan" : "text-notator-text-muted"}`}
            onClick={() => actions.current?.comment(e)}
          >
            <MessageSquarePlus size={13} />
          </button>
        )}
        <button
          type="button"
          title={
            !e.movable
              ? "Use the dedicated editor"
              : e.partner != null
                ? "Delete the note and its release"
                : "Delete event"
          }
          aria-label={`Delete event ${e.index}`}
          disabled={!e.movable}
          className="rounded p-1.5 text-notator-text-muted hover:enabled:text-notator-red disabled:opacity-25"
          onClick={() => edit({ kind: "delete", indices: [e.index] })}
        >
          <Trash2 size={13} />
        </button>
      </td>
    </tr>
  );
});
