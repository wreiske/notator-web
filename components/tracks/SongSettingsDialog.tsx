"use client";

/** Song settings stored in the file: time signature, cycle, click, locators. */

import { useState } from "react";
import type { Transport } from "@/lib/son-parser/types";

interface SongSettingsDialogProps {
  timeSignature: [number, number];
  transport: Transport;
  ticksPerMeasure: number;
  onApply: (timeSignature: [number, number], transport: Transport) => void;
  onClose: () => void;
}

export function SongSettingsDialog({
  timeSignature,
  transport,
  ticksPerMeasure,
  onApply,
  onClose,
}: SongSettingsDialogProps) {
  const [num, setNum] = useState(timeSignature[0]);
  const [den, setDen] = useState(timeSignature[1]);
  const [t, setT] = useState(transport);
  const bar = (tick: number) => Math.floor(tick / ticksPerMeasure) + 1;
  const input =
    "w-16 rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-right tabular-nums text-notator-text";
  const check = (label: string, key: "cycle" | "autodrop" | "playClick" | "midiClick") => (
    <label className="flex items-center justify-between py-1">
      <span className="text-notator-text-dim">{label}</span>
      <input
        type="checkbox"
        checked={t[key]}
        onChange={(e) => setT({ ...t, [key]: e.target.checked })}
        id={`song-setting-${key}`}
      />
    </label>
  );
  const bars = (label: string, key: "leftLocator" | "rightLocator" | "countInTicks", base: number) => (
    <label className="flex items-center justify-between py-1">
      <span className="text-notator-text-dim">{label}</span>
      <input
        type="number"
        className={input}
        min={base}
        max={1300}
        value={base === 0 ? Math.floor(t[key] / ticksPerMeasure) : bar(t[key])}
        onChange={(e) =>
          setT({ ...t, [key]: Math.max(0, Number(e.target.value) - base) * ticksPerMeasure })
        }
        onKeyDown={(e) => e.stopPropagation()}
        id={`song-setting-${key}`}
      />
    </label>
  );

  return (
    <div className="notator-dialog-overlay" onClick={onClose} id="song-settings-overlay">
      <div
        className="notator-channel-map-dialog"
        style={{ width: 340 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="notator-dialog-titlebar">
          <span className="flex-1 font-bold tracking-wider">Song Settings</span>
          <button className="notator-dialog-close" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="px-4 py-3 text-[11px]">
          <label className="flex items-center justify-between py-1">
            <span className="text-notator-text-dim">SIGNATURE</span>
            <span className="flex items-center gap-1">
              <input
                type="number"
                className={input}
                style={{ width: 48 }}
                min={1}
                max={99}
                value={num}
                onChange={(e) => setNum(Number(e.target.value))}
                onKeyDown={(e) => e.stopPropagation()}
                id="song-setting-numerator"
              />
              /
              <select
                className="rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-notator-text"
                value={den}
                onChange={(e) => setDen(Number(e.target.value))}
                id="song-setting-denominator"
              >
                {[4, 8, 16].map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </span>
          </label>
          {check("CYCLE", "cycle")}
          {bars("LEFT LOCATOR (BAR)", "leftLocator", 1)}
          {bars("RIGHT LOCATOR (BAR)", "rightLocator", 1)}
          {check("AUTODROP", "autodrop")}
          {check("PLAY CLICK", "playClick")}
          {check("MIDI CLICK", "midiClick")}
          {bars("COUNT-IN (BARS)", "countInTicks", 0)}
        </div>
        <div className="flex justify-end gap-2 border-t border-notator-border px-3 py-2 text-[10px]">
          <button
            className="notator-btn rounded border-notator-border px-3 py-1 text-notator-text-dim"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            className="notator-btn rounded border-notator-accent px-3 py-1 text-notator-accent"
            id="song-settings-apply"
            onClick={() =>
              onApply([Math.max(1, Math.min(99, num)), den], {
                ...t,
                rightLocator: Math.max(t.rightLocator, t.leftLocator + ticksPerMeasure),
              })
            }
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}
