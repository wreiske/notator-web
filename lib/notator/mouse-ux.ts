export interface MouseUxState {
  mouseAsSlider: boolean;
  dynamicMouse: boolean;
  swapMouseButtons: boolean;
}

export const DEFAULT_MOUSE_UX: MouseUxState = {
  mouseAsSlider: false,
  dynamicMouse: true,
  swapMouseButtons: false,
};

/** Normalize pointer `button` (0 left <-> 2 right) when `Swap Mouse Buttons` (`hdr 0x375 bit 2`) is active. */
export function normalizeMouseButton(button: number, swap: boolean): number {
  if (!swap) return button;
  if (button === 0) return 2;
  if (button === 2) return 0;
  return button;
}

/** Normalize pointer `buttons` bitmask (bit 0 primary <-> bit 1 secondary) when `Swap Mouse Buttons` is active. */
export function normalizeMouseButtonsMask(buttons: number, swap: boolean): number {
  if (!swap) return buttons;
  return ((buttons & 1) << 1) | ((buttons & 2) >> 1) | (buttons & ~3);
}

/** Apply `NOTATOR.PRG` `N:0x010d30` IKBD mouse acceleration: double `|delta| > 1`, preserve `+-1` precision. */
export function applyDynamicMouseDelta(delta: number, dynamicMouse: boolean): number {
  if (!dynamicMouse) return delta;
  return Math.abs(delta) > 1 ? delta * 2 : delta;
}

/**
 * Format ticks (or file ticks when `hiRes1536` divides by 2) as Notator SL 3.21's `hh mm ss.mmm`
 * time string (`C:0x38f68 -> C:0x39a74`: `half_ms = (|ticks| * 625) / bpm >> hiRes`).
 */
export function formatTicksAsMs(
  ticks: number,
  bpm: number,
  hiRes1536 = false,
  compact = true,
): string {
  const neg = ticks < 0;
  const safeBpm = Math.max(1, Math.round(bpm));
  const rawHalfMs = Math.floor((Math.abs(ticks) * 625) / safeBpm);
  const halfMs = hiRes1536 ? Math.floor(rawHalfMs / 2) : rawHalfMs;
  const hours = Math.floor(halfMs / 7_200_000);
  const remH = halfMs % 7_200_000;
  const mins = Math.floor(remH / 120_000);
  const remM = remH % 120_000;
  const secs = Math.floor(remM / 2_000);
  const ms = Math.floor((remM % 2_000) / 2);
  const msStr = String(ms).padStart(3, "0");
  const sStr = String(secs).padStart(2, "0");
  const mStr = String(mins).padStart(2, "0");
  const sign = neg ? "-" : "";
  if (compact && hours === 0) {
    return `${sign}${mStr}:${sStr}.${msStr}`;
  }
  return `${sign}${String(hours).padStart(2, "0")} ${mStr} ${sStr}.${msStr}`;
}
