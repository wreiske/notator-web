import type { MuteGroup } from "@/lib/son-parser/wasm-adapter";

export type MemoryBank = "locators" | "groups";
export interface MemoryCommand {
  bank: MemoryBank;
  key: number;
  store: boolean;
}

export function memoryKey(
  e: Pick<
    KeyboardEvent,
    | "code"
    | "altKey"
    | "ctrlKey"
    | "metaKey"
    | "shiftKey"
    | "isComposing"
    | "defaultPrevented"
  >,
): MemoryCommand | null {
  if (
    e.ctrlKey ||
    e.metaKey ||
    e.isComposing ||
    e.defaultPrevented ||
    !/^F(?:[1-9]|10)$/.test(e.code)
  )
    return null;
  const key = Number(e.code.slice(1));
  if (!e.altKey && key < 3) return null;
  return { bank: e.altKey ? "groups" : "locators", key, store: e.shiftKey };
}

export function mutedNumbers(group: MuteGroup, upper: boolean) {
  const tracks: number[] = [];
  for (let i = 0; i < (upper ? 32 : 16); i++) {
    if ((i < 16 ? group.low : group.high) & (1 << (i % 16))) tracks.push(i + 1);
  }
  return tracks;
}

export function muteSummary(group: MuteGroup, upper: boolean) {
  const tracks = mutedNumbers(group, upper);
  if (!tracks.length) return "All tracks on";
  if (tracks.length === (upper ? 32 : 16)) return "All muted";
  const ranges: string[] = [];
  for (let i = 0; i < tracks.length; i++) {
    const first = tracks[i];
    while (tracks[i + 1] === tracks[i] + 1) i++;
    ranges.push(tracks[i] === first ? String(first) : first + "–" + tracks[i]);
  }
  return "Muted " + ranges.join(", ");
}

// Top-row digits form pairs. The keypad selects tracks separately.
// Keep the web player's standalone zero available for Start on laptops.
export class PatternDigits {
  private pending?: { digit: number; at: number; document: object };
  clear() {
    this.pending = undefined;
  }
  press(digit: number, at: number, document: object): number | null {
    const first = this.pending;
    this.clear();
    if (
      !Number.isInteger(digit) ||
      digit < 0 ||
      digit > 9 ||
      !Number.isFinite(at)
    )
      return null;
    if (
      first &&
      first.document === document &&
      at >= first.at &&
      at - first.at <= 1000
    )
      return first.digit * 10 + digit;
    if (digit === 0) return null;
    this.pending = { digit, at, document };
    return digit;
  }
}
