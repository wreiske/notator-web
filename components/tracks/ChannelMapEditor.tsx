"use client";

import { useState, useCallback, useMemo } from "react";
import type { ChannelConfig } from "@/lib/son-parser/types";
import { GM_INSTRUMENTS, GM_FAMILIES } from "@/lib/midi/gm-instruments";
import { NativeDialog } from "@/components/ui/NativeDialog";
import {
  SearchableSelect,
  type SearchableSelectOption,
} from "@/components/ui/SearchableSelect";

interface ChannelMapEditorProps {
  channelConfig: ChannelConfig;
  instrumentNames: string[];
  drumChannels: Set<number>;
  onApply: (config: ChannelConfig, drumChannels: Set<number>) => void;
  onClose: () => void;
}

export function ChannelMapEditor({
  channelConfig,
  instrumentNames,
  drumChannels: initialDrumChannels,
  onApply,
  onClose,
}: ChannelMapEditorProps) {
  const [programs, setPrograms] = useState<number[]>([
    ...channelConfig.programs,
  ]);
  const [volumes, setVolumes] = useState<number[]>([...channelConfig.volumes]);
  const [pans, setPans] = useState<number[]>([...channelConfig.pans]);
  const [drums, setDrums] = useState<Set<number>>(new Set(initialDrumChannels));

  const instrumentOptions: SearchableSelectOption[] = useMemo(() => {
    const opts: SearchableSelectOption[] = [];
    for (let i = 0; i < GM_INSTRUMENTS.length; i++) {
      const familyIdx = Math.floor(i / 8);
      opts.push({
        value: i,
        label: GM_INSTRUMENTS[i],
        group: GM_FAMILIES[familyIdx],
      });
    }
    return opts;
  }, []);

  const handleProgramChange = useCallback((ch: number, program: number) => {
    setPrograms((prev) => {
      const next = [...prev];
      next[ch] = program;
      return next;
    });
  }, []);

  const handleVolumeChange = useCallback((ch: number, volume: number) => {
    setVolumes((prev) => {
      const next = [...prev];
      next[ch] = volume;
      return next;
    });
  }, []);

  const handlePanChange = useCallback((ch: number, pan: number) => {
    setPans((prev) => {
      const next = [...prev];
      next[ch] = pan;
      return next;
    });
  }, []);

  const handleDrumToggle = useCallback((ch: number) => {
    setDrums((prev) => {
      const next = new Set(prev);
      if (next.has(ch)) next.delete(ch);
      else next.add(ch);
      return next;
    });
  }, []);

  const handleReset = useCallback(() => {
    setPrograms([...channelConfig.programs]);
    setVolumes([...channelConfig.volumes]);
    setPans([...channelConfig.pans]);
    setDrums(new Set(initialDrumChannels));
  }, [channelConfig, initialDrumChannels]);

  const handleApply = useCallback(() => {
    onApply(
      {
        channels: channelConfig.channels,
        programs,
        volumes,
        pans,
      },
      drums,
    );
  }, [channelConfig.channels, programs, volumes, pans, drums, onApply]);

  const panLabel = (pan: number) => {
    if (pan === 64) return "C";
    if (pan < 64) return `L${64 - pan}`;
    return `R${pan - 64}`;
  };

  return (
    <NativeDialog
      open
      onClose={onClose}
      title="MIDI Channel Map"
      widthClass="w-[760px]"
      bodyClassName="p-0"
      id="channel-map-dialog"
      closeButtonId="channel-map-close"
      footer={
        <>
          <button
            type="button"
            className="notator-btn channel-map-btn-secondary mr-auto"
            onClick={handleReset}
            id="channel-map-reset"
          >
            ↻ Reset
          </button>
          <button
            type="button"
            className="notator-btn channel-map-btn-secondary"
            onClick={onClose}
            id="channel-map-cancel"
          >
            Cancel
          </button>
          <button
            type="button"
            className="notator-btn channel-map-btn-primary"
            onClick={handleApply}
            id="channel-map-apply"
          >
            ✓ Apply
          </button>
        </>
      }
    >
      <div
        className="overflow-x-auto"
        role="region"
        aria-label="MIDI channel assignments"
        tabIndex={0}
      >
        <table className="channel-map-table min-w-[540px]">
          <thead>
            <tr className="channel-map-thead-row">
              <th className="channel-map-th channel-map-th-ch">CH</th>
              <th className="channel-map-th channel-map-th-name">NAME</th>
              <th className="channel-map-th channel-map-th-inst">INSTRUMENT</th>
              <th className="channel-map-th channel-map-th-drum">DRUM</th>
              <th className="channel-map-th channel-map-th-vol">VOL</th>
              <th className="channel-map-th channel-map-th-pan">PAN</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 16 }, (_, ch) => {
              const isDrum = drums.has(ch);
              const instName = instrumentNames[ch] || "";

              return (
                <tr
                  key={ch}
                  className={`channel-map-tr ${isDrum ? "channel-map-tr-drum" : ""}`}
                  id={`channel-map-row-${ch}`}
                >
                  <td className="channel-map-td channel-map-td-ch">
                    <span className="channel-map-ch-badge">{ch + 1}</span>
                  </td>
                  <td
                    className="channel-map-td channel-map-td-name"
                    title={instName}
                  >
                    {instName || "—"}
                  </td>
                  <td className="channel-map-td channel-map-td-inst">
                    {isDrum ? (
                      <span className="channel-map-drum-label">
                        🥁 Standard Kit
                      </span>
                    ) : (
                      <SearchableSelect
                        options={instrumentOptions}
                        value={programs[ch] ?? 0}
                        onChange={(v) => handleProgramChange(ch, v)}
                        placeholder="Search instruments…"
                        id={`channel-map-program-${ch}`}
                      />
                    )}
                  </td>
                  <td className="channel-map-td channel-map-td-drum">
                    <button
                      type="button"
                      aria-pressed={isDrum}
                      className={`channel-map-drum-btn ${isDrum ? "channel-map-drum-active" : ""}`}
                      onClick={() => handleDrumToggle(ch)}
                      title={isDrum ? "Switch to melodic" : "Switch to drums"}
                      id={`channel-map-drum-${ch}`}
                    >
                      🥁
                    </button>
                  </td>
                  <td className="channel-map-td channel-map-td-slider">
                    <div className="channel-map-slider-wrap">
                      <input
                        type="range"
                        min={0}
                        max={127}
                        value={volumes[ch] ?? 100}
                        onChange={(e) =>
                          handleVolumeChange(ch, parseInt(e.target.value, 10))
                        }
                        className="channel-map-slider"
                        aria-label={`Channel ${ch + 1} volume`}
                        id={`channel-map-vol-${ch}`}
                      />
                      <span className="channel-map-slider-val">
                        {volumes[ch] ?? 100}
                      </span>
                    </div>
                  </td>
                  <td className="channel-map-td channel-map-td-slider">
                    <div className="channel-map-slider-wrap">
                      <input
                        type="range"
                        min={0}
                        max={127}
                        value={pans[ch] ?? 64}
                        onChange={(e) =>
                          handlePanChange(ch, parseInt(e.target.value, 10))
                        }
                        className="channel-map-slider"
                        aria-label={`Channel ${ch + 1} pan`}
                        id={`channel-map-pan-${ch}`}
                      />
                      <span className="channel-map-slider-val">
                        {panLabel(pans[ch] ?? 64)}
                      </span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </NativeDialog>
  );
}
