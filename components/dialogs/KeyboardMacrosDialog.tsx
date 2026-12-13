"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import {
  Circle,
  Keyboard,
  Plus,
  Trash2,
  X,
  Undo2,
  Check,
  ArrowRight,
  MousePointer2,
  Clock3,
} from "lucide-react";
import { NativeDialog } from "@/components/ui/NativeDialog";
import {
  PromptConfirmDialog,
  type PromptRequest,
} from "@/components/ui/PromptConfirmDialog";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import type {
  AtariKey,
  KeyboardMacro,
  MacroAction,
  MacroBank,
} from "@/lib/son-parser/types";
import {
  assignable,
  atariKey,
  keyId,
  keyLabel,
  nameSequence,
  readKey,
  recordChord,
  remainingKeys,
  reviewMacro,
  shiftMask,
  type KeyBindings,
  type KeyContext,
} from "@/lib/notator/atari-keys";

function message(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
function load(doc: SonDocument) {
  try {
    return { bank: doc.keyMacros(), error: null };
  } catch (e) {
    return { bank: null, error: message(e) };
  }
}
function suggestion(bank: MacroBank | null) {
  const letter = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", (l) =>
    atariKey("Key" + l, 1)!,
  ).find((k) => !bank?.entries.some((m) => keyId(m.trigger) === keyId(k)));
  return letter ?? null;
}
function Steps({ actions }: { actions: MacroAction[] }) {
  return (
    <ol className="keys-steps">
      {actions.map((a, i) => (
        <li key={i}>
          {a.type === "key" ? (
            <kbd>{keyLabel(a.key)}</kbd>
          ) : a.type === "pointer" ? (
            <span>
              <MousePointer2 size={12} />
              {["Move", "Right", "Left", "Both"][a.buttons]} · {a.x}, {a.y}
            </span>
          ) : (
            <span>
              <Clock3 size={12} /> Wait {a.count}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

export type KeyWindow = { events: boolean; record: boolean };
interface Props {
  doc: SonDocument;
  context: KeyContext;
  initial: KeyWindow;
  bindings: KeyBindings;
  onChange: () => void;
  onUpgrade: () => void;
  onClose: () => void;
}
const shortcuts = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", (l) =>
  atariKey("Key" + l, 1)!,
).concat(
  [1, 2].flatMap((m) =>
    Array.from({ length: 2 }, (_, n) => atariKey("F" + (n + 1), m)!),
  ),
);

export function KeyboardMacrosDialog({
  doc,
  context,
  initial,
  bindings,
  onChange,
  onUpgrade,
  onClose,
}: Props) {
  const [loaded, reload] = useState(() => load(doc));
  const bank = loaded.bank;
  const [edited, editing] = useState(initial.record || !bank?.entries.length);
  const [selected, select] = useState(0);
  const [which, choose] = useState(() => suggestion(bank));
  const [events, setEvents] = useState(initial.events);
  const [keys, record] = useState<AtariKey[]>([]);
  const [capture, listen] = useState<"trigger" | "steps" | null>(
    initial.record ? "trigger" : null,
  );
  const [name, setName] = useState("");
  const [info, tell] = useState("");
  const [confirm, ask] = useState<PromptRequest | null>(null);
  const held = useRef(0);
  const focus = useRef<HTMLButtonElement>(null);
  const [permissions, update] = useState(
    () =>
      new Set(
        bank?.entries
          .filter((m) => bindings.enabled(doc, m, initial.events))
          .map((m) => keyId(m.trigger)),
      ),
  );
  const ctx = { ...context, events };
  const id = which ? keyId(which) : "";
  const old = bank?.entries.find((m) => keyId(m.trigger) === id);
  const available = bank ? remainingKeys(bank, which) : 0;
  const draft: KeyboardMacro | null = which
    ? { trigger: which, actions: keys.map((key) => ({ type: "key", key })) }
    : null;
  const current = edited ? draft : bank?.entries[selected];
  const review = current && reviewMacro(current, ctx);
  const trigger = current?.trigger;
  const enabled = trigger && permissions.has(keyId(trigger));
  const canRun = !!(review?.plan && trigger && assignable(trigger));
  const dirty = edited && (keys.length > 0 || !!name);
  const canSave = !!(
    canRun &&
    keys.length &&
    keys.length <= available &&
    edited
  );

  function refresh(next: MacroBank, scope = events) {
    reload({ bank: next, error: null });
    update(
      new Set(
        next.entries
          .filter((m) => bindings.enabled(doc, m, scope))
          .map((m) => keyId(m.trigger)),
      ),
    );
  }
  function scope(next: boolean) {
    setEvents(next);
    if (bank) refresh(bank, next);
  }
  function reset(index: number) {
    editing(false);
    select(index);
    record([]);
    listen(null);
    setName("");
    tell("");
  }
  function leave(action: () => void) {
    if (!dirty) {
      action();
      return;
    }
    ask({
      title: "Discard this recording?",
      message: "Your saved shortcuts will stay in the song.",
      confirmLabel: "Discard",
      danger: true,
      onConfirm: action,
    });
  }
  function create(first: AtariKey | null = suggestion(bank)) {
    reset(0);
    editing(true);
    choose(first);
    scope(initial.events);
  }
  function bind(m: KeyboardMacro, active: boolean) {
    if (active) bindings.enable(doc, m, ctx);
    else bindings.disable(doc, m.trigger);
  }
  function toggle() {
    if (!bank || !current || (!enabled && !canRun)) return;
    try {
      const live = doc.keyMacros();
      if (live.revision !== bank.revision) {
        reset(0);
        refresh(live);
        tell("Shortcuts changed. Review the new version.");
        return;
      }
      bind(current, !enabled);
      refresh(bank);
      tell(
        enabled
          ? "Shortcut disabled."
          : "Enabled until you close or reload this song.",
      );
    } catch (e) {
      tell(message(e));
    }
  }
  function apply(trigger: AtariKey, body: AtariKey[], enable: boolean) {
    if (!bank) return;
    try {
      const latest = doc.recordKeys(bank.revision, trigger, body);
      bindings.disable(doc, trigger);
      const index = latest.entries.findIndex(
        (m) => keyId(m.trigger) === keyId(trigger),
      );
      const m = latest.entries[index];
      if (m && enable) bind(m, true);
      refresh(latest);
      reset(Math.max(0, index));
      if (!latest.entries.length) {
        editing(true);
        choose(suggestion(latest));
      }
      onChange();
      tell(
        !m
          ? "Shortcut deleted."
          : enable
            ? "Saved and enabled for this session."
            : "Saved in the song. Enable it when ready.",
      );
    } catch (e) {
      tell(message(e));
    }
  }
  function save(enable: boolean) {
    if (!canSave || !which) return;
    if (!old) {
      apply(which, keys, enable);
      return;
    }
    ask({
      title: "Replace " + keyLabel(which) + "?",
      message:
        "This replaces its saved instructions for all players of this song.",
      confirmLabel: "Replace",
      onConfirm: () => apply(which, keys, enable),
    });
  }
  function remove(m: KeyboardMacro) {
    ask({
      title: "Delete " + keyLabel(m.trigger) + "?",
      message: "This removes the shortcut from the song.",
      danger: true,
      confirmLabel: "Delete",
      onConfirm: () => apply(m.trigger, [], false),
    });
  }
  function add(items: AtariKey[]) {
    if (keys.length + items.length > available) {
      tell("The song has no more room for these steps.");
      return;
    }
    record([...keys, ...items]);
    tell("");
  }
  function start(step: "trigger" | "steps") {
    held.current = 0;
    listen(step);
    tell("");
    focus.current?.focus();
  }
  function key(e: KeyboardEvent<HTMLDialogElement>) {
    if (confirm || e.defaultPrevented || e.nativeEvent.isComposing) return;
    if (recordChord(e) && edited) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) {
        if (capture) listen(null);
        else start(which ? "steps" : "trigger");
      }
      return;
    }
    if (
      !capture ||
      e.target !== focus.current ||
      e.key === "Tab" ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey
    )
      return;
    held.current = shiftMask(held.current, e.code, true);
    if (e.code.startsWith("Shift")) return;
    if (
      e.code === "Escape" &&
      (capture !== "steps" ||
        !(keys.at(-1)?.modifiers && [14, 49].includes(keys.at(-1)!.scan)))
    ) {
      e.preventDefault();
      listen(null);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    const k = readKey(e.nativeEvent, held.current);
    if (capture === "trigger") {
      if (!k || !assignable(k)) {
        tell("Use right Shift with a letter, or either Shift with F1 or F2.");
        return;
      }
      choose(k);
      tell("");
      listen("steps");
      return;
    }
    if (!k) {
      tell("This key has no mapping on the reference keyboard.");
      return;
    }
    add([k]);
  }
  const label = trigger ? keyLabel(trigger) : "Choose a trigger";
  return (
    <NativeDialog
      open
      title="Keyboard macros"
      subtitle="Saved in this song"
      onClose={() => leave(onClose)}
      onKeyDown={key}
      id="key-macros-dialog"
      widthClass="w-[790px]"
      bodyClassName="p-0"
      footer={
        <div className="keys-footer">
          <span role="status">
            {info ||
              (bank
                ? bank.capacity -
                  bank.used +
                  " of " +
                  bank.capacity +
                  " cells free"
                : "")}
          </span>
          {edited && bank?.entries.length ? (
            <button type="button" onClick={() => leave(() => reset(0))}>
              Cancel
            </button>
          ) : null}
          {bank && edited ? (
            <>
              <button
                type="button"
                disabled={!canSave}
                onClick={() => save(false)}
              >
                Save
              </button>
              <button
                type="button"
                disabled={!canSave}
                className="keys-primary"
                onClick={() => save(true)}
              >
                Save &amp; enable
              </button>
            </>
          ) : (
            <button type="button" className="keys-primary" onClick={onClose}>
              Done
            </button>
          )}
        </div>
      }
    >
      {!bank ? (
        <div className="keys-editor">
          <p role="alert">{loaded.error}</p>
          {loaded.error?.includes("3.21 setup") && (
            <button
              type="button"
              onClick={() => {
                onUpgrade();
                const next = load(doc);
                reload(next);
                if (next.bank) choose(suggestion(next.bank));
              }}
            >
              Upgrade to 3.21
            </button>
          )}
        </div>
      ) : (
        <div className="keys-layout">
          <aside>
            <button
              type="button"
              className="keys-add"
              onClick={() => leave(() => create())}
            >
              <Plus size={14} /> New macro
            </button>
            {bank.entries.length === 0 ? (
              <p>
                Pick a shortcut, add commands and check what it will do before
                saving.
              </p>
            ) : (
              <div className="keys-list">
                {bank.entries.map((m, i) => {
                  const id = keyId(m.trigger);
                  return (
                    <button
                      type="button"
                      key={id}
                      aria-pressed={!edited && selected === i}
                      onClick={() => leave(() => reset(i))}
                    >
                      <strong>{keyLabel(m.trigger)}</strong>
                      <small>
                        {permissions.has(id) ? "Enabled · " : ""}
                        {m.actions.length}{" "}
                        {m.actions.length === 1 ? "step" : "steps"}
                      </small>
                    </button>
                  );
                })}
              </div>
            )}
            <p>
              Shortcuts start off when a song opens. Enabling one only affects
              this session.
            </p>
          </aside>
          <div className="keys-editor">
            <div className="keys-row">
              {edited ? (
                <label>
                  Trigger
                  <select
                    value={id}
                    onChange={(e) => {
                      choose(
                        shortcuts.find(
                          (k) => keyId(k) === e.currentTarget.value,
                        ) ?? null,
                      );
                      tell("");
                    }}
                  >
                    <option value="" disabled>
                      Choose a key
                    </option>
                    {shortcuts.map((k) => (
                      <option value={keyId(k)} key={keyId(k)}>
                        {keyLabel(k)}
                        {bank.entries.some((m) => keyId(m.trigger) === keyId(k))
                          ? " · used"
                          : ""}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <h3>{label}</h3>
              )}
              {edited && (
                <button type="button" onClick={() => start("trigger")}>
                  <Keyboard size={14} /> Set trigger
                </button>
              )}
              <label className="keys-scope">
                Start on
                <select
                  value={events ? "events" : "main"}
                  onChange={(e) => {
                    scope(e.currentTarget.value === "events");
                    tell("");
                  }}
                >
                  <option value="main">Main page</option>
                  <option value="events">Event list</option>
                </select>
              </label>
            </div>
            {edited && (
              <>
                <button
                  type="button"
                  ref={focus}
                  className="keys-record"
                  aria-pressed={!!capture}
                  data-dialog-focus={initial.record ? true : undefined}
                  onKeyUp={(e) => {
                    held.current = shiftMask(held.current, e.code, false);
                  }}
                  onBlur={() => {
                    held.current = 0;
                    listen(null);
                  }}
                  onClick={() => {
                    if (capture) listen(null);
                    else start(which ? "steps" : "trigger");
                  }}
                >
                  <Circle size={13} fill={capture ? "currentColor" : "none"} />
                  {capture === "trigger"
                    ? "Press right Shift + a letter"
                    : capture
                      ? "Listening · Alt + Space to finish"
                      : "Record keys"}
                </button>
                <div className="keys-row">
                  <button
                    type="button"
                    disabled={!which}
                    onClick={() => {
                      record([atariKey("KeyE")!, atariKey("KeyM")!]);
                      scope(true);
                      tell("");
                    }}
                  >
                    Events <ArrowRight size={13} /> Live faders
                  </button>
                  <button
                    type="button"
                    disabled={!which}
                    onClick={() => {
                      record([atariKey("ArrowDown")!, atariKey("KeyO")!]);
                      scope(false);
                      tell("");
                    }}
                  >
                    Next track + Solo
                  </button>
                </div>
                {!events && (
                  <div className="keys-row">
                    <input
                      type="text"
                      maxLength={8}
                      aria-label="Name for a track or pattern"
                      placeholder="Name · 8 letters"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                    {[false, true].map((pattern) => (
                      <button
                        type="button"
                        key={String(pattern)}
                        disabled={!which || !nameSequence(name, pattern)}
                        onClick={() => {
                          add(nameSequence(name, pattern)!);
                          setName("");
                        }}
                      >
                        <Plus size={13} />
                        {pattern ? "Name pattern" : "Name track"}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
            <section className="keys-review">
              <div className="keys-row">
                <strong>
                  {current?.actions.length ?? 0}{" "}
                  {current?.actions.length === 1 ? "step" : "steps"}
                </strong>
                {edited && (
                  <>
                    <span className="keys-cap">
                      {Math.max(0, available - keys.length)} left
                    </span>
                    <button
                      type="button"
                      disabled={!keys.length}
                      onClick={() => record(keys.slice(0, -1))}
                    >
                      <Undo2 size={13} /> Last
                    </button>
                    <button
                      type="button"
                      disabled={!keys.length}
                      onClick={() => record([])}
                    >
                      <X size={13} /> Clear
                    </button>
                  </>
                )}
              </div>
              {current?.actions.length ? (
                <Steps actions={current.actions} />
              ) : (
                <p>
                  Try ↑ or ↓ to select a track, then O for Solo or M for live
                  faders. Recording here only captures keys.
                </p>
              )}
              {review?.description.length ? (
                <strong>{review.description.join(" → ")}</strong>
              ) : null}
              {!!current?.actions.length && review?.error && (
                <p role="alert">{review.error}</p>
              )}
              {!edited && review?.plan && trigger && !assignable(trigger) && (
                <p>This trigger is reserved by the browser or player.</p>
              )}
              {edited && old && (
                <p className="keys-warning">Saving will replace {label}.</p>
              )}
            </section>
            {!edited && current && (
              <div className="keys-row">
                <button
                  type="button"
                  className="keys-primary"
                  onClick={toggle}
                  disabled={!canRun && !enabled}
                >
                  {enabled ? <Check size={13} /> : <Keyboard size={13} />}
                  {enabled ? "Disable" : "Enable for session"}
                </button>
                {assignable(current.trigger) && (
                  <button type="button" onClick={() => create(current.trigger)}>
                    Re-record
                  </button>
                )}
                <button type="button" onClick={() => remove(current)}>
                  <Trash2 size={13} /> Delete
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      <PromptConfirmDialog request={confirm} onClose={() => ask(null)} />
    </NativeDialog>
  );
}
