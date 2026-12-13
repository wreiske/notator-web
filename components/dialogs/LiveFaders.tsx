"use client";

import { quantizeNames } from "@/lib/notator/timing";
import { sourceIndex } from "@/lib/midi/source";
import {
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type Ref,
} from "react";
import {
  Play,
  Pause,
  SkipBack,
  Square,
  Circle,
  Undo2,
  Link2Off,
  Copy,
  Pencil,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { SongChange } from "@/lib/playback/engine";
import type {
  Fader,
  FaderEdit,
  FaderMove,
  RmgConfig,
  SongData,
} from "@/lib/son-parser/types";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import type { EventPlayback } from "@/components/tracks/EventTransport";
import { ccNames, eventPosition } from "@/lib/notator/event-list";
import { eventSourceTick } from "@/lib/notator/event-playback";
import { midiNoteName } from "@/lib/notator/format";
import {
  channels,
  controlHistory,
  faderLimit,
  faderMessageError,
  faderTitle,
  faderValue,
  initialPosition,
  lastMove,
  matchesControl,
  recallValues,
  snapshotValues,
  type Assignment,
} from "@/lib/notator/faders";
import { PromptConfirmDialog } from "@/components/ui/PromptConfirmDialog";
import { FaderStrips, type MovePhase } from "./FaderStrips";

export interface FaderPlayback extends Pick<
  EventPlayback,
  | "display"
  | "timeline"
  | "selectChain"
  | "playing"
  | "blocked"
  | "start"
  | "cont"
  | "stop"
> {
  pattern: number;
  track: number;
  paused?: boolean;
  programOverrides?: ReadonlySet<number>;
  sourceCount?: number;
  undo: () => void;
  songTick: () => number;
}
export interface FaderGuard {
  leave: (action: () => void) => void;
  key: (e: KeyboardEvent<HTMLDialogElement>) => void;
}
interface Props {
  ref: Ref<FaderGuard>;
  doc: SonDocument;
  pattern: number;
  track: number;
  song: SongData;
  playback?: FaderPlayback;
  cursor: number;
  quantizeMode?: number;
  config: RmgConfig | null;
  onConfig: (next: RmgConfig) => void;
  onSend: (bytes: number[], port?: number) => boolean | void;
  onChanged: (change?: SongChange) => void;
}

function Position({
  playback,
  song,
}: {
  playback: FaderPlayback;
  song: SongData;
}) {
  const tick = useSyncExternalStore(
    playback.display.subscribe,
    () => eventSourceTick(playback.timeline, playback.display.snapshot().song),
    () => null,
  );
  return (
    <span className="rmg-position" title="Source position in this track">
      {tick == null
        ? "Off pattern"
        : eventPosition(
            Math.floor(tick),
            playback.timeline.scale,
            song.signatures,
          )}
    </span>
  );
}

function read(doc: SonDocument, p: number, t: number) {
  try {
    return { track: doc.faderTrack(p, t), error: null };
  } catch (e) {
    return { track: null, error: faderMessageError(e) };
  }
}

interface Review {
  text: string;
  confirm: string;
  action: (values: Record<string, string>) => void;
  rename?: string;
}

export function LiveFaders({
  ref,
  doc,
  pattern,
  track,
  song,
  playback,
  cursor,
  quantizeMode = 1,
  config,
  onConfig,
  onSend,
  onChanged,
}: Props) {
  const [loaded, reload] = useState(() => read(doc, pattern, track));
  const source = loaded.track;
  const [port, setPort] = useState(source?.port ?? 0);
  const [control, setControl] = useState<Assignment>({ status: 11, number: 7 });
  const [selected, select] = useState(0);
  const [links, setLinks] = useState(0);
  const [monitor, setMonitor] = useState(true);
  const [follow, setFollow] = useState(true);
  const [mode, setMode] = useState("recall");
  const [review, setReview] = useState<Review | null>(null);
  const [status, tell] = useState("");
  const [values, setValues] = useState(() =>
    channels.map(() => initialPosition(control)),
  );
  const [armed, setArmed] = useState(false);
  const [count, setCount] = useState(0);
  const [eraseCount, setEraseCount] = useState(0);
  const last = useRef(values);
  const busy = useRef(false);
  const previous = useRef(new Map<string, number[]>());
  const remembered = useRef({ key: 60, cc: 7 });
  const take = useRef<FaderEdit | null>(null);
  const primed = useRef(false);
  const armFocus = useRef<HTMLDivElement>(null);
  const bankIndex = control.status === 7 ? control.number - 5 : -1;
  const bank = config?.banks[bankIndex];
  const templates = bank?.templates;
  const title = faderTitle(control);
  const names = doc.channelNames(port);
  const routing = `${"ABCDEF"[port]}${selected + 1}`;
  const playing = !!playback?.playing;
  const blocked = !!playback?.blocked;
  const timeline = playback?.timeline;
  const display = playback?.display;
  const stale = useMemo(() => {
    // Read again when the player installs a new song revision. A pattern
    // change on its own has no effect on an open take.
    if (!song.patterns || !source) return false;
    return read(doc, pattern, track).track?.revision !== source.revision;
  }, [doc, pattern, track, source, song.patterns]);
  const history = useMemo(
    () => controlHistory(source, control),
    [source, control],
  );
  const prior = history[selected];
  const destination = `Pattern ${playback?.pattern ?? pattern} · Track ${(playback?.track ?? track) + 1}`;
  const undoable = !!playback && song.undoSlot === (pattern + 1) * 16 + track;
  const canWrite = !!source && !blocked && !stale;
  const grid =
    quantizeMode === 5
      ? song.patterns
          ?.find((p) => p.index === pattern)
          ?.tracks.find((t) => t.trackIndex === track)?.params?.quantize
      : undefined;
  const here = () =>
    timeline && playback
      ? eventSourceTick(timeline, playback.songTick())
      : cursor * (source?.fileTickScale ?? 1);

  function positions(next: number[]) {
    last.current = next;
    setValues(next);
  }
  useEffect(() => {
    if (
      !playing ||
      !follow ||
      armed ||
      !display ||
      !timeline ||
      port !== source?.port ||
      stale
    )
      return;
    let seen: (FaderMove | undefined)[] = [],
      priorTick = Infinity;
    const sync = () => {
      if (busy.current || take.current) return;
      const tick = eventSourceTick(timeline, display.snapshot().song);
      if (tick == null) return;
      if (tick < priorTick) seen = [];
      priorTick = tick;
      let next: number[] | undefined;
      for (const ch of channels) {
        const event = lastMove(history[ch], tick);
        if (event === seen[ch]) continue;
        seen[ch] = event;
        if (!event) continue;
        const v = faderValue(event.value, templates?.[ch]);
        if (last.current[ch] !== v) {
          next ??= [...last.current];
          next[ch] = v;
        }
      }
      // Reading automation never echoes it back to the MIDI hardware.
      if (next) positions(next);
    };
    sync();
    return display.subscribe(sync);
  }, [
    playing,
    armed,
    follow,
    display,
    timeline,
    history,
    templates,
    port,
    source?.port,
    stale,
  ]);

  function assign(next: Assignment) {
    const key = (a: Assignment) => `${a.status}/${a.number}`;
    previous.current.set(key(control), last.current);
    const saved = previous.current.get(key(next));
    const nextBank =
      next.status === 7 ? config?.banks[next.number - 5] : undefined;
    positions(
      channels.map((c) =>
        faderValue(saved?.[c] ?? initialPosition(next), nextBank?.templates[c]),
      ),
    );
    setLinks(nextBank?.groupLinkMask ?? 0);
    if (next.status === 11) remembered.current.cc = next.number;
    if (next.status === 10) remembered.current.key = next.number;
    setControl(next);
    setReview(null);
    tell("");
  }

  function clear() {
    take.current = null;
    setArmed(false);
    setCount(0);
    setEraseCount(0);
    setReview(null);
  }

  function fresh() {
    const latest = read(doc, pattern, track);
    reload(latest);
    if (latest.track?.occupied) setPort(latest.track.port);
    onConfigSafe();
  }
  function onConfigSafe() {
    const next = doc.rmgConfig();
    if (next) onConfig(next);
  }
  function start() {
    if (!canWrite || !source || take.current) return;
    take.current = {
      revision: source.revision,
      port,
      moves: [],
      erase: [],
      previewed: primed.current,
    };
    setArmed(true);
    setCount(0);
    setReview(null);
    tell(
      playing
        ? "Recording movements in this pattern."
        : "Recording at the cursor. Repeated moves keep the last value.",
    );
    armFocus.current?.focus();
  }

  function write(items: [number, number][], phase: MovePhase = "single") {
    if (review || !items.length) return;
    const draft = take.current;
    const tick = here();
    const at = tick == null ? null : Math.round(tick);
    const skip = control.status === 12 && phase === "drag";
    const next = [...last.current];
    let muted = false;
    let pinned = false;
    const capture = draft && !skip && !stale && !blocked && at !== null;
    if (capture && draft.moves.length + items.length > faderLimit) {
      tell("Take is full. Save it before moving another fader.");
      return;
    }
    for (const [channel, value] of items) {
      next[channel] = value;
      const move = { fader: { ...control, channel }, fileTick: at ?? 0, value };
      if (!skip) primed.current = true;
      if (capture) draft.moves.push(move);
      if (monitor && !stale) {
        const bytes = doc.faderMessage({ ...move, fileTick: 0 });
        // Bulk data in a local bank is never a reason to send device
        // memory on snapshot recall or on a control drag.
        if (!bytes || bytes[0] === 0xf0) muted = true;
        else if (
          playback?.programOverrides?.has(
            sourceIndex(bytes[0] & 15, port, playback.sourceCount ?? 16),
          ) &&
          (bytes[0] >> 4 === 12 ||
            (bytes[0] >> 4 === 11 && [0, 32].includes(bytes[1])))
        )
          pinned = true;
        else if (onSend(bytes, port) === false) muted = true;
      }
    }
    positions(next);
    if (capture) setCount(draft.moves.length);
    if (draft && (stale || blocked))
      tell("Recording suspended. The track or transport changed.");
    else if (draft && at === null)
      tell("Off pattern. These movements were not recorded.");
    else if (muted)
      tell(
        "Preview unavailable. Check the template and MIDI routing. SysEx preview is off here.",
      );
    else if (pinned)
      tell(
        "MIDI Map overrides the program on this channel. Clear its override to hear bank and program changes.",
      );
    else if (draft && !skip)
      tell(playing ? "Recording timed movements." : "Recording at the cursor.");
    else if (!draft)
      tell(
        monitor
          ? "Live preview. Record to keep movements in the song."
          : "Local faders only. MIDI monitoring is off.",
      );
  }

  function commit(edit: FaderEdit) {
    try {
      const result = doc.recordFaders(pattern, track, {
        ...edit,
        quantizeMode,
      });
      clear();
      if (result.recorded + result.removed) {
        fresh();
        onChanged("music");
        tell(
          `${destination} · ${result.recorded} written · ${result.removed} removed. Undo restores the track.`,
        );
      } else tell("No change to the track.");
      return true;
    } catch (e) {
      tell(faderMessageError(e));
      return false;
    }
  }
  function stop() {
    const pending = take.current;
    if (pending && blocked) {
      tell("Finish MIDI recording, step input or external sync before saving.");
      return;
    }
    if (!blocked && (playing || playback?.paused)) playback?.stop();
    if (pending) {
      if (pending.moves.length || pending.erase.length) commit(pending);
      else {
        clear();
        tell("No movements recorded.");
      }
    }
  }

  function erase() {
    if (!source || !prior.length || !canWrite) return;
    const fader = { ...control, channel: selected };
    const edit = take.current ?? {
      port,
      revision: source.revision,
      moves: [],
      erase: [],
    };
    if (
      edit.erase.some(
        (f) => f.channel === selected && matchesControl(f, control),
      )
    ) {
      tell("Already marked for removal.");
      return;
    }
    setReview({
      text: `Remove ${prior.length} saved ${title} ${prior.length === 1 ? "event" : "events"} on channel ${selected + 1}? Other channels and new movements will stay.`,
      confirm: "Remove",
      action: () => {
        edit.erase.push(fader);
        if (take.current) {
          setEraseCount((n) => n + prior.length);
          tell("Removal staged. Save the take to apply it.");
        } else commit(edit);
      },
    });
  }

  function leave(action: () => void) {
    const p = take.current;
    if (!p?.moves.length && !p?.erase.length) {
      clear();
      action();
      return;
    }
    setReview({
      text: "Discard the unsaved fader take? Cancel to return and save it.",
      confirm: "Discard take",
      action: () => {
        clear();
        action();
      },
    });
  }

  function key(e: KeyboardEvent<HTMLDialogElement>) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)
      return;
    const target = e.target as HTMLElement;
    if (review) {
      if (e.key === "Escape") {
        e.preventDefault();
        setReview(null);
      }
      return;
    }
    if (
      target.closest(
        "select, textarea, input:not([type=range]), [contenteditable=true]",
      )
    )
      return;
    if (target.closest("button") && ["Space", "Enter"].includes(e.code)) return;
    if (
      ![
        "Space",
        "Numpad0",
        "Digit0",
        "Enter",
        "NumpadEnter",
        "Period",
        "NumpadDecimal",
      ].includes(e.code)
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (e.code === "Enter" || e.code === "NumpadEnter") stop();
    else if (e.code === "Space") {
      if (armed) stop();
      else start();
    } else if (!blocked && playback) {
      if (e.code === "Numpad0" || e.code === "Digit0") playback.start();
      else playback.cont();
    }
  }
  useImperativeHandle(ref, () => ({ leave, key }));

  function rename() {
    const original = names[selected];
    if (original == null || armed || blocked || stale) return;
    setReview({
      text: `Instrument on port ${"ABCDEF"[port]} · Channel ${selected + 1}. This name applies throughout the song.`,
      confirm: "Save name",
      rename: original,
      action: ({ name }) => {
        if (doc.channelNames(port)[selected] !== original) {
          tell(
            "The instrument was renamed elsewhere. Check the label and try again.",
          );
          return;
        }
        if (original === name.trimEnd()) return;
        if (!doc.setChannelName(selected + 1, name, port)) {
          tell("This file has no label field for this port.");
          return;
        }
        const saved = doc.channelNames(port)[selected];
        onChanged("notation");
        tell(
          saved ? `${routing} named ${saved}.` : `Name cleared for ${routing}.`,
        );
      },
    });
  }

  function storeSnapshot(index: number, linked: boolean) {
    if (!config || armed || stale || blocked) return;
    if (linked && !links) {
      tell("Link the channels to include first.");
      return;
    }
    const values = snapshotValues(last.current, linked ? links : 65535);
    const before = config.snapshots[index];
    setReview({
      text: `Store ${values.filter((v) => v !== null).length} channels in snapshot ${index + 1}? This replaces its saved positions.`,
      confirm: "Store snapshot",
      action: () => {
        const current = doc.rmgConfig();
        if (
          !current ||
          current.snapshots[index]?.values.some(
            (v, c) => v !== before.values[c],
          )
        ) {
          if (current) onConfig(current);
          tell("Snapshot changed in the song. Review it before saving.");
          return;
        }
        current.snapshots[index].values = values;
        if (!doc.setRmgConfig(current)) {
          tell("This song has no setup space for snapshots.");
          return;
        }
        onConfig(current);
        onChanged("notation");
        setMode("recall");
        tell(`Snapshot ${index + 1} saved in the song.`);
      },
    });
  }

  const currentType =
    control.status === 7 ? `bank${control.number}` : String(control.status);
  const numbers = control.status === 10 ? 128 : 120;
  return (
    <div
      className="rmg-live text-notator-text"
      data-dialog-focus
      ref={armFocus}
      tabIndex={-1}
    >
      {grid != null && quantizeNames[grid] && (
        <div className="text-xs text-notator-text-dim">
          <strong>Quantize All · {quantizeNames[grid]}</strong>{" "}
          {source?.fileTickScale === 2
            ? "Notator 3.21 can add 128 file ticks before snapping the first movement."
            : "Notator 3.21 adds 128 file ticks before snapping each movement."}{" "}
          Choose Musical Quantize II in the Quantize menu to keep fader timing
          as played.
        </div>
      )}
      <div className="rmg-transport">
        <div className="rmg-heading">
          <strong>{destination}</strong>
          <span>
            {source?.occupied ? "Overdub" : "New track"}
            {source?.forcedChannel
              ? ` · Routed to channel ${source.forcedChannel}`
              : ""}
          </span>
        </div>
        {playback && <Position playback={playback} song={song} />}
        {playback && (
          <>
            <button
              type="button"
              disabled={blocked}
              title="Play from the start (0)"
              aria-label="Play from the start"
              onClick={() => {
                playback.start();
                armFocus.current?.focus();
              }}
            >
              <SkipBack size={14} />
            </button>
            <button
              type="button"
              disabled={blocked}
              title="Continue or pause (.)"
              onClick={() => {
                playback.cont();
                armFocus.current?.focus();
              }}
            >
              {playing ? <Pause size={12} /> : <Play size={13} />}{" "}
              {playing ? "Pause" : "Play"}
            </button>
            {!armed && (
              <button
                type="button"
                disabled={blocked || (!playing && !playback.paused)}
                onClick={stop}
                title="Stop (Enter)"
              >
                <Square size={12} /> Stop
              </button>
            )}
          </>
        )}
        <button
          type="button"
          disabled={!armed && !canWrite}
          aria-pressed={armed}
          className="rmg-record"
          onClick={armed ? stop : start}
          title="Record at the cursor or during playback (Space)"
        >
          {armed ? <Square size={12} /> : <Circle size={12} />}{" "}
          {armed ? "Save take" : "Record"}
        </button>
        {armed ? (
          <button
            type="button"
            onClick={() => leave(() => tell("Take discarded."))}
          >
            Discard
          </button>
        ) : (
          playback && (
            <button
              type="button"
              disabled={!undoable || blocked || stale}
              title="Swap the track with its last saved Undo"
              onClick={() => {
                playback.undo();
                fresh();
                tell("Track and Undo swapped.");
              }}
            >
              <Undo2 size={14} /> Undo
            </button>
          )
        )}
      </div>
      {(loaded.error || stale || blocked) && (
        <div className="rmg-warning" role="alert">
          {loaded.error ??
            (stale
              ? "The track or its templates changed. Reload before recording."
              : "Finish MIDI recording, step input or external sync to write faders.")}
          {stale && !armed && (
            <button type="button" onClick={fresh}>
              Reload
            </button>
          )}
        </div>
      )}
      <div className="rmg-options">
        <label>
          Message
          <select
            value={currentType}
            onChange={(e) => {
              const type = e.target.value;
              if (type.startsWith("bank"))
                assign({ status: 7, number: Number(type.slice(4)) });
              else
                assign({
                  status: Number(type) as Fader["status"],
                  number:
                    type === "11"
                      ? remembered.current.cc
                      : type === "10"
                        ? remembered.current.key
                        : 0,
                });
            }}
          >
            <option value="11">Control change</option>
            <option value="12">Program change</option>
            <option value="10">Key pressure</option>
            <option value="13">Channel pressure</option>
            <option value="14">Pitch bend</option>
            {config && (
              <optgroup label="User templates">
                {config.banks.map((bank, i) => (
                  <option key={i} value={`bank${i + 5}`}>
                    {i < 4 ? `Fader ${i + 1}` : `Knob ${i - 3}`}
                    {bank.title ? ` · ${bank.title}` : ""}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        {(control.status === 11 || control.status === 10) && (
          <label>
            {control.status === 11 ? "Controller" : "Key"}
            <select
              value={control.number}
              onChange={(e) =>
                assign({ ...control, number: Number(e.target.value) })
              }
            >
              {Array.from({ length: numbers }, (_, n) => (
                <option key={n} value={n}>
                  {n}{" "}
                  {control.status === 10 ? midiNoteName(n) : (ccNames[n] ?? "")}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Port
          <select
            disabled={armed || source?.occupied}
            title="An existing track keeps its port"
            value={port}
            onChange={(e) => setPort(Number(e.target.value))}
          >
            {[..."ABCDEF"].map((s, i) => (
              <option key={s} value={i}>
                {s}
              </option>
            ))}
          </select>
        </label>
        {timeline?.choices && (
          <label>
            Chain
            <select
              value={timeline.chain}
              disabled={armed}
              onChange={(e) => playback?.selectChain(Number(e.target.value))}
            >
              {[...timeline.choices.keys()].map((c) => (
                <option value={c} key={c}>
                  {c === -1 ? "Auto" : "abcd"[c]}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="rmg-options-right">
          <button
            type="button"
            aria-pressed={monitor}
            title="Audition changes through the player and its MIDI routes"
            onClick={() => setMonitor(!monitor)}
          >
            {monitor ? <Volume2 size={15} /> : <VolumeX size={15} />} Monitor
          </button>
          <button
            type="button"
            aria-pressed={follow}
            disabled={armed}
            title="Move faders with the selected track during playback"
            onClick={() => setFollow(!follow)}
          >
            Follow
          </button>
        </div>
      </div>

      <FaderStrips
        names={names}
        title={title}
        templates={templates}
        selected={selected}
        values={values}
        active={(value) => {
          busy.current = value;
        }}
        select={select}
        mask={links}
        link={(ch) => setLinks((p) => p ^ (1 << ch))}
        write={write}
      />

      <div className="rmg-tools">
        <span className="rmg-summary">
          {routing}
          {names[selected] ? ` · ${names[selected]}` : ""} · {title} ·{" "}
          {prior.length} saved
        </span>
        <button
          type="button"
          onClick={rename}
          disabled={armed || blocked || stale || names[selected] == null}
        >
          <Pencil size={13} /> Name
        </button>
        <button type="button" disabled={!links} onClick={() => setLinks(0)}>
          <Link2Off size={13} /> Unlink
        </button>
        <button
          type="button"
          title="Send the selected value to every channel"
          onClick={() =>
            write(
              recallValues(
                channels.map(() => values[selected]),
                templates,
              ),
            )
          }
        >
          <Copy size={13} /> Copy to all
        </button>
        <button
          type="button"
          disabled={!canWrite || !prior.length}
          onClick={erase}
        >
          <Trash2 size={13} /> Delete movements
        </button>
      </div>

      {config && (
        <div className="rmg-snapshots">
          <select
            aria-label="Snapshot action"
            value={mode}
            onChange={(e) => setMode(e.target.value)}
          >
            <option value="recall">Recall snapshot</option>
            <option value="all" disabled={armed || blocked || stale}>
              Store all
            </option>
            <option
              value="linked"
              disabled={!links || armed || blocked || stale}
            >
              Store linked
            </option>
          </select>
          <div className="rmg-memory" role="group" aria-label="Fader snapshots">
            {config.snapshots.map((snapshot, i) => {
              const length = snapshot.values.filter((v) => v != null).length;
              return (
                <button
                  key={i}
                  type="button"
                  aria-label={`Snapshot ${i + 1}, ${length} channels`}
                  data-populated={length > 0}
                  title={`Snapshot ${i + 1} · ${length} channels. Shift-click to store all.`}
                  onClick={(e) => {
                    if (mode !== "recall" || e.shiftKey) {
                      storeSnapshot(i, mode === "linked");
                      return;
                    }
                    if (!length) {
                      tell("Snapshot is empty.");
                      return;
                    }
                    write(recallValues(snapshot.values, templates));
                  }}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div aria-live="polite" className="rmg-feedback">
        {armed && (
          <strong>
            {count} moves{eraseCount ? ` · ${eraseCount} to remove` : ""}
          </strong>
        )}
        <span>
          {status ||
            (templates
              ? "User controls use the assignments in Templates. Direct SysEx preview is off."
              : "Space records at the cursor or during playback. Enter stops and saves.")}
        </span>
      </div>
      <PromptConfirmDialog
        request={
          review
            ? {
                title:
                  review.rename != null
                    ? `Name channel ${routing}`
                    : review.confirm,
                fields:
                  review.rename != null
                    ? [
                        {
                          label: "Instrument name (8 Atari characters)",
                          type: "text",
                          key: "name",
                          defaultValue: review.rename,
                          maxLength: 8,
                        },
                      ]
                    : undefined,
                message: review.text,
                confirmLabel: review.confirm,
                onConfirm: review.action,
                danger: review.rename == null,
              }
            : null
        }
        onClose={() => setReview(null)}
      />
    </div>
  );
}
