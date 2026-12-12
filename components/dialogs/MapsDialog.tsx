"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import type { SonDocument } from "@/lib/son-parser/wasm-adapter";
import { NOTEHEADS } from "@/lib/score/notation";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { midiNoteName } from "@/lib/notator/format";
import { useCanvasColors } from "@/components/tracks/useCanvasColors";

interface MapsDialogProps {
  open: boolean;
  initialTab?: "universal" | "drum";
  doc: SonDocument;
  onApplied: () => void;
  onClose: () => void;
}

const MAP_OPS: [number, string][] = [
  [0, "Invert"],
  [1, "Reverse"],
  [2, "Initialize"],
  [3, "Smooth"],
  [4, "Smooth Extrema"],
];

export function MapsDialog({
  open,
  initialTab = "universal",
  doc,
  onApplied,
  onClose,
}: MapsDialogProps) {
  const [tab, setTab] = useState<"universal" | "drum">(initialTab);
  const [mapIndex, setMapIndex] = useState(0);
  const [initial] = useState(() => ({
    curves: Array.from({ length: 5 }, (_, i) => doc.universalMap(i)),
    drum: doc.drumMap(),
  }));
  const [curves, setCurves] = useState(initial.curves);
  const [drums, setDrums] = useState(initial.drum);
  const [error, setError] = useState("");
  const [drumFilter, setDrumFilter] = useState("");
  const drawing = useRef<{ index: number; value: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const colors = useCanvasColors();
  const values = curves[mapIndex];
  const drumMap = drums && curves[4] ? { ...drums, outNote: curves[4] } : null;
  const updateCurve = (i: number, next: number[]) =>
    setCurves((old) => old.map((m, k) => (k === i ? next : m)));
  const changed =
    curves.some((m, i) => m !== initial.curves[i]) || drums !== initial.drum;
  const save = () => {
    try {
      // All map offsets belong to the same setup block. Validate names
      // before changing any curves. Map 5 shares its bytes with display pitch.
      if (
        drumMap &&
        (drums !== initial.drum || curves[4] !== initial.curves[4]) &&
        !doc.setDrumMap(drumMap)
      ) {
        throw new Error("Unable to store drum mapping in this song.");
      }
      for (const [i, curve] of curves.entries()) {
        if (!curve || curve === initial.curves[i] || (i === 4 && drumMap))
          continue;
        if (!doc.setUniversalMap(i, curve))
          throw new Error("Unable to save the selected map.");
      }
      onApplied();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  const changeAttr = (i: number, mask: number, next: number) => {
    if (!drums || i >= 127) return;
    const attr = [...drums.attr];
    attr[i] = (attr[i] & ~mask) | (next & mask);
    setDrums({ ...drums, attr });
  };

  // Draw 128-bar curve canvas
  const drawCurve = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !values) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;

    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, w, h);

    // Reference grid + diagonal identity line
    ctx.strokeStyle = colors.grid;
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const gx = (w * i) / 4;
      const gy = (h * i) / 4;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }
    ctx.strokeStyle = colors.bar;
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(w, 0);
    ctx.stroke();

    // 128 bars
    const barW = w / 128;
    for (let i = 0; i < 128; i++) {
      const v = values[i] ?? i;
      const barH = (v / 127) * (h - 6);
      ctx.fillStyle = i % 16 === 0 ? colors.active : colors.accent;
      ctx.fillRect(i * barW, h - barH, Math.max(1, barW - 0.5), barH);
    }
  }, [values, colors]);

  useEffect(() => {
    if (tab === "universal") drawCurve();
  }, [tab, drawCurve]);

  const paintPoint = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const xFrac = Math.max(
      0,
      Math.min(0.999, (e.clientX - rect.left) / rect.width),
    );
    const yFrac = Math.max(
      0,
      Math.min(1, 1 - (e.clientY - rect.top) / rect.height),
    );
    const idx = Math.floor(xFrac * 128);
    const val = Math.round(yFrac * 127);
    const prev = drawing.current ?? { index: idx, value: val };
    drawing.current = { index: idx, value: val };
    setCurves((old) =>
      old.map((m, i) => {
        if (!m || i !== mapIndex) return m;
        const next = [...m];
        const distance = Math.abs(idx - prev.index);
        for (let n = 0; n < distance; n++)
          next[prev.index + Math.sign(idx - prev.index) * n] = Math.round(
            prev.value + ((val - prev.value) * n) / distance,
          );
        next[idx] = val;
        return next;
      }),
    );
  };

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="Options — Universal Maps & Drum Map"
      widthClass="w-[620px]"
      id="maps-dialog"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px] text-notator-text-dim"
          >
            Close
          </button>
          <button
            type="button"
            className="notator-btn rounded border-notator-accent bg-notator-accent px-4 py-1 text-xs text-white disabled:opacity-40"
            disabled={!changed}
            onClick={save}
            id={
              tab === "universal"
                ? "btn-save-universal-map"
                : "btn-save-drum-map"
            }
          >
            Save maps
          </button>
        </>
      }
    >
      {error && (
        <p role="alert" className="mb-2 text-xs text-notator-amber">
          {error}
        </p>
      )}
      {/* Tabs */}
      <div className="mb-3 border-b border-notator-border pb-2">
        <SegmentedControl
          ariaLabel="Map editor type"
          value={tab}
          onChange={setTab}
          options={[
            { value: "universal", label: "Universal Maps (1–5)" },
            { value: "drum", label: "Drum Map (Slot 7)" },
          ]}
        />
      </div>

      {tab === "universal" && values ? (
        <div className="space-y-2.5">
          {/* Map selector */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {[0, 1, 2, 3, 4].map((idx) => (
                <button
                  key={idx}
                  type="button"
                  aria-pressed={mapIndex === idx}
                  onClick={() => setMapIndex(idx)}
                  className={`notator-btn rounded px-2.5 py-1 text-[10px] ${
                    mapIndex === idx
                      ? "border-notator-accent bg-notator-highlight text-white"
                      : "border-notator-border bg-notator-bg text-notator-text-dim"
                  }`}
                >
                  Map {idx + 1}
                </button>
              ))}
            </div>
            <span className="text-[9px] text-notator-text-dim">
              {mapIndex === 4
                ? "Shared with drum display pitches"
                : "Drag to edit values from 0 to 127"}
            </span>
          </div>

          <canvas
            ref={canvasRef}
            width={560}
            height={180}
            onPointerDown={(e) => {
              drawing.current = null;
              e.currentTarget.setPointerCapture(e.pointerId);
              paintPoint(e);
            }}
            onPointerMove={(e) => {
              if (
                drawing.current &&
                e.currentTarget.hasPointerCapture(e.pointerId)
              )
                paintPoint(e);
            }}
            onLostPointerCapture={() => {
              drawing.current = null;
            }}
            className="w-full touch-none cursor-crosshair rounded border border-notator-border-bright"
            id="universal-map-canvas"
          />

          {/* Authentic 3.21 curve operations */}
          <div className="flex flex-wrap gap-1.5">
            {MAP_OPS.map(([op, label]) => (
              <button
                key={op}
                type="button"
                onClick={() => {
                  updateCurve(mapIndex, doc.previewUniversalMap(values, op));
                }}
                className="notator-btn rounded border-notator-border bg-notator-surface px-2.5 py-1 text-[10px] text-notator-text hover:border-notator-accent hover:text-notator-accent"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : tab === "drum" && drumMap ? (
        <div className="space-y-2">
          <p className="text-[11px] text-notator-text-muted">
            Enable Mapped drums on a staff to use these names, pitches, symbols
            and voices. Display pitch shares Universal Map 5. Playback keeps the
            original MIDI keys.
          </p>
          <div className="flex flex-wrap gap-4 text-[11px]">
            {["Horizontal beams", "Percussion clef"].map((label, i) => (
              <label key={label} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={!(drumMap.globalFlags & (1 << i))}
                  onChange={(e) =>
                    setDrums({
                      ...drumMap,
                      globalFlags: e.target.checked
                        ? drumMap.globalFlags & ~(1 << i)
                        : drumMap.globalFlags | (1 << i),
                    })
                  }
                />
                {label}
              </label>
            ))}
          </div>
          <input
            type="text"
            value={drumFilter}
            onChange={(e) => setDrumFilter(e.target.value)}
            placeholder="Find a MIDI key or drum name"
            aria-label="Filter drum keys"
            className="w-full rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px] text-notator-text outline-none focus:border-notator-accent"
          />
          <div className="max-h-80 overflow-auto rounded border border-notator-border">
            <table className="w-full border-collapse text-[10px]">
              <thead className="sticky top-0 bg-notator-surface text-[9px] uppercase text-notator-text-dim">
                <tr className="border-b border-notator-border">
                  <th className="px-2 py-1 text-left">In Note</th>
                  <th className="px-2 py-1 text-left">Name (4)</th>
                  <th className="px-2 py-1 text-left">Head</th>
                  <th className="px-2 py-1 text-left">Voice</th>
                  <th className="px-2 py-1 text-right">Display</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-notator-border/30">
                {Array.from({ length: 128 }, (_, i) => {
                  const name = drumMap.names[i] ?? "";
                  const noteLbl = `${i} (${midiNoteName(i)})`;
                  if (
                    drumFilter &&
                    !name.toLowerCase().includes(drumFilter.toLowerCase()) &&
                    !noteLbl.toLowerCase().includes(drumFilter.toLowerCase())
                  ) {
                    return null;
                  }
                  return (
                    <tr key={i} className="hover:bg-notator-surface-hover/60">
                      <td className="px-2 py-0.5 tabular-nums text-notator-text-muted">
                        {noteLbl}
                      </td>
                      <td className="px-2 py-0.5">
                        <input
                          type="text"
                          maxLength={4}
                          aria-label={`Name for drum ${i}`}
                          value={name}
                          onChange={(e) => {
                            const names = [...drumMap.names];
                            names[i] = e.target.value.slice(0, 4);
                            setDrums({ ...drumMap, names });
                          }}
                          className="w-16 rounded border border-notator-border/60 bg-notator-bg px-1 py-0.5 text-[10px] text-notator-text"
                        />
                      </td>
                      <td className="px-2 py-0.5">
                        {i < 127 ? (
                          <select
                            className="max-w-36"
                            aria-label={`Head for drum ${i}`}
                            value={drumMap.attr[i] & 15}
                            onChange={(e) =>
                              changeAttr(i, 15, Number(e.target.value))
                            }
                          >
                            {NOTEHEADS.map(([, label], index) => (
                              <option value={index} key={index}>
                                {label}
                              </option>
                            ))}
                            {(drumMap.attr[i] & 15) > 13 && (
                              <option value={drumMap.attr[i] & 15}>
                                Stored {drumMap.attr[i] & 15}
                              </option>
                            )}
                          </select>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-2 py-0.5">
                        {i < 127 ? (
                          <select
                            aria-label={`Voice for drum ${i}`}
                            value={(drumMap.attr[i] >> 4) & 3}
                            onChange={(e) =>
                              changeAttr(i, 48, Number(e.target.value) << 4)
                            }
                          >
                            {[0, 1, 2, 3].map((v) => (
                              <option key={v} value={v}>
                                {v + 1}
                              </option>
                            ))}
                          </select>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-2 py-0.5 text-right">
                        <input
                          aria-label={`Display pitch for drum ${i}`}
                          type="number"
                          min={0}
                          max={127}
                          value={drumMap.outNote[i] ?? i}
                          onChange={(e) => {
                            const outNote = [...drumMap.outNote];
                            outNote[i] = Math.max(
                              0,
                              Math.min(127, Number(e.target.value)),
                            );
                            updateCurve(4, outNote);
                          }}
                          className="w-14 rounded border border-notator-border/60 bg-notator-bg px-1 py-0.5 text-right tabular-nums text-[10px] text-notator-accent"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="p-6 text-center text-notator-text-dim">
          This song does not have a Slot 7 setup block for Drum Maps. Run{" "}
          <strong>File → Upgrade to 3.21 Format</strong> first.
        </div>
      )}
    </NativeDialog>
  );
}
