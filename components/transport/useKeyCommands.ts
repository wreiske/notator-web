"use client";

import { useEffect, useRef, useState } from "react";
import { PatternDigits, memoryKey, type MemoryCommand } from "@/lib/notator/memory-keys";
import { QWERTY_MIDI } from "@/lib/notator/step-input";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import type { KeyWindow } from "@/components/dialogs/KeyboardMacrosDialog";
import {
  KeyBindings,
  readKey,
  recordChord,
  shiftMask,
  trackNumber,
  type KeyContext,
  type MacroPlan,
} from "@/lib/notator/atari-keys";

interface Options {
  doc: () => SonDocument | null;
  main: boolean;
  liveGroups?: boolean;
  pattern?: (index: number | null) => void;
  memory?: (command: MemoryCommand) => void;
  playingBuffer: boolean;
  context: KeyContext;
  run: (plan: MacroPlan) => void;
  rename: (pattern: boolean) => void;
  select: (slot: number) => void;
  open: (w: KeyWindow) => void;
  toggle: (solo: boolean) => void;
  arrange?: () => void;
}

export function useKeyCommands({
  doc,
  main,
  liveGroups,
  pattern,
  memory,
  playingBuffer,
  context,
  run,
  rename,
  select,
  open,
  toggle,
  arrange,
}: Options) {
  const [bindings] = useState(() => new KeyBindings());
  const shift = useRef(0);
  const [digits] = useState(() => new PatternDigits());
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      shift.current = shiftMask(shift.current, e.code, true);
    };
    const up = (e: KeyboardEvent) => {
      shift.current = shiftMask(shift.current, e.code, false);
    };
    const clear = () => {
      shift.current = 0;
      digits.clear();
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", clear);
    };
  }, [digits]);

  function shortcut(e: KeyboardEvent, events: boolean) {
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey)
      return false;
    const d = doc();
    if (!d) return false;
    if (main && !events && pattern && !e.altKey && !e.shiftKey && /^Digit[0-9]$/.test(e.code)) {
      e.preventDefault();
      if (!e.repeat) pattern(digits.press(Number(e.code[5]), e.timeStamp, d));
      return true;
    }
    digits.clear();
    const command = memoryKey(e);
    if (memory && command && (main || events || (liveGroups && command.bank === "groups"))) {
      e.preventDefault();
      if (!e.repeat) memory(command);
      return true;
    }
    if (!main && !events) return false;
    if (recordChord(e)) {
      e.preventDefault();
      if (!e.repeat) open({ events, record: true });
      return true;
    }
    if (e.altKey) return false;
    const key = readKey(e, shift.current);
    if (!key) return false;
    // A held physical note in the playback buffer owns both edges.
    if (!events && playingBuffer && e.shiftKey && QWERTY_MIDI[e.key.toLowerCase()] !== undefined)
      return false;
    if (e.shiftKey) {
      const plan = bindings.match(d, key, { ...context, events });
      if (plan) {
        e.preventDefault();
        if (!e.repeat) run(plan);
        return true;
      }
    }
    if (events) return false;
    if (arrange && !e.shiftKey && e.code === "KeyA") {
      e.preventDefault();
      if (!e.repeat) arrange();
      return true;
    }
    const slot = trackNumber(key, context.slot, context.tracks);
    if (slot !== null) {
      e.preventDefault();
      select(slot);
      return true;
    }
    if (e.shiftKey && (e.code === "Backspace" || e.code === "KeyN")) {
      e.preventDefault();
      if (!e.repeat) rename(e.code === "KeyN");
      return true;
    }
    if (!e.shiftKey && (e.code === "KeyO" || e.code === "KeyC")) {
      e.preventDefault();
      if (!e.repeat) toggle(e.code === "KeyO");
      return true;
    }
    return false;
  }
  useEffect(() => {
    if (!main && !liveGroups) return;
    function handle(e: KeyboardEvent) {
      if (
        !(e.target instanceof Element) ||
        e.target.closest(
          "input,textarea,select,[contenteditable],dialog,[role=dialog],[role=menu],[role=slider],[role=combobox],[role=listbox],[role=tablist]",
        )
      )
        return;
      shortcut(e, false);
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  });
  return { bindings, eventCommand: (e: KeyboardEvent) => shortcut(e, true) };
}
