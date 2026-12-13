import type {
  AtariKey,
  KeyboardMacro,
  MacroBank,
} from "@/lib/son-parser/types";

// The reference machine uses US EmuTOS. Keep scan, modifiers and character
// separate. Shifted function keys have their own scan numbers, and numeric
// keypad digits are different commands from the top row.
const physical = new Map<string, [number, string, string]>();
const codes = new Map<number, string>();
function add(code: string, scan: number, plain = "", shifted = plain) {
  physical.set(code, [scan, plain, shifted]);
  codes.set(scan, code);
}
for (const [start, letters] of [
  [16, "QWERTYUIOP"],
  [30, "ASDFGHJKL"],
  [44, "ZXCVBNM"],
] as const) {
  Array.from(letters).forEach((name, i) =>
    add("Key" + name, start + i, name.toLowerCase(), name),
  );
}
Array.from("1234567890").forEach((d, i) =>
  add("Digit" + d, i + 2, d, "!@#$%^&*()"[i]),
);
[112, 109, 110, 111, 106, 107, 108, 103, 104, 105].forEach((n, i) =>
  add("Numpad" + i, n, String(i)),
);
for (let i = 0; i < 10; i++) {
  add("F" + (i + 1), 59 + i);
  codes.set(84 + i, "F" + (i + 1));
}
add("ArrowUp", 72);
add("ArrowLeft", 75);
add("ArrowRight", 77);
add("ArrowDown", 80);
add("Escape", 1, "\x1b");
add("Backspace", 14, "\b");
add("Enter", 28, "\r");
add("Space", 57, " ");
add("NumpadEnter", 114, "\r");
add("NumpadDecimal", 113, ".");
add("Minus", 12, "-", "_");
add("Equal", 13, "=", "+");
add("BracketLeft", 26, "[", "{");
add("BracketRight", 27, "]", "}");
add("Semicolon", 39, ";", ":");
add("Quote", 40, "'", '"');
add("Backquote", 41, "\x60", "~");
add("Backslash", 43, "\\", "|");
add("Comma", 51, ",", "<");
add("Period", 52, ".", ">");
add("Slash", 53, "/", "?");

export function atariKey(code: string, modifiers = 0): AtariKey | null {
  const found = physical.get(code);
  if (!found || !Number.isInteger(modifiers) || modifiers < 0 || modifiers > 15)
    return null;
  const [scan, plain, shifted] = found;
  const shift = !!(modifiers & 3);
  let ascii = (shift ? shifted : plain).charCodeAt(0) || 0;
  if (modifiers & 8) {
    if (!code.startsWith("Key") && code !== "Space") return null;
    if (code !== "Space") ascii = 0;
  } else if (modifiers & 4) {
    if (!code.startsWith("Key") && !code.startsWith("F")) return null;
    ascii &= 31;
  }
  return {
    scan: shift && scan >= 59 && scan <= 68 ? scan + 25 : scan,
    modifiers,
    ascii,
  };
}
export function keyId(k: AtariKey) {
  return [k.modifiers, k.scan, k.ascii].join(".");
}
export function keyLabel(k: AtariKey) {
  const code = codes.get(k.scan);
  const main =
    code
      ?.replace(/^(Key|Digit)/, "")
      .replace(/^Numpad/, "Pad ")
      .replace("Arrow", "") ?? "Scan " + k.scan;
  return [
    k.modifiers & 16 ? "Caps" : "",
    k.modifiers & 8 ? "Alt" : "",
    k.modifiers & 4 ? "Ctrl" : "",
    k.modifiers & 2 ? "L Shift" : "",
    k.modifiers & 1 ? "R Shift" : "",
    main,
  ]
    .filter(Boolean)
    .join(" + ");
}
export function keyForCharacter(c: string): AtariKey | null {
  for (const [code, [, a, b]] of physical) {
    if (code.startsWith("Numpad")) continue;
    if (c === a || c === b) return atariKey(code, c === a ? 0 : 2);
  }
  return null;
}
export function shiftMask(was: number, code: string, pressed: boolean) {
  const bit = code === "ShiftRight" ? 1 : code === "ShiftLeft" ? 2 : 0;
  return pressed ? was | bit : was & ~bit;
}
export function readKey(
  e: Pick<
    KeyboardEvent,
    "code" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey"
  >,
  held: number,
) {
  if (e.metaKey) return null;
  return atariKey(
    e.code,
    (e.shiftKey ? held || 2 : 0) | (e.altKey ? 8 : 0) | (e.ctrlKey ? 4 : 0),
  );
}
export function recordChord(
  e: Pick<
    KeyboardEvent,
    "code" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey"
  >,
) {
  return (
    e.code === "Space" && e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey
  );
}
// Reserve browser modifiers, playback, note entry, and common player keys.
// Right Shift is distinct from the left Shift used by the running player.
export function assignable(k: AtariKey) {
  const code = codes.get(k.scan);
  return (
    !!code &&
    ((k.modifiers === 1 && /^Key[A-Z]$/.test(code)) ||
      ((k.modifiers === 1 || k.modifiers === 2) && /^F[12]$/.test(code)))
  );
}
export type Destination = "events" | "matrix" | "rmg" | "hyper" | "normalize";
export interface MacroPlan {
  from: "main" | "events";
  location: "main" | "events" | "matrix";
  changes: Array<{ slot: number; name: string; pattern: boolean }>;
  slot: number;
  solo: number[];
  cycle: boolean;
  open?: Destination;
}
export interface MacroReview {
  plan?: MacroPlan;
  error?: string;
  description: string[];
}
export type KeyContext = { slot: number; tracks: number; events?: boolean };

