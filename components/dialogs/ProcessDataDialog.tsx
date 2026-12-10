"use client";

import { useState } from "react";
import type {
  AttrFilterMode,
  NoteAttrParams,
  ProcessDataParams,
  QuantizeModeName,
  Track,
} from "@/lib/son-parser/types";
import { NativeDialog } from "@/components/ui/NativeDialog";

interface ProcessDataDialogProps {
  open: boolean;
  initialTab?: "data" | "attrs";
  track: Track | null;
  leftLocator: number;
  rightLocator: number;
  onApplyProcessData: (params: ProcessDataParams) => void;
  onApplyNoteAttrs: (params: NoteAttrParams) => void;
  onClose: () => void;
}

const QUANTIZE_NAMES = [
  "1/4",
  "1/6",
  "1/8",
  "1/12",
  "1/16",
  "1/24",
  "1/32",
  "1/48",
  "1/64",
  "1/96",
  "off",
];

const QUANTIZE_MODES: [QuantizeModeName, string][] = [
  ["musicalI", "Musical I"],
  ["musicalII", "Musical II"],
  ["capture", "Capture"],
  ["onAndOff", "On & Off"],
  ["on", "Note On"],
  ["all", "All"],
];

export function ProcessDataDialog({
  open,
  initialTab = "data",
  track,
  leftLocator,
  rightLocator,
  onApplyProcessData,
  onApplyNoteAttrs,
  onClose,
}: ProcessDataDialogProps) {
  const [tab, setTab] = useState<"data" | "attrs">(initialTab);

  // Process Data state
  const [pd, setPd] = useState<ProcessDataParams>({
    channel: track?.params.channel ?? 1,
    quantizeIdx: track?.params.quantize ?? 4,
    quantizeMode: "musicalII",
    transpose: 0,
    velocityOff: 0,
    compress: 0,
    keyLowest: 0,
    keyHighest: 127,
    delay: 0,
    rangeStart: leftLocator,
    rangeEnd: rightLocator > leftLocator ? rightLocator : 768 * 4,
    crescStart: 64,
    crescEnd: 115,
    groove: 0,
    enChannel: false,
    enQuantize: false,
    enTranspose: false,
    enVelocity: false,
    enCompress: false,
    enKeyRange: false,
    enDelay: false,
    enRange: false,
    enCrescendo: false,
    enSubtickReset: false,
    enGroove: false,
  });

  // Process Note Attributes state
  const [na, setNa] = useState<NoteAttrParams>({
    channelEqual: null,
    pitchMode: "all",
    pitchLo: 0,
    pitchHi: 127,
    pitchAnyOctave: false,
    velocityMode: "all",
    velocityLo: 1,
    velocityHi: 127,
    positionMode: "all",
    positionStart: leftLocator,
    positionEnd: rightLocator > leftLocator ? rightLocator : 768 * 4,
    lengthMode: "all",
    lengthLo: 0,
    lengthHi: 768,
    attr1Enharmonic: null,
    attr6Dir: null,
    attr7Stem: null,
    attr8Glyph: null,
  });

  const handleLoadFromTrack = () => {
    if (!track) return;
    const p = track.params;
    const grooveSigned = p.groove > 127 ? p.groove - 256 : p.groove;
    setPd((prev) => ({
      ...prev,
      channel: p.channel || 1,
      enChannel: p.channel > 0,
      quantizeIdx: p.quantize,
      enQuantize: p.quantize !== 10,
      transpose: p.transpose,
      enTranspose: p.transpose !== 0,
      velocityOff: p.velocity,
      enVelocity: p.velocity !== 0,
      compress: p.compress,
      enCompress: p.compress !== 0,
      keyLowest: p.lowestNote,
      keyHighest: p.highestNote,
      enKeyRange: p.lowestNote > 0 || p.highestNote < 127,
      delay: p.delay,
      enDelay: p.delay !== 0,
      groove: grooveSigned,
      enGroove: grooveSigned !== 0,
    }));
  };

  const inp =
    "w-16 rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-right text-[10px] tabular-nums text-notator-text";
  const sel =
    "rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px] text-notator-text";

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="Functions — Process Track"
      subtitle={track ? `T${track.trackIndex + 1}: ${track.name}` : undefined}
      widthClass="w-[560px]"
      id="process-data-dialog"
      footer={
        <>
          {tab === "data" && track && (
            <button
              type="button"
              onClick={handleLoadFromTrack}
              className="notator-btn mr-auto rounded border-notator-cyan/70 bg-notator-cyan/10 px-3 py-1 text-[10px] text-notator-cyan hover:bg-notator-cyan/20"
            >
              From Track Params
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px] text-notator-text-dim"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!track}
            onClick={() => {
              if (tab === "data") onApplyProcessData(pd);
              else onApplyNoteAttrs(na);
              onClose();
            }}
            className="notator-btn rounded border-notator-accent bg-notator-accent px-4 py-1 text-[10px] text-white disabled:opacity-40"
            id="btn-apply-process"
          >
            Process Track
          </button>
        </>
      }
    >
      {/* Tabs */}
      <div className="mb-3 flex gap-1 border-b border-notator-border pb-2">
        <button
          type="button"
          aria-pressed={tab === "data"}
          onClick={() => setTab("data")}
          className={`notator-btn rounded px-3 py-1 text-[10px] ${
            tab === "data"
              ? "border-notator-accent bg-notator-highlight text-white"
              : "border-notator-border bg-notator-bg text-notator-text-dim"
          }`}
        >
          Process Data
        </button>
        <button
          type="button"
          aria-pressed={tab === "attrs"}
          onClick={() => setTab("attrs")}
          className={`notator-btn rounded px-3 py-1 text-[10px] ${
            tab === "attrs"
              ? "border-notator-accent bg-notator-highlight text-white"
              : "border-notator-border bg-notator-bg text-notator-text-dim"
          }`}
        >
          Process Note Attributes
        </button>
      </div>

      {tab === "data" ? (
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
            <span className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={!!pd.enChannel}
                onChange={(e) => setPd({ ...pd, enChannel: e.target.checked })}
              />
              Channel
            </span>
            <input
              type="number"
              min={1}
              max={16}
              value={pd.channel ?? 1}
              onChange={(e) =>
                setPd({
                  ...pd,
                  channel: Number(e.target.value),
                  enChannel: true,
                })
              }
              className={inp}
            />
          </label>

          <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
            <span className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={!!pd.enTranspose}
                onChange={(e) =>
                  setPd({ ...pd, enTranspose: e.target.checked })
                }
              />
              Transpose
            </span>
            <input
              type="number"
              min={-96}
              max={96}
              value={pd.transpose ?? 0}
              onChange={(e) =>
                setPd({
                  ...pd,
                  transpose: Number(e.target.value),
                  enTranspose: true,
                })
              }
              className={inp}
            />
          </label>

          <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
            <span className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={!!pd.enVelocity}
                onChange={(e) => setPd({ ...pd, enVelocity: e.target.checked })}
              />
              Velocity +/-
            </span>
            <input
              type="number"
              min={-127}
              max={127}
              value={pd.velocityOff ?? 0}
              onChange={(e) =>
                setPd({
                  ...pd,
                  velocityOff: Number(e.target.value),
                  enVelocity: true,
                })
              }
              className={inp}
            />
          </label>

          <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
            <span className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={!!pd.enCompress}
                onChange={(e) => setPd({ ...pd, enCompress: e.target.checked })}
              />
              Compress
            </span>
            <select
              value={pd.compress ?? 0}
              onChange={(e) =>
                setPd({
                  ...pd,
                  compress: Number(e.target.value),
                  enCompress: true,
                })
              }
              className={sel}
            >
              <option value={-2}>-1:4</option>
              <option value={-1}>-1:2</option>
              <option value={0}>---</option>
              <option value={1}>1:2</option>
              <option value={2}>1:4</option>
              <option value={3}>1:8</option>
              <option value={4}>fix</option>
            </select>
          </label>

          <div className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1 sm:col-span-2">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={!!pd.enQuantize}
                onChange={(e) => setPd({ ...pd, enQuantize: e.target.checked })}
              />
              Quantize
            </label>
            <div className="flex items-center gap-1.5">
              <select
                value={pd.quantizeIdx ?? 4}
                onChange={(e) =>
                  setPd({
                    ...pd,
                    quantizeIdx: Number(e.target.value),
                    enQuantize: true,
                  })
                }
                className={sel}
              >
                {QUANTIZE_NAMES.map((q, i) => (
                  <option key={q} value={i}>
                    {q}
                  </option>
                ))}
              </select>
              <select
                value={pd.quantizeMode ?? "musicalII"}
                onChange={(e) =>
                  setPd({
                    ...pd,
                    quantizeMode: e.target.value as QuantizeModeName,
                    enQuantize: true,
                  })
                }
                className={sel}
              >
                {QUANTIZE_MODES.map(([val, lbl]) => (
                  <option key={val} value={val}>
                    {lbl}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
            <span className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={!!pd.enDelay}
                onChange={(e) => setPd({ ...pd, enDelay: e.target.checked })}
              />
              Delay (ticks)
            </span>
            <input
              type="number"
              min={-768}
              max={768}
              value={pd.delay ?? 0}
              onChange={(e) =>
                setPd({ ...pd, delay: Number(e.target.value), enDelay: true })
              }
              className={inp}
            />
          </label>

          <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
            <span className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={!!pd.enSubtickReset}
                onChange={(e) =>
                  setPd({ ...pd, enSubtickReset: e.target.checked })
                }
              />
              Reset Subticks
            </span>
            <span className="text-[9px] text-notator-text-dim">1/1536→768</span>
          </label>

          <div className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1 sm:col-span-2">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={!!pd.enKeyRange}
                onChange={(e) => setPd({ ...pd, enKeyRange: e.target.checked })}
              />
              Key Range Filter
            </label>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={0}
                max={127}
                value={pd.keyLowest ?? 0}
                onChange={(e) =>
                  setPd({
                    ...pd,
                    keyLowest: Number(e.target.value),
                    enKeyRange: true,
                  })
                }
                className={inp}
              />
              <span>–</span>
              <input
                type="number"
                min={0}
                max={127}
                value={pd.keyHighest ?? 127}
                onChange={(e) =>
                  setPd({
                    ...pd,
                    keyHighest: Number(e.target.value),
                    enKeyRange: true,
                  })
                }
                className={inp}
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1 sm:col-span-2">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={!!pd.enRange}
                onChange={(e) => setPd({ ...pd, enRange: e.target.checked })}
              />
              Tick Range
            </label>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={0}
                value={pd.rangeStart ?? 0}
                onChange={(e) =>
                  setPd({
                    ...pd,
                    rangeStart: Number(e.target.value),
                    enRange: true,
                  })
                }
                className="w-20 rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-right text-[10px]"
              />
              <span>–</span>
              <input
                type="number"
                min={0}
                value={pd.rangeEnd ?? 3072}
                onChange={(e) =>
                  setPd({
                    ...pd,
                    rangeEnd: Number(e.target.value),
                    enRange: true,
                  })
                }
                className="w-20 rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-right text-[10px]"
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1 sm:col-span-2">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={!!pd.enCrescendo}
                onChange={(e) =>
                  setPd({ ...pd, enCrescendo: e.target.checked })
                }
              />
              Velocity Crescendo
            </label>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={1}
                max={127}
                value={pd.crescStart ?? 64}
                onChange={(e) =>
                  setPd({
                    ...pd,
                    crescStart: Number(e.target.value),
                    enCrescendo: true,
                  })
                }
                className={inp}
              />
              <span>→</span>
              <input
                type="number"
                min={1}
                max={127}
                value={pd.crescEnd ?? 115}
                onChange={(e) =>
                  setPd({
                    ...pd,
                    crescEnd: Number(e.target.value),
                    enCrescendo: true,
                  })
                }
                className={inp}
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-notator-text-dim">
            Note Selection Filter
          </div>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            <div className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
              <span>Pitch</span>
              <div className="flex items-center gap-1">
                <select
                  value={na.pitchMode ?? "all"}
                  onChange={(e) =>
                    setNa({
                      ...na,
                      pitchMode: e.target.value as AttrFilterMode,
                    })
                  }
                  className={sel}
                >
                  <option value="all">All</option>
                  <option value="equal">Equal</option>
                  <option value="inside">Inside</option>
                  <option value="outside">Outside</option>
                </select>
                <input
                  type="number"
                  min={0}
                  max={127}
                  value={na.pitchLo ?? 0}
                  onChange={(e) =>
                    setNa({ ...na, pitchLo: Number(e.target.value) })
                  }
                  className="w-12 rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-right text-[10px]"
                />
                <input
                  type="number"
                  min={0}
                  max={127}
                  value={na.pitchHi ?? 127}
                  onChange={(e) =>
                    setNa({ ...na, pitchHi: Number(e.target.value) })
                  }
                  className="w-12 rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-right text-[10px]"
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
              <span>Velocity</span>
              <div className="flex items-center gap-1">
                <select
                  value={na.velocityMode ?? "all"}
                  onChange={(e) =>
                    setNa({
                      ...na,
                      velocityMode: e.target.value as AttrFilterMode,
                    })
                  }
                  className={sel}
                >
                  <option value="all">All</option>
                  <option value="equal">Equal</option>
                  <option value="inside">Inside</option>
                  <option value="outside">Outside</option>
                </select>
                <input
                  type="number"
                  min={1}
                  max={127}
                  value={na.velocityLo ?? 1}
                  onChange={(e) =>
                    setNa({ ...na, velocityLo: Number(e.target.value) })
                  }
                  className="w-12 rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-right text-[10px]"
                />
                <input
                  type="number"
                  min={1}
                  max={127}
                  value={na.velocityHi ?? 127}
                  onChange={(e) =>
                    setNa({ ...na, velocityHi: Number(e.target.value) })
                  }
                  className="w-12 rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-right text-[10px]"
                />
              </div>
            </div>
          </div>

          <div className="text-[10px] font-bold uppercase tracking-wider text-notator-text-dim pt-1">
            Score Notation Attributes to Set
          </div>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
              <span>Enharmonic</span>
              <select
                value={na.attr1Enharmonic ?? ""}
                onChange={(e) =>
                  setNa({
                    ...na,
                    attr1Enharmonic:
                      e.target.value === "" ? null : Number(e.target.value),
                  })
                }
                className={sel}
              >
                <option value="">(Unchanged)</option>
                <option value={0}>Default</option>
                <option value={1}>Sharp ♯</option>
                <option value={2}>Flat ♭</option>
                <option value={3}>Natural ♮</option>
              </select>
            </label>

            <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
              <span>Stem Direction</span>
              <select
                value={na.attr6Dir ?? ""}
                onChange={(e) =>
                  setNa({
                    ...na,
                    attr6Dir:
                      e.target.value === "" ? null : Number(e.target.value),
                  })
                }
                className={sel}
              >
                <option value="">(Unchanged)</option>
                <option value={0}>Auto</option>
                <option value={1}>Up</option>
                <option value={2}>Down</option>
              </select>
            </label>

            <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
              <span>Hide Stem</span>
              <select
                value={na.attr7Stem ?? ""}
                onChange={(e) =>
                  setNa({
                    ...na,
                    attr7Stem:
                      e.target.value === "" ? null : Number(e.target.value),
                  })
                }
                className={sel}
              >
                <option value="">(Unchanged)</option>
                <option value={0}>Show Stem</option>
                <option value={1}>No Stem</option>
              </select>
            </label>

            <label className="flex items-center justify-between rounded border border-notator-border/50 bg-notator-surface/50 px-2 py-1">
              <span>Notehead Glyph</span>
              <select
                value={na.attr8Glyph ?? ""}
                onChange={(e) =>
                  setNa({
                    ...na,
                    attr8Glyph:
                      e.target.value === "" ? null : Number(e.target.value),
                  })
                }
                className={sel}
              >
                <option value="">(Unchanged)</option>
                <option value={0}>Normal</option>
                <option value={1}>Cross (×)</option>
                <option value={2}>Diamond (◇)</option>
                <option value={3}>Slash (/)</option>
              </select>
            </label>
          </div>
        </div>
      )}
    </NativeDialog>
  );
}
