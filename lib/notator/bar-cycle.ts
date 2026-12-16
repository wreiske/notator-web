import { signatureAtTick } from "./format";
import type { SignatureChange } from "../son-parser/types";

export interface BarCycleRange {
  left: number;
  right: number;
  barStart: number;
  barLength: number;
}

/**
 * Compute single-bar Cycle locators around an Event Editor cursor position
 * matching `CREATOR.RSC` `C:0x1a85c..0x1a8ec -> C:0x12342`:
 * - Snaps `fileTick` down to the active time-signature bar start (Slot 15 aware).
 * - Sets `barEnd = barStart + barLength`; if active `playheadViewTick > barEnd`,
 *   extends `right` past the playhead's bar so Cycle wraps cleanly (`C:0x1a8c0`).
 * - Returned `left`/`right`/`barStart`/`barLength` are in view ticks (`192 PPQ`).
 */
export function computeBarCycleLocators(
  fileTick: number,
  scale: number,
  signatures: SignatureChange[] | undefined,
  playheadViewTick?: number,
): BarCycleRange {
  const safeScale = Math.max(1, scale);
  const viewTick = Math.max(0, fileTick / safeScale);
  const sig = signatureAtTick(signatures, viewTick);
  const barLen = Math.max(1, sig.barTicks || 768);
  const barsElapsed = Math.floor(Math.max(0, viewTick - sig.tick) / barLen);
  const barStart = Math.round(sig.tick + barsElapsed * barLen);
  let barEnd = barStart + barLen;

  if (
    playheadViewTick !== undefined &&
    Number.isFinite(playheadViewTick) &&
    playheadViewTick > barEnd
  ) {
    const playSig = signatureAtTick(signatures, playheadViewTick);
    const playBarLen = Math.max(1, playSig.barTicks || 768);
    const playBars = Math.floor(Math.max(0, playheadViewTick - playSig.tick) / playBarLen);
    barEnd = Math.round(playSig.tick + (playBars + 1) * playBarLen);
  }

  return {
    left: barStart,
    right: Math.max(barStart + 1, barEnd - 1),
    barStart,
    barLength: barLen,
  };
}