export function trackNumber(
  k: AtariKey,
  slot: number,
  tracks: number,
): number | null {
  if (!k.modifiers && (k.scan === 72 || k.scan === 80))
    return Math.max(0, Math.min(tracks - 1, slot + (k.scan === 72 ? -1 : 1)));
  if (k.scan >= 103 && k.scan <= 112) {
    const number = k.ascii - 48;
    if (number >= 1 && number <= 9 && k.modifiers === 0) return number - 1;
    if (number >= 0 && number <= 6 && k.modifiers === 2) return 9 + number;
  }
  return null;
}
export function nameSequence(name: string, pattern = false): AtariKey[] | null {
  const letters = Array.from(name, keyForCharacter);
  if (!name.trim() || letters.length > 8 || letters.some((k) => !k))
    return null;
  return [
    atariKey(pattern ? "KeyN" : "Backspace", 2)!,
    atariKey("Escape")!,
    ...(letters as AtariKey[]),
    atariKey("Enter")!,
  ];
}

/** Translate known operations only. Never dispatch synthetic keys, pointer
 * events, nested macros, transport recording, file commands or device I/O.
 * Reject the whole sequence if even one command cannot be applied. */
export function reviewMacro(
  entry: KeyboardMacro,
  ctx: KeyContext,
): MacroReview {
  const description: string[] = [];
  const fail = (error: string) => ({ description, error });
  const from = ctx.events ? "events" : "main";
  const plan: MacroPlan = {
    from,
    location: from,
    changes: [],
    slot: ctx.slot,
    solo: [],
    cycle: false,
  };
  if (!entry.actions.length) return fail("Add a step first.");
  const keys: AtariKey[] = [];
  for (const a of entry.actions) {
    if (a.type !== "key")
      return fail(
        "Atari pointer and wait commands are available for inspection only.",
      );
    const code = codes.get(a.key.scan);
    const match = code && atariKey(code, a.key.modifiers);
    if (!match || keyId(match) !== keyId(a.key))
      return fail("This key needs an Atari keyboard layout.");
    keys.push(a.key);
  }
  let names: string[] | null = null,
    pattern = false;
  for (const k of keys) {
    const code = codes.get(k.scan)!;
    const plain = !k.modifiers;
    const shift = k.modifiers === 1 || k.modifiers === 2;
    if (names) {
      if (plain && code === "Escape") {
        names = [""];
        continue;
      }
      if (!names.length)
        return fail("Use Esc to clear the old name before typing.");
      if (plain && code === "Enter") {
        const name = names.join("").trimEnd();
        if (!name.trim()) return fail("Enter a name before Return.");
        plan.changes.push({ slot: plan.slot, name, pattern });
        description.push(
          (pattern ? "Name pattern" : "Name track " + (plan.slot + 1)) +
            " “" +
            name +
            "”",
        );
        names = null;
      } else if (plain && code === "Backspace") {
        if (names.length > 1) names.pop();
      } else if ((plain || shift) && k.ascii >= 32 && k.ascii < 127) {
        if (names.length > 8)
          return fail("Track and pattern names hold eight characters.");
        names.push(String.fromCharCode(k.ascii));
      } else return fail("Use letters, numbers or punctuation in a name.");
      continue;
    }
    if (plan.open && plan.open !== "events" && plan.open !== "matrix")
      return fail("Finish with the command that opens the window.");
    if (plan.location !== "main") {
      if (plain && code === "KeyE") {
        plan.location = "main";
        plan.open = undefined;
        description.push("Leave Events");
      } else if (plain && plan.open === "events" && code === "KeyK") {
        plan.open = plan.location = "matrix";
        description.push("Matrix");
      } else if (plain && code === "KeyJ") {
        plan.open = "hyper";
        description.push("Hyper Edit");
      } else return fail("This command is unavailable inside Events.");
      continue;
    }
    const slot = trackNumber(k, plan.slot, ctx.tracks);
    if (slot !== null) {
      plan.slot = slot;
      description.push("Track " + (slot + 1));
    } else if (shift && (code === "Backspace" || code === "KeyN")) {
      names = [];
      pattern = code === "KeyN";
    } else if (plain && code === "KeyO") {
      plan.solo.push(plan.slot);
      description.push("Solo " + (plan.slot + 1));
    } else if (plain && code === "KeyC") {
      plan.cycle = !plan.cycle;
      description.push("Toggle Cycle");
    } else if (plain && code === "KeyE") {
      plan.open = plan.location = "events";
      description.push("Events");
    } else if (plain && code === "KeyM") {
      plan.open = "rmg";
      description.push("Live faders");
    } else if (plain && code === "KeyJ") {
      plan.open = "hyper";
      description.push("Hyper Edit");
    } else if (plain && code === "KeyN") {
      plan.open = "normalize";
      description.push("Review Normalize");
    } else return fail("Unsupported player command · " + keyLabel(k));
  }
  if (names) return fail("Finish the name with Return.");
  if (plan.changes.length && (plan.open || plan.solo.length || plan.cycle))
    return fail(
      "Keep naming separate from opening windows and changing playback.",
    );
  return { plan, description };
}

