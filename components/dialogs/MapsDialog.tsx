"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import type { DrumMapData } from "@/lib/son-parser/types";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { midiNoteName } from "@/lib/notator/format";

interface MapsDialogProps {
  open: boolean;
  initialTab?: "universal" | "drum";
  getUniversalMap: (mapIndex: number) => number[] | null;
  onSetUniversalMap: (mapIndex: number, values: number[]) => void;
  onEditUniversalMap: (mapIndex: number, op: number) => number[] | null;
  initialDrumMap: DrumMapData | null;
  onSaveDrumMap: (map: DrumMapData) => void;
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
  getUniversalMap,
  onSetUniversalMap,
  onEditUniversalMap,
  initialDrumMap,
  onSaveDrumMap,
  onClose,
}: MapsDialogProps) {
  const [tab, setTab] = useState<"universal" | "drum">(initialTab);
  const [mapIndex, setMapIndex] = useState(0);
  const [values, setValues] = useState<number[]>(
    () =>
      getUniversalMap(0) ?? Array.from({ length: 128 }, (_, i) => i),
  );
  const [drawing, setDrawing] = useState(false);

  const [drumMap, setDrumMap] = useState<DrumMapData | null>(initialDrumMap);
  const [drumFilter, setDrumFilter] = useState("");

  const canvasRef = useRef<HTMLCanvasElement>(null);

  const switchMap = (idx: number) => {
    setMapIndex(idx);
    setValues(
      getUniversalMap(idx) ?? Array.from({ length: 128 }, (_, i) => i),
    );
  };

  // Draw 128-bar curve canvas
  const drawCurve = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;

    ctx.fillStyle = "#060a26";
    ctx.fillRect(0, 0, w, h);

    // Reference grid + diagonal identity line
    ctx.strokeStyle = "rgba(68, 102, 204, 0.25)";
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
    ctx.strokeStyle = "rgba(160, 176, 221, 0.2)";
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(w, 0);
    ctx.stroke();

    // 128 bars
    const barW = w / 128;
    for (let i = 0; i < 128; i++) {
      const v = values[i] ?? i;
      const barH = (v / 127) * (h - 6);
      ctx.fillStyle = i % 16 === 0 ? "#44ddff" : "#4488ff";
      ctx.fillRect(i * barW, h - barH, Math.max(1, barW - 0.5), barH);
    }
  }, [values]);

  useEffect(() => {
    if (tab === "universal") drawCurve();
  }, [tab, drawCurve]);

  const paintPoint = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const xFrac = Math.max(0, Math.min(0.999, (e.clientX - rect.left) / rect.width));
    const yFrac = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
    const idx = Math.floor(xFrac * 128);
    const val = Math.round(yFrac * 127);
    setValues((prev) => {
      const next = [...prev];
      next[idx] = val;
      return next;
    });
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
          {tab === "universal" ? (
            <button
              type="button"
              onClick={() => {
                onSetUniversalMap(mapIndex, values);
                onClose();
              }}
              className="notator-btn rounded border-notator-accent bg-notator-accent px-4 py-1 text-[10px] text-white"
              id="btn-save-universal-map"
            >
              Save Map {mapIndex}
            </button>
          ) : (
            <button
              type="button"
              disabled={!drumMap}
              onClick={() => {
                if (drumMap) onSaveDrumMap(drumMap);
                onClose();
              }}
              className="notator-btn rounded border-notator-accent bg-notator-accent px-4 py-1 text-[10px] text-white disabled:opacity-40"
              id="btn-save-drum-map"
            >
              Save Drum Map
            </button>
          )}
        </>
      }
    >
      {/* Tabs */}
      <div className="mb-3 flex gap-1 border-b border-notator-border pb-2">
        <button
          type="button"
          aria-pressed={tab === "universal"}
          onClick={() => setTab("universal")}
          className={`notator-btn rounded px-3 py-1 text-[10px] ${
            tab === "universal"
              ? "border-notator-accent bg-notator-highlight text-white"
              : "border-notator-border bg-notator-bg text-notator-text-dim"
          }`}
        >
          Universal Maps (0–4)
        </button>
        <button
          type="button"
          aria-pressed={tab === "drum"}
          onClick={() => setTab("drum")}
          className={`notator-btn rounded px-3 py-1 text-[10px] ${
            tab === "drum"
              ? "border-notator-accent bg-notator-highlight text-white"
              : "border-notator-border bg-notator-bg text-notator-text-dim"
          }`}
        >
          Drum Map (Slot 7)
        </button>
      </div>

      {tab === "universal" ? (
        <div className="space-y-2.5">
          {/* Map selector */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {[0, 1, 2, 3, 4].map((idx) => (
                <button
                  key={idx}
                  type="button"
                  aria-pressed={mapIndex === idx}
                  onClick={() => switchMap(idx)}
                  className={`notator-btn rounded px-2.5 py-1 text-[10px] ${
                    mapIndex === idx
                      ? "border-notator-accent bg-notator-highlight text-white"
                      : "border-notator-border bg-notator-bg text-notator-text-dim"
                  }`}
                >
                  Map {idx}
                </button>
              ))}
            </div>
            <span className="text-[9px] text-notator-text-dim">
              Click or drag to sculpt 0–127 curve
            </span>
          </div>

          <canvas
            ref={canvasRef}
            width={560}
            height={180}
            onMouseDown={(e) => {
              setDrawing(true);
              paintPoint(e);
            }}
            onMouseMove={(e) => {
              if (drawing) paintPoint(e);
            }}
            onMouseUp={() => setDrawing(false)}
            onMouseLeave={() => setDrawing(false)}
            className="w-full cursor-crosshair rounded border border-notator-border-bright"
            id="universal-map-canvas"
          />

          {/* Authentic 3.21 curve operations */}
          <div className="flex flex-wrap gap-1.5">
            {MAP_OPS.map(([op, label]) => (
              <button
                key={op}
                type="button"
                onClick={() => {
                  onSetUniversalMap(mapIndex, values);
                  const updated = onEditUniversalMap(mapIndex, op);
                  if (updated) setValues(updated);
                }}
                className="notator-btn rounded border-notator-border bg-notator-surface px-2.5 py-1 text-[10px] text-notator-text hover:border-notator-accent hover:text-notator-accent"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : drumMap ? (
        <div className="space-y-2">
          <input
            type="text"
            value={drumFilter}
            onChange={(e) => setDrumFilter(e.target.value)}
            placeholder="Filter by note name or drum name (e.g. Kick, Snare, C2)..."
            className="w-full rounded border border-notator-border bg-notator-bg px-2 py-1 text-[10px] text-notator-text outline-none focus:border-notator-accent"
          />
          <div className="max-h-64 overflow-y-auto rounded border border-notator-border">
            <table className="w-full border-collapse text-[10px]">
              <thead className="sticky top-0 bg-notator-surface text-[9px] uppercase text-notator-text-dim">
                <tr className="border-b border-notator-border">
                  <th className="px-2 py-1 text-left">In Note</th>
                  <th className="px-2 py-1 text-left">Drum Name (8c)</th>
                  <th className="px-2 py-1 text-right">Out Note</th>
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
                          maxLength={8}
                          value={name}
                          onChange={(e) => {
                            const names = [...drumMap.names];
                            names[i] = e.target.value.slice(0, 8);
                            setDrumMap({ ...drumMap, names });
                          }}
                          className="w-28 rounded border border-notator-border/60 bg-notator-bg px-1 py-0.5 text-[10px] text-notator-text"
                        />
                      </td>
                      <td className="px-2 py-0.5 text-right">
                        <input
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
                            setDrumMap({ ...drumMap, outNote });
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
