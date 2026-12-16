"use client";

import { StepInputBar, type StepHost } from "@/components/tracks/StepInputBar";

import {
  useEffect,
  useLayoutEffect,
  useSyncExternalStore,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { fastKey, fastSummary, fastSource } from "@/lib/notator/fast-events";
import type { BeamPreview } from "./EventBeam";
import { EventComment, EventDisplay } from "./EventOptions";
import { EventRow, type EventRowCommands } from "./EventRow";
import { EventMatrix, type MatrixControl } from "./EventMatrix";
import { attack, matrixSnap } from "@/lib/notator/event-graphics";
import {
  EventTransport,
  cuePosition,
  eventTransportKey,
  type EventPlayback,
} from "./EventTransport";
import {
  eventGlobalOffset,
  eventSourceTick,
  eventQueues,
  catchRow,
  followEvent,
} from "@/lib/notator/event-playback";
import { FastEventBar } from "./FastEventBar";
import {
  MidiEntry,
  midiEditable,
  entryLabels,
  type MidiLearnHost,
} from "@/lib/notator/midi-entry";
import {
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
  Copy,
  Plus,
  Search,
  Trash2,
  Undo2,
} from "lucide-react";
import type {
  FastField,
  FastAction,
  EventEdit,
  EventInfo,
  MidiColumn,
  EventSnapshot,
  SignatureChange,
} from "@/lib/son-parser/types";
import {
  eventPosition,
  commentable,
  type EventFilter,
  afterTimingEdit,
  canTimeEvent,
  filterEvents,
  filters,
  FIRST_TICK,
  LAST_TICK,
  type Filter,
} from "@/lib/notator/event-list";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { CommitNumberInput } from "@/components/ui/CommitInput";
import { EventComposer } from "./EventFields";

interface EventListEditorProps {
  playback?: EventPlayback;
  stepHost?: StepHost;
  stepActive?: boolean;
  initialMatrix?: boolean;
  midiIn?: MidiLearnHost;
  trackName: string;
  drumNames?: string[];
  snapshot: EventSnapshot;
  signatures: SignatureChange[];
  cursor: number;
  onApply: (edit: EventEdit) => { snapshot: EventSnapshot; index: number };
  onReload: () => void;
  onHyper?: () => void;
  noteDisplay?: boolean;
  onToggleNoteDisplay?: () => void;
  chordAudition?: boolean;
  onToggleChordAudition?: () => void;
  barCycle?: boolean;
  onToggleBarCycle?: () => void;
  onUpdateBarCycleRange?: (fileTick: number) => void;
  midiOutAudition?: boolean;
  scoreSplitNode?: ReactNode;
  lengthTimeDisplay?: boolean;
  positionInFrames?: boolean;
  fps?: number;
  bpm?: number;
  hiRes1536?: boolean;
  onCommand?: (e: globalThis.KeyboardEvent) => boolean;
  onClose: () => void;
}

const PAGE = 100;
// Keep an overlapping window while following. Crossing a page boundary
// normally changes just one editable row instead of remounting a full page.
const CATCH_ROWS = 25;
const button =
  "notator-btn inline-flex items-center justify-center gap-1.5 rounded px-2 py-1 text-[11px] disabled:opacity-35";
const select =
  "min-h-7 rounded border border-notator-border bg-notator-bg px-2 py-1 text-[11px] text-notator-text";

const idle = () => () => {};
export function EventListEditor({
  playback,
  stepHost,
  stepActive,
  initialMatrix = false,
  midiIn,
  trackName,
  drumNames,
  snapshot,
  signatures,
  cursor,
  onApply,
  onReload,
  onHyper,
  noteDisplay = false,
  onToggleNoteDisplay,
  chordAudition = true,
  onToggleChordAudition,
  barCycle = false,
  onToggleBarCycle,
  onUpdateBarCycleRange,
  midiOutAudition = false,
  scoreSplitNode,
  lengthTimeDisplay = false,
  positionInFrames = false,
  fps = 25,
  bpm = 120,
  hiRes1536 = false,
  onCommand,
  onClose,
}: EventListEditorProps) {
  const { events, fileTickScale: scale } = snapshot;
  const [matrix, setMatrix] = useState(initialMatrix && !noteDisplay);
  const [graphic, setGraphic] = useState(true);
  const [tools, setTools] = useState<"filters" | "timing" | "fast" | null>(null);
  const [insertMode, setInsertMode] = useState(false);
  const [comments, setComments] = useState(true);
  const [comment, setComment] = useState<{
    event: EventInfo;
    revision: string;
  }>();
  const [options, setOptions] = useState(false);
  const [global, setGlobal] = useState(false);
  const globalView = global && !!playback?.timeline.arranged;
  const globalOffset = useSyncExternalStore(
    globalView ? playback.display.subscribe : idle,
    () =>
      globalView
        ? eventGlobalOffset(playback.timeline, playback.display.snapshot().song)
        : 0,
    () => 0,
  );
  const [releases, setReleases] = useState(false);
  const [beam, setBeam] = useState<BeamPreview>();
  const [grid, setGrid] = useState(snapshot.formatDivision ?? 16);
  const snap = grid ? (768 * scale) / grid : 1;
  const controls = useRef<MatrixControl>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<EventFilter>("All");
  const [channel, setChannel] = useState(-1);
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const [deleting, setDeleting] = useState(false);
  const [delta, setDelta] = useState(192 * scale);
  const [inserting, setInserting] = useState(false);
  const [error, setError] = useState("");
  const [learning, setLearning] = useState(false);
  const [cursorEntry, setCursorEntry] = useState<{
    entry: MidiEntry;
    revision: string;
    captured?: boolean;
  } | null>(null);
  // Leaving input edit mode must never re-arm the old event on Stop.
  if (learning && !midiIn) {
    setLearning(false);
    setCursorEntry(null);
  }
  const learn = learning && !!midiIn && !inserting;
  const entry = learn ? cursorEntry?.entry : undefined;
  const [following, setFollowing] = useState(!!playback?.playing);
  const [copyField, setCopyField] = useState<FastField>("data1");
  const [review, setReview] = useState<"delete" | "keep" | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLTableSectionElement>(null);
  const shown = useMemo(
    () =>
      filterEvents(
        events,
        filter,
        query,
        channel,
        scale,
        signatures,
        drumNames,
        globalOffset,
      ).filter((e) => releases || !e.note || attack(e) || e.partner == null),
    [
      events,
      filter,
      query,
      channel,
      scale,
      signatures,
      drumNames,
      releases,
      globalOffset,
    ],
  );
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const positions = useMemo(
    () => eventQueues(shown, snapshot),
    [shown, snapshot],
  );
  const [opening] = useState(() =>
    playback
      ? followEvent(
          playback.timeline,
          playback.display.snapshot().song,
          positions,
        )
      : catchRow(positions.initial, cursor * scale),
  );
  const [page, setPage] = useState(() =>
    Math.max(0, Math.floor(opening / PAGE)),
  );
  const [manual, setManual] = useState(
    () => shown[Math.max(0, opening)]?.index ?? -1,
  );
  const activeCatch =
    following &&
    !!playback &&
    !learn &&
    !inserting &&
    !stepActive &&
    !selected.size;
  const followed = useSyncExternalStore(
    activeCatch ? playback.display.subscribe : idle,
    () =>
      activeCatch
        ? followEvent(
            playback.timeline,
            playback.display.snapshot().song,
            positions,
          )
        : -1,
    () => -1,
  );
  const current =
    followed >= 0 ? Math.floor(followed / PAGE) : Math.min(page, pages - 1);
  const focus = followed >= 0 ? shown[followed].index : manual;
  function setFocus(index: number) {
    setFollowing(false);
    if (activeCatch) {
      const pos =
        index === focus ? followed : shown.findIndex((e) => e.index === index);
      setPage(pos < 0 ? current : Math.floor(pos / PAGE));
    }
    setManual(index);
  }
  function freeze() {
    if (activeCatch) setFocus(focus);
  }
  const firstRow =
    followed < 0
      ? current * PAGE
      : Math.max(
          0,
          Math.min(
            followed - Math.floor(CATCH_ROWS / 2),
            shown.length - CATCH_ROWS,
          ),
        );
  const count = followed < 0 ? PAGE : CATCH_ROWS;
  const rows = useMemo(
    () => shown.slice(firstRow, firstRow + count),
    [shown, firstRow, count],
  );
  const anchor = useRef<{ element: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    const container = list.current;
    if (!container) return;
    const previous = anchor.current;
    anchor.current = null;
    if (previous && previous.element.isConnected) {
      // Freezing expands the window. Keep the clicked field under the mouse.
      container.scrollTop +=
        previous.element.getBoundingClientRect().top - previous.top;
      return;
    }
    const row =
      followed >= 0
        ? followed - firstRow
        : rows.findIndex((e) => e.index === focus);
    if (row < 0) return;
    const element = body.current?.rows.item(row);
    if (element) {
      const top =
        element.getBoundingClientRect().top -
        container.getBoundingClientRect().top;
      if (top < 36 || top + element.offsetHeight > container.clientHeight)
        container.scrollTop += top - container.clientHeight / 2;
    }
  }, [followed, firstRow, focus, rows, matrix]);
  const movable = rows.filter((e) => e.movable);
  const all = !!movable.length && movable.every((e) => selected.has(e.index));
  const selection = Array.from(selected);
  const startTick = selection.length
    ? events[selection[0]]?.fileTick
    : events[focus]?.fileTick;
  const toggle = (indices: number[], include: boolean) => {
    freeze();
    setReview(null);
    setDeleting(false);
    const next = new Set(selected);
    for (const i of indices)
      if (include) next.add(i);
      else next.delete(i);
    setSelected(next);
  };
  const jump = (n = 0) => {
    setCursorEntry(null);
    setFocus(-1);
    setReview(null);
    setPage(n);
    if (list.current) list.current.scrollTop = 0;
  };
  const reset = () => {
    setDeleting(false);
    setSelected(new Set());
    setFocus(-1);
    jump();
  };
  const clearFilters = () => {
    setQuery("");
    setFilter("All");
    setChannel(-1);
    reset();
  };
  function edit(input: EventEdit) {
    const command: EventEdit =
      insertMode && input.kind === "set" && input.field === "fileTick"
        ? { kind: "ripple", index: input.index, value: input.value }
        : input;
    setReview(null);
    if (command.kind !== "midiInput") setCursorEntry(null);
    try {
      const { snapshot: next, index } = onApply(command);
      setError("");
      if (
        snapshot.revision === next.revision &&
        command.kind !== "fast" &&
        command.kind !== "quantize"
      )
        return;
      setSelected(new Set());
      setDeleting(false);
      setFocus(index);
      const moved =
        command.kind === "ripple" ||
        command.kind === "matrix" ||
        command.kind === "atariStamp" ||
        command.kind === "quickInsert" ||
        command.kind === "quantize" ||
        command.kind === "fast" ||
        command.kind === "shift" ||
        command.kind === "insert" ||
        (command.kind === "set" && command.field === "fileTick");
      if (index >= 0 && moved) {
        const filtered = filterEvents(
          next.events,
          filter,
          query,
          channel,
          scale,
          signatures,
          drumNames,
          globalOffset,
        ).filter((e) => releases || !e.note || attack(e) || e.partner == null);
        const target = next.events[index];
        const destination =
          command.kind === "quantize"
            ? afterTimingEdit(filtered, index)
            : !releases &&
                target?.note &&
                !attack(target) &&
                target.partner != null
              ? target.partner
              : index;
        const pos = filtered.findIndex((e) => e.index === destination);
        if (destination < 0) {
          jump();
          return;
        }
        if (pos < 0) clearFilters();
        setFocus(destination);
        const rowNumber =
          pos >= 0
            ? pos
            : next.events
                .slice(0, destination)
                .filter(
                  (e) => releases || !e.note || attack(e) || e.partner == null,
                ).length;
        setPage(Math.floor(rowNumber / PAGE));
        requestAnimationFrame(() => {
          const row = list.current?.querySelector<HTMLElement>(
            `[data-event="${destination}"]`,
          );
          row?.scrollIntoView({ block: "nearest" });
          if (
            command.kind === "fast" &&
            command.action === "next" &&
            (list.current?.contains(document.activeElement) ||
              document.activeElement === document.body)
          ) {
            row
              ?.querySelector<HTMLButtonElement>("button[data-fast-edit]")
              ?.focus({ preventScroll: true });
          }
        });
      }
      return next.revision;
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "The edit could not be applied.",
      );
    }
  }
  function arm(event: EventInfo, column: MidiColumn = "both") {
    if (!midiEditable(event)) return;
    const field = [12, 13].includes(event.status) ? "both" : column;
    setFocus(event.index);
    setCursorEntry({
      entry: new MidiEntry(event, field),
      revision: snapshot.revision,
    });
  }
  const fastEvent = events[focus];
  const info = useMemo(
    () =>
      !activeCatch && fastSource(fastEvent)
        ? fastSummary(fastEvent, events)
        : null,
    [fastEvent, events, activeCatch],
  );
  const fastVisible =
    !learn &&
    !inserting &&
    !selection.length &&
    !!info &&
    rows.includes(fastEvent);
  const field: FastField = info?.fields[copyField] ? copyField : "data1";
  function runFast(action: FastAction, button = false) {
    if (!info || !fastVisible) return;
    if (action === "delete" || action === "keep") {
      if (
        action === "keep" &&
        (!info.group || !info.others || info.protectedCommands)
      )
        return;
      if (!button || review !== action) {
        setTools("fast");
        setReview(action);
        return;
      }
    } else if (!info.fields[field] || !info.following) return;
    edit({ kind: "fast", field, index: focus, action });
  }
  const focused = rows.includes(events[focus]) ? events[focus] : undefined;
  useEffect(() => {
    if (barCycle && focused) {
      onUpdateBarCycleRange?.(focused.fileTick);
    }
  }, [barCycle, focused, onUpdateBarCycleRange]);
  function auditionEvent(ev: EventInfo | undefined) {
    if (!midiOutAudition || !ev || !stepHost || stepHost.blocked) return;
    if (!(ev.status === 9 && ev.data2 > 0)) return;
    if (!chordAudition) {
      stepHost.audition(ev.data1, ev.data2);
      return;
    }
    for (const row of events) {
      if (row.fileTick === ev.fileTick && row.status === 9 && row.data2 > 0) {
        stepHost.audition(row.data1, row.data2);
      }
    }
  }
  function locate(index: number) {
    const pos = shown.findIndex((e) => e.index === index);
    if (pos < 0) return;
    setReview(null);
    setFocus(index);
    auditionEvent(events[index]);
    setPage(Math.floor(pos / PAGE));
    requestAnimationFrame(() =>
      list.current
        ?.querySelector('[data-event="' + index + '"]')
        ?.scrollIntoView({ block: "nearest" }),
    );
  }
  const singleEdit = !learn && !inserting && !stepActive && !selection.length;
  const canTime = singleEdit && canTimeEvent(focused);
  const canPickup =
    !!playback && singleEdit && (focused?.movable || focused?.loopMarker);
  function pickup() {
    if (!canPickup || !focused) return;
    const value = eventSourceTick(
      playback.timeline,
      playback.display.snapshot().song,
    );
    if (value == null) {
      setError("Move the playhead into this pattern to pick up its clock.");
      return;
    }
    edit({
      kind: "set",
      index: focused.index,
      field: "fileTick",
      value: Math.round(value),
    });
  }
  function openComment(event?: EventInfo) {
    if (!event || !singleEdit || !commentable(event)) return;
    setReview(null);
    setFocus(event.index);
    setComment({ event, revision: snapshot.revision });
  }
  function quantize(restore: boolean) {
    if (!canTime || (!grid && !restore)) return;
    edit({ kind: "quantize", index: focus, division: grid, restore });
  }
  function markForDelete() {
    if (!focused?.movable || (selection.length && !deleting)) return;
    setSelected(new Set([...selected, focus]));
    setDeleting(true);
    list.current?.focus({ preventScroll: true });
    const next = shown.find(
      (row) =>
        row.index > focus &&
        row.movable &&
        !selected.has(row.index) &&
        row.index !== focused.partner,
    );
    if (next) locate(next.index);
  }
  function act(action: NonNullable<ReturnType<typeof eventTransportKey>>) {
    if (!playback || learn || inserting || stepActive) return;
    if (action === "catch") {
      if (activeCatch) freeze();
      else if (!selected.size) setFollowing(true);
      return;
    }
    if (action === "solo") return playback.toggleSolo();
    if (action === "mute") return playback.toggleMute();
    if (action === "stop") return playback.stop();
    if (playback.blocked && !(action === "cont" && playback.playing)) return;
    if (action === "arrange") return playback.arrange?.toggle();
    if (action === "start") {
      setFollowing(true);
      return playback.start();
    }
    if (action === "cont" || playback.playing) {
      if (!playback.playing) setFollowing(true);
      return playback.cont();
    }
    const tick = cuePosition(playback, focused);
    if (tick != null && playback.cue(tick, false)) setFollowing(true);
  }
  function shortcut(e: KeyboardEvent<HTMLDialogElement>) {
    if (
      e.defaultPrevented ||
      e.nativeEvent.isComposing ||
      stepActive ||
      !(e.target instanceof Element)
    )
      return;
    if (e.target.closest("input,select,textarea,[contenteditable]")) return;
    if (!learn && !inserting && !review && !deleting && !selection.length &&
        onCommand?.(e.nativeEvent)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (!e.altKey) {
      const mod = e.metaKey || e.ctrlKey;
      const single = !mod && !e.shiftKey && !e.repeat;
      const up = e.code === "ArrowUp";
      if (!mod && !learn && !inserting && controls.current?.navigate(e.code, e.shiftKey)) {
        e.preventDefault();
        return;
      }
      const transport =
        single && playback && !learn && !inserting && eventTransportKey(e.code);
      if (transport) act(transport);
      else if (single && e.code === "NumpadDivide" && canPickup) pickup();
      else if (!mod && e.shiftKey && !e.repeat && e.code === "Escape")
        openComment(focused);
      else if (
        !mod &&
        e.shiftKey &&
        !e.repeat &&
        e.code === "KeyI" &&
        !learn &&
        !inserting
      )
        setInsertMode(!insertMode);
      else if (!mod && e.shiftKey && !e.repeat && e.code === "KeyC" && !matrix)
        setComments(!comments);
      else if (single && e.code === "KeyE") onClose();
      else if (single && e.code === "KeyJ" && onHyper) onHyper();
      else if (single && e.code === "KeyK" && !learn && !inserting) {
        if (!matrix && noteDisplay) onToggleNoteDisplay?.();
        setMatrix(!matrix);
      } else if (single && e.code === "KeyN" && !learn && !inserting && onToggleNoteDisplay) {
        if (!noteDisplay && matrix) setMatrix(false);
        onToggleNoteDisplay();
      } else if (single && e.code === "KeyG") setGraphic(!graphic);
      else if (!mod && !e.repeat && e.code === "KeyQ" && singleEdit)
        quantize(e.shiftKey);
      else if (!mod && !e.repeat && e.code === "Insert" && singleEdit) {
        if (focused || !events.length)
          edit({
            kind: "quickInsert",
            index: focused?.index,
            note: e.shiftKey,
          });
      } else if (single && e.code === "Delete" && !inserting && !learn)
        markForDelete();
      else if (
        single &&
        e.code === "Space" &&
        deleting &&
        selection.length &&
        e.target === list.current
      )
        edit({ kind: "delete", indices: selection });
      else if (!mod && e.code === "KeyZ" && controls.current)
        controls.current.zoom(e.shiftKey ? 1 : -1);
      else if (!mod && e.code === "KeyC" && controls.current)
        controls.current.scroll(1, e.shiftKey);
      else if (mod && e.code === "KeyZ" && !e.repeat) {
        if (snapshot.canUndo) edit({ kind: "undo" });
      } else if (mod && e.code === "Home" && shown.length)
        locate(shown[e.shiftKey ? shown.length - 1 : 0].index);
      else if (
        !mod &&
        (up || e.code === "ArrowDown") &&
        shown.length &&
        !learn
      ) {
        const currentRow = shown.findIndex((item) => item.index === focus);
        const next =
          currentRow === -1
            ? current * PAGE
            : currentRow + (up ? -1 : 1) * (e.shiftKey ? PAGE : 1);
        locate(shown[Math.max(0, Math.min(shown.length - 1, next))].index);
      } else return fastShortcut(e);
      e.preventDefault();
      return;
    }
    fastShortcut(e);
  }
  function fastShortcut(e: KeyboardEvent<HTMLDialogElement>) {
    if (
      !fastVisible ||
      e.defaultPrevented ||
      e.nativeEvent.isComposing ||
      !(e.target instanceof HTMLElement)
    )
      return;
    const action = fastKey(e);
    if (!action || e.target.closest("select,textarea,[contenteditable]"))
      return;
    if (
      e.target instanceof HTMLInputElement &&
      (e.target.type !== "number" ||
        action === "delete" ||
        action === "keep" ||
        e.target.value !== e.target.defaultValue)
    )
      return;
    e.stopPropagation();
    e.preventDefault();
    runFast(action);
  }
  function chooseCell(event: EventInfo, target: EventTarget) {
    if (
      !(target instanceof HTMLElement) ||
      target.closest("button,input[type=checkbox]")
    )
      return;
    const column =
      target.closest<HTMLElement>("[data-midi-entry]")?.dataset.midiEntry;
    if (!learn) {
      const value = target.closest<HTMLElement>("[data-fast]")?.dataset.fast;
      setFocus(event.index);
      auditionEvent(event);
      setReview(null);
      setCopyField(
        column === "data2"
          ? "data2"
          : value === "length" || value === "channel"
            ? value
            : "data1",
      );
      return;
    }
    if (!midiEditable(event)) setCursorEntry(null);
    else arm(event, column === "data1" || column === "data2" ? column : "both");
  }
  const commands = useRef<EventRowCommands | null>(null);
  useLayoutEffect(() => {
    commands.current = {
      edit,
      comment: openComment,
      arm,
      toggle,
      chooseCell,
      fast(index) {
        setTools("fast");
        setReview(null);
        setFocus(index);
        setCopyField("data1");
      },
    };
  });
  const active =
    entry &&
    cursorEntry?.revision === snapshot.revision &&
    !cursorEntry.captured &&
    rows.some((e) => e.index === entry.event.index) &&
    !error &&
    midiIn?.connected;
  const nextIndex = entry
    ? shown.findIndex((e) => e.index > entry.event.index && midiEditable(e))
    : -1;
  const match =
    events[focus] && rows.includes(events[focus]) && midiEditable(events[focus])
      ? events[focus]
      : rows.find(midiEditable);
  useLayoutEffect(() => {
    if (!learn || !midiIn) return;
    midiIn.connect((bytes) => {
      // Keep the same latch across re-renders, even for several messages
      // arriving before React has committed the result of the first one.
      if (!active || !entry) return;
      const cmd = entry.take(bytes);
      if (!cmd) return;
      setCursorEntry({ entry, revision: snapshot.revision, captured: true });
      edit(cmd);
    });
    return () => midiIn.connect(null);
  });

  return (
    <NativeDialog
      open
      onClose={onClose}
      title={`Events · ${trackName}`}
      subtitle={`${events.length.toLocaleString()} events · ${192 * scale} ticks per quarter`}
      onKeyDown={shortcut}
      widthClass={graphic || matrix || noteDisplay ? "w-[1180px]" : "w-[1000px]"}
      bodyClassName="event-body p-0 flex flex-col"
      id="event-list-dialog"
      closeButtonId="event-list-close"
      footer={
        <>
          {learn && (
            <div className="flex w-full flex-wrap items-center gap-2 text-[11px] text-notator-text-muted">
              <span className="mr-auto" role="status">
                {!midiIn.connected
                  ? "Select a connected MIDI input in MIDI settings."
                  : !entry
                    ? "Choose an event or its value field."
                    : active
                      ? "Listening for " +
                        entry.event.kind +
                        " · event " +
                        entry.event.index
                      : cursorEntry?.captured
                        ? "Captured · event " + entry.event.index
                        : "Select the target again."}
              </span>
              {entry && (
                <>
                  <select
                    aria-label="MIDI In destination"
                    value={entry.column}
                    className={select}
                    onChange={(e) =>
                      arm(
                        events[entry.event.index],
                        e.target.value as MidiColumn,
                      )
                    }
                  >
                    {entryLabels(entry.event).map((v, i) => (
                      <option key={i} value={["both", "data1", "data2"][i]}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!!active || !events[entry.event.index]}
                    className={button}
                    onClick={() => arm(events[entry.event.index], entry.column)}
                  >
                    Listen again
                  </button>
                  <button
                    type="button"
                    disabled={nextIndex < 0}
                    className={button}
                    onClick={() => {
                      const event = shown[nextIndex];
                      setPage(Math.floor(nextIndex / PAGE));
                      arm(event, entry.column);
                      requestAnimationFrame(() =>
                        list.current
                          ?.querySelector('[data-event="' + event.index + '"]')
                          ?.scrollIntoView({ block: "nearest" }),
                      );
                    }}
                  >
                    Next event
                  </button>
                </>
              )}
            </div>
          )}
          {stepHost && !inserting && !learn && (
            <StepInputBar
              host={{
                ...stepHost,
                update: (state, note) => {
                  if (note) {
                    setSelected(new Set());
                    setFocus(-1);
                  }
                  stepHost.update(state, note);
                },
              }}
              tick={startTick}
              compact
            />
          )}
          {inserting && (
            <EventComposer
              scale={scale}
              at={Math.min(LAST_TICK, startTick ?? Math.round(cursor * scale))}
              signatures={signatures}
              onEdit={edit}
            />
          )}
          <div className="event-actions flex w-full flex-wrap items-center gap-2">
            {midiIn && !inserting && (
              <button
                type="button"
                className={
                  button +
                  (learn ? " border-notator-cyan text-notator-cyan" : "")
                }
                aria-pressed={learn}
                title="Capture one matching MIDI message in an event or its selected field"
                onClick={() => {
                  setReview(null);
                  freeze();
                  setLearning(!learn);
                  setCursorEntry(null);
                  if (!learn && match) arm(match);
                }}
              >
                MIDI In
              </button>
            )}
            <button
              type="button"
              className={button + " border-notator-accent text-notator-accent"}
              aria-expanded={inserting}
              title="Open the composer. Insert adds CC 1 and Shift+Insert adds a note at the cursor."
              onClick={() => {
                setReview(null);
                setLearning(false);
                setCursorEntry(null);
                freeze();
                setInserting(!inserting);
              }}
            >
              <Plus size={14} />
              {inserting ? "Hide insert" : "Insert event"}
            </button>
            <button
              type="button"
              className={button}
              onClick={() => edit({ kind: "undo" })}
              disabled={!snapshot.canUndo}
              title="Swap this track with Notator Undo"
            >
              <Undo2 size={14} />
              Undo / Redo
            </button>
            {onHyper && (
              <button
                type="button"
                className={button}
                onClick={onHyper}
                aria-keyshortcuts="J"
              >
                Hyper Edit · J
              </button>
            )}
            <span className="hidden text-[10px] text-notator-text-muted lg:inline">
              Tick 0 starts bar 1. Moving a note keeps its length.
            </span>
            <button
              type="button"
              className={button + " ml-auto"}
              onClick={onClose}
            >
              Done
            </button>
          </div>
        </>
      }
    >
      <div className="event-tools" data-panel={tools}>
      <div className="event-header flex shrink-0 flex-wrap items-center gap-2 border-b border-notator-border bg-notator-surface/60 px-3 py-2">
        <button
          type="button"
          data-dialog-focus
          className={
            button +
            " aria-pressed:border-notator-cyan aria-pressed:text-notator-cyan"
          }
          onClick={() => {
            if (!matrix && noteDisplay) onToggleNoteDisplay?.();
            setMatrix(!matrix);
          }}
          aria-pressed={matrix}
          aria-keyshortcuts="K"
          disabled={learn || inserting}
        >
          <span className="matrix-label">Matrix</span>
          <span className="event-return">← Events</span>
          <span className="event-key"> · K</span>
        </button>
        {onToggleNoteDisplay && (
          <button
            type="button"
            className={
              button +
              " aria-pressed:border-notator-cyan aria-pressed:text-notator-cyan"
            }
            onClick={() => {
              if (!noteDisplay && matrix) setMatrix(false);
              onToggleNoteDisplay();
            }}
            aria-pressed={noteDisplay && !matrix}
            aria-keyshortcuts="N"
            disabled={learn || inserting}
            title="Toggle Score / NOTE Display split pane (CR3 0xa2, N)"
          >
            Note · N
          </button>
        )}
        {onToggleChordAudition && (
          <button
            type="button"
            className={
              button +
              " aria-pressed:border-notator-amber aria-pressed:text-notator-amber"
            }
            onClick={onToggleChordAudition}
            aria-pressed={chordAudition}
            title="Audition all notes at the same tick together (Edit -> Chord, CR3 0xaa)"
          >
            Chord
          </button>
        )}
        {onToggleBarCycle && (
          <button
            type="button"
            className={
              button +
              " aria-pressed:border-notator-green aria-pressed:text-notator-green"
            }
            onClick={onToggleBarCycle}
            aria-pressed={barCycle}
            title="Cycle playback over the cursor bar (Edit -> Bar Cycle, CR3 0xae)"
          >
            Bar Cycle
          </button>
        )}
        <button
          type="button"
          className={
            button +
            " aria-pressed:border-notator-cyan aria-pressed:text-notator-cyan"
          }
          onClick={() => setGraphic(!graphic)}
          aria-pressed={graphic}
          aria-keyshortcuts="G"
        >
          <span className="graphic-label">Graphic</span><span className="event-key"> · G</span>
        </button>
        <button type="button" className={button + " event-toggle"}
          aria-expanded={tools === "filters"} onClick={() => setTools(tools === "filters" ? null : "filters")}>
          Filters{query || filter !== "All" || channel >= 0 ? " •" : ""}
        </button>
        {!learn && !inserting && <button type="button" className={button + " event-toggle"}
          aria-expanded={tools === "timing" || tools === "fast"} onClick={() => setTools(tools === "timing" || tools === "fast" ? null : "timing")}>
          Tools
        </button>}
        <div className="event-filters">
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={releases}
            onChange={(e) => {
              setReleases(e.target.checked);
              if (typeof filter !== "string") {
                const next = new Set(filter);
                if (e.target.checked) next.add("Note off");
                else next.delete("Note off");
                setFilter(next.size ? next : "All");
              }
              reset();
            }}
          />
          Note offs
        </label>
        <label className="relative min-w-32 flex-1">
          <Search
            size={13}
            className="pointer-events-none absolute top-2 left-2 text-notator-text-muted"
          />
          <input
            type="search"
            aria-label="Search events"
            className={select + " w-full pl-7"}
            placeholder="Find events or text"
            value={query}
            onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => {
              setQuery(e.target.value);
              reset();
            }}
          />
        </label>
        <select
          aria-label="Event type filter"
          className={select}
          value={typeof filter === "string" ? filter : "custom"}
          onChange={(e) => {
            setFilter(e.target.value as Filter);
            reset();
          }}
        >
          {typeof filter !== "string" && <option value="custom">Custom</option>}
          {filters.map((f) => (
            <option key={f} value={f}>
              {f === "All" ? "All events" : f}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by source channel"
          className={select}
          value={channel}
          onChange={(e) => {
            setChannel(Number(e.target.value));
            reset();
          }}
        >
          <option value={-1}>All channels</option>
          {Array.from({ length: 16 }, (_, i) => (
            <option key={i} value={i}>
              Ch {i + 1}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={button}
          onClick={() => {
            freeze();
            setOptions(true);
          }}
          title="Display individual MIDI types, comments and positions"
          aria-haspopup="dialog"
        >
          <SlidersHorizontal size={13} />
          Display
        </button>
        </div>
        <span className="event-summary tabular-nums text-notator-text-dim">
          {shown.length.toLocaleString()} shown
        </span>
        {pages > 1 && (
          <div className="event-pages flex items-center gap-1">
            <button
              type="button"
              aria-label="Previous page"
              className={button}
              disabled={!current}
              onClick={() => jump(current - 1)}
            >
              <ChevronLeft size={14} />
            </button>
            <span className="tabular-nums">
              {current + 1} / {pages}
            </span>
            <button
              type="button"
              aria-label="Next page"
              className={button}
              disabled={current + 1 >= pages}
              onClick={() => jump(current + 1)}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        )}
      </div>
      {!learn && !inserting && (
        <div className="event-timing flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-notator-border bg-notator-surface px-3 py-1.5 text-[11px] whitespace-nowrap">
          <label className="flex items-center gap-1.5">
            Snap
            <select
              className={select}
              value={grid}
              title="Initial snap follows the song’s display format"
              onChange={(e) => setGrid(Number(e.target.value))}
            >
              <option value={0}>Off</option>
              {matrixSnap.map((n) => (
                <option key={n} value={n}>
                  1/{n}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={button}
            aria-keyshortcuts="Q"
            disabled={!canTime || !grid}
            onClick={() => quantize(false)}
            title="Snap this event from its recorded position and advance"
          >
            Quantize · Q
          </button>
          <button
            type="button"
            className={button}
            aria-keyshortcuts="Shift+Q"
            disabled={!canTime}
            onClick={() => quantize(true)}
            title="Restore the timing stored in this event. Use Undo for an exact reversal."
          >
            Dequant · ⇧Q
          </button>
          <button
            type="button"
            className={
              button +
              " aria-pressed:border-notator-amber aria-pressed:bg-notator-amber/10 aria-pressed:text-notator-amber"
            }
            aria-keyshortcuts="Shift+I"
            aria-pressed={insertMode}
            disabled={stepActive}
            onClick={() => setInsertMode(!insertMode)}
            title="Move every later event with this one when changing its file tick, dragging its timing bar or using Pickup Clock. Shift+I"
          >
            Insert mode
          </button>
          {playback && (
            <button
              type="button"
              className={button}
              disabled={!canPickup}
              onClick={pickup}
              title="Move this event to the current playhead · Numpad /"
            >
              Pickup clock
            </button>
          )}
          <span className="event-source-position text-notator-text-muted ml-1 hidden text-[10px] tabular-nums xl:inline">
            {focused
              ? eventPosition(
                  focused.fileTick + globalOffset,
                  scale,
                  signatures,
                )
              : "Select an event"}
          </span>
          {playback && !stepActive && (
            <EventTransport
              playback={playback}
              signatures={signatures}
              focused={focused}
              visible={shown}
              catching={activeCatch}
              locate={locate}
              act={act}
              follow={() => setFollowing(true)}
            />
          )}
        </div>
      )}
      {!learn && !inserting && !selection.length && (
        <div className="event-fast flex h-11 shrink-0 items-center overflow-x-auto border-b border-notator-border bg-notator-panel px-3 text-[11px] whitespace-nowrap text-notator-text-muted">
          {beam?.revision === snapshot.revision ? (
            <span className="text-notator-cyan">{beam.title}</span>
          ) : activeCatch ? (
            <span>
              {followed < 0
                ? "Waiting for this track."
                : "Following the track."}{" "}
              Click an event or use the arrows to pause Catch. L resumes.
            </span>
          ) : fastVisible && info ? (
            <FastEventBar
              source={fastEvent}
              summary={info}
              field={field}
              choose={setCopyField}
              run={(a) => runFast(a, true)}
              review={review}
              cancel={() => setReview(null)}
            />
          ) : (
            <span>
              Choose a value for fast editing. <kbd>T</kbd> copies to the next
              event of that type, <kbd>Shift+T</kbd> to all following. Filters
              only change the view.
            </span>
          )}
        </div>
      )}
      </div>
      {selection.length > 0 && (
        <div className="event-selection flex flex-wrap items-center gap-2 border-b border-notator-border bg-notator-accent/5 px-3 py-2">
          <span className="font-semibold text-notator-accent">
            {selection.length} {deleting ? "marked for deletion" : "selected"}
          </span>
          <label>
            Shift{" "}
            <CommitNumberInput
              value={delta}
              min={FIRST_TICK - LAST_TICK}
              max={LAST_TICK - FIRST_TICK}
              width={76}
              ariaLabel="Shift by file ticks"
              onCommit={setDelta}
            />{" "}
            ticks
          </label>
          <button
            type="button"
            className={button}
            disabled={!delta}
            onClick={() =>
              edit({ kind: "shift", copy: false, delta, indices: selection })
            }
          >
            Move
          </button>
          <button
            type="button"
            className={button}
            onClick={() =>
              edit({ kind: "shift", copy: true, delta, indices: selection })
            }
          >
            <Copy size={12} />
            Copy
          </button>
          <button
            type="button"
            className={button + " text-notator-red"}
            onClick={() => edit({ kind: "delete", indices: selection })}
          >
            <Trash2 size={12} />
            Delete
          </button>
          <span className="text-[10px] text-notator-text-dim">
            {deleting
              ? "Space deletes the marked events. Clear cancels."
              : "Paired notes include both ends."}
          </span>
          <button
            type="button"
            className={button + " ml-auto"}
            onClick={() => {
              setDeleting(false);
              setSelected(new Set());
            }}
          >
            Clear
          </button>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 border-b border-notator-border px-3 py-2 text-notator-red"
        >
          {error}
          <button
            type="button"
            className={button}
            onClick={() => {
              onReload();
              setError("");
              reset();
            }}
          >
            Reload events
          </button>
        </div>
      )}
      <div
        className={`event-scroll min-h-28 flex-1 overflow-auto overscroll-contain ${(matrix || noteDisplay) && !learn && !inserting ? "max-h-[32dvh]" : "max-h-[58dvh]"}`}
        ref={list}
        onPointerDownCapture={(event) => {
          if (!activeCatch || !(event.target instanceof Element)) return;
          const row = event.target.closest<HTMLElement>("tr[data-event]");
          if (row) {
            anchor.current = {
              element: row,
              top: row.getBoundingClientRect().top,
            };
            setFocus(Number(row.dataset.event));
          } else freeze();
        }}
        tabIndex={-1}
      >
        <table
          className={`w-full text-left text-[11px] tabular-nums ${graphic ? "min-w-[936px]" : "min-w-[765px]"}`}
          id="event-list-table"
        >
          <thead className="sticky top-0 z-10 bg-notator-surface text-[10px] text-notator-text-dim">
            <tr>
              <th className="w-7 px-2 py-2">
                <span className="event-count">{shown.length.toLocaleString()} shown</span>
                <input
                  type="checkbox"
                  aria-label={
                    activeCatch
                      ? "Select visible editable events"
                      : "Select editable events on this page"
                  }
                  checked={all}
                  disabled={!movable.length}
                  onChange={(e) =>
                    toggle(
                      movable.map((v) => v.index),
                      e.target.checked,
                    )
                  }
                />
              </th>
              {graphic && (
                <th className="w-40 px-1 py-2 font-medium">Within bar</th>
              )}
              {[
                globalView ? "Song position" : "Position",
                insertMode ? "Tick → all" : "File tick",
                "Event",
                "Ch",
                "Key / No.",
                "Value",
                "Details",
                "",
              ].map((h, i) => (
                <th key={i} className="px-2 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody ref={body}>
            {rows.map((e) => (
              <EventRow
                key={e.index}
                actions={commands}
                event={e}
                snapshot={snapshot}
                signatures={signatures}
                drumNames={drumNames}
                focused={focus === e.index}
                selected={selected.has(e.index)}
                graphic={graphic}
                comments={comments}
                allowComment={singleEdit}
                globalOffset={globalOffset}
                insertMode={insertMode}
                snap={snap}
                learn={learn}
                learningIndex={entry?.event.index}
                beam={beam}
                setBeam={setBeam}
                lengthTimeDisplay={lengthTimeDisplay}
                positionInFrames={positionInFrames}
                fps={fps}
                bpm={bpm}
                hiRes1536={hiRes1536}
              />
            ))}
            {!rows.length && (
              <tr>
                <td
                  colSpan={graphic ? 10 : 9}
                  className="px-3 py-8 text-center text-notator-text-dim"
                >
                  {events.length ? (
                    <>
                      No matching events.{" "}
                      <button
                        type="button"
                        className="text-notator-accent underline"
                        onClick={clearFilters}
                      >
                        Reset filters
                      </button>
                    </>
                  ) : (
                    "No events yet. Choose Insert event to begin."
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {matrix && !learn && !inserting && (
        <EventMatrix
          ref={controls}
          snapshot={snapshot}
          shown={shown}
          signatures={signatures}
          focus={focus}
          cursor={cursor}
          playback={playback}
          freeze={freeze}
          snap={snap}
          channel={channel}
          drumNames={drumNames}
          lengthTimeDisplay={lengthTimeDisplay}
          bpm={bpm}
          hiRes1536={hiRes1536}
          select={locate}
          audition={
            stepHost && !stepHost.blocked ? stepHost.audition : undefined
          }
          edit={edit}
        />
      )}
      {noteDisplay && !matrix && !learn && !inserting && scoreSplitNode && (
        <section
          className="event-note-split max-h-[34dvh] shrink-0 overflow-auto border-t border-notator-border-bright bg-notator-bg p-2"
          aria-label="NOTE Display score split"
        >
          {scoreSplitNode}
        </section>
      )}
      {comment && (
        <EventComment
          event={comment.event}
          position={eventPosition(
            comment.event.fileTick + globalOffset,
            scale,
            signatures,
          )}
          close={() => setComment(undefined)}
          save={(text) => {
            if (snapshot.revision !== comment.revision)
              throw new Error(
                "This event has changed. Reopen it to edit its comment.",
              );
            const { index } = comment.event;
            onApply({ kind: "comment", index, text });
            setError("");
            setComments(true);
            setComment(undefined);
            setFocus(index);
          }}
        />
      )}
      {options && (
        <EventDisplay
          events={events}
          arranged={!!playback?.timeline.arranged}
          value={{ global, filter, comments, releases }}
          close={() => setOptions(false)}
          save={(next) => {
            setFilter(next.filter);
            setReleases(next.releases);
            setComments(next.comments);
            setGlobal(next.global);
            setOptions(false);
            if (releases !== next.releases || filter !== next.filter) reset();
          }}
        />
      )}
    </NativeDialog>
  );
}