/** The signature binds the user's approval to the reviewed actions, including
 * the exact page they start on. An updated song cannot change what runs. */
export function macroSignature(entry: KeyboardMacro, events: boolean) {
  return JSON.stringify([events, entry.trigger, entry.actions]);
}
export function remainingKeys(bank: MacroBank, trigger: AtariKey | null) {
  const old =
    trigger && bank.entries.find((m) => keyId(m.trigger) === keyId(trigger));
  const count =
    bank.capacity - bank.used + (old ? old.actions.length + 2 : 0) - 2;
  return count > 1 ? count : 0;
}

/** Shortcuts are enabled per open document, never persisted in a song,
 * a cloud revision or local storage. Recheck the bytes on every invocation. */
export class KeyBindings {
  private sessions = new WeakMap<object, Map<string, string>>();
  enabled(doc: object, entry: KeyboardMacro, events: boolean) {
    return (
      this.sessions.get(doc)?.get(keyId(entry.trigger)) ===
      macroSignature(entry, events)
    );
  }
  disable(doc: object, key: AtariKey) {
    this.sessions.get(doc)?.delete(keyId(key));
  }
  enable(doc: object, entry: KeyboardMacro, ctx: KeyContext) {
    if (!assignable(entry.trigger) || !reviewMacro(entry, ctx).plan)
      return false;
    const session = this.sessions.get(doc) ?? new Map<string, string>();
    session.set(keyId(entry.trigger), macroSignature(entry, !!ctx.events));
    this.sessions.set(doc, session);
    return true;
  }
  match(doc: { keyMacros(): MacroBank }, key: AtariKey, ctx: KeyContext) {
    const id = keyId(key);
    if (!this.sessions.get(doc)?.has(id)) return;
    let bank: MacroBank;
    try {
      bank = doc.keyMacros();
    } catch {
      this.disable(doc, key);
      return;
    }
    const current = bank.entries.find((m) => keyId(m.trigger) === id);
    if (
      !current ||
      (!this.enabled(doc, current, false) && !this.enabled(doc, current, true))
    ) {
      this.disable(doc, key);
      return;
    }
    if (this.enabled(doc, current, !!ctx.events))
      return reviewMacro(current, ctx).plan;
  }
}
