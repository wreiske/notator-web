"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { SongData } from "@/lib/son-parser/types";
import { sourceLabel } from "@/lib/midi/source";
import { GM_INSTRUMENTS, GM_FAMILIES } from "@/lib/midi/gm-instruments";
import { SoundCanvasPanel } from "./SoundCanvasPanel";
import { U20BankPanel } from "./U20BankPanel";
import { K1BankPanel, CompanionBank } from "./K1BankPanel";
import { auditionLayers, type RoutedProfile } from "@/lib/midi/device-profile";
import { DeviceSetupPanel } from "./DeviceSetupPanel";
import { analyzeDeviceSetup } from "@/lib/midi/device-setup";
import { portInstrument, suggestChannelMap } from "@/lib/midi/auto-map";
import {
  readOpenMapMode,
  type OpeningMap,
  type OpenMapMode,
} from "@/lib/midi/opening-map";
import {
  autoMap,
  GM_KIT,
  localDevice,
  localVoice,
  mappedChannels,
  profileSource,
  sharedPatchWarning,
  routeChannels,
  setSound,
  stageLocalParts,
  songMap,
  type ChannelMap,
} from "@/lib/midi/channel-map";
import { SynthFallback } from "@/lib/midi/synth-fallback";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { SearchableSelect } from "@/components/ui/SearchableSelect";

interface ChannelMapEditorProps {
  song: SongData;
  exportHr16?: import("./Hr16BankPanel").Hr16Export;
  current: ChannelMap | null;
  initialPort?: number;
  outputIds?: (string | null)[];
  review?: { plan: OpeningMap; mode: OpenMapMode };
  startWithSuggestions: boolean;
  sharedSource?: boolean;
  onApply: (map: ChannelMap, mode: OpenMapMode) => void;
  onClose: () => void;
}

// GM program numbers in the picker start at 1. MIDI bytes start at 0.
const instrumentOptions = GM_INSTRUMENTS.map((label, index) => ({
  value: index + 1,
  label,
  group: GM_FAMILIES[Math.floor(index / 8)],
}));

export function ChannelMapEditor({
  song,
  exportHr16,
  current,
  initialPort,
  outputIds = [],
  review,
  startWithSuggestions,
  sharedSource,
  onApply,
  onClose,
}: ChannelMapEditorProps) {
  const original = song.channelConfig;
  // Freeze evidence for this edit. The player may move to another row
  // while the dialog is open.
  const [mode, setMode] = useState(() => review?.mode ?? readOpenMapMode());
  const [setup] = useState(
    () => review?.plan.setup ?? analyzeDeviceSetup(song),
  );
  const [suggestions] = useState(
    () => review?.plan.suggestions ?? suggestChannelMap(song, setup),
  );
  const [draft, setDraft] = useState(() => {
    if (review) return review.plan.map;
    const initial = current ?? songMap(original);
    return startWithSuggestions
      ? autoMap(initial, suggestions, original)
      : initial;
  });
  const [scanned, setScanned] = useState(startWithSuggestions || !!review);
  const [all, setAll] = useState(() => !suggestions.some((s) => s.used));
  const [loading, setLoading] = useState<number | null>(null);
  const [error, setError] = useState("");
  const preview = useRef<SynthFallback | null>(null);
  const previewId = useRef(0);
  const map = useMemo(
    () => routeChannels(draft, suggestions),
    [draft, suggestions],
  );
  const { config, drums, overrides, manual } = map;
  const active = suggestions.flatMap((s, ch) =>
    s.used || overrides.has(ch) || !!localVoice(map, ch) || s.hasProgramChange
      ? [ch]
      : [],
  );
  const ports = Array.from({ length: suggestions.length / 16 }, (_, i) => i);
  const [port, setPort] = useState(() => {
    if (
      initialPort !== undefined &&
      active.some((ch) => ch >> 4 === initialPort)
    )
      return initialPort;
    return (active[0] ?? 0) >> 4;
  });
  const channels = all
    ? Array.from({ length: 16 }, (_, i) => port * 16 + i)
    : active.filter((ch) => ch >> 4 === port);
  const conflicts = [...new Set(outputIds)].flatMap((id) => {
    if (!id) return [];
    const sources = active.filter(
      (ch) =>
        outputIds[ch >> 4] === id &&
        (suggestions[ch].used || suggestions[ch].hasProgramChange),
    );
    const warning = sharedPatchWarning(config, sources);
    return warning ? [warning] : [];
  });
  const matches = mappedChannels(map).filter((ch) => !manual.has(ch)).length;
  const replacing = suggestions.filter(
    (s, ch) => s.hasProgramChange && overrides.has(ch),
  ).length;
  const noSpare = ports.flatMap((p) => {
    const ch = 16 * p + GM_KIT;
    return !drums.has(ch) && config.channels[ch] === GM_KIT
      ? [sourceLabel(ch, suggestions.length)]
      : [];
  });

  useEffect(
    () => () => {
      previewId.current++;
      preview.current?.destroy();
      preview.current = null;
    },
    [],
  );

  // Audition in a separate browser synth, never on a connected device or
  // the live song's channel. Discard a late decode after a new selection.
  async function listen(ch: number, choice?: RoutedProfile, key?: number) {
    const id = ++previewId.current;
    setLoading(ch);
    setError("");
    const synth = (preview.current ??= new SynthFallback());
    const profile =
      choice ??
      (map.useProfiles
        ? map.profiles.find((p) => profileSource(map, p) === ch)
        : undefined);
    const local = localVoice(map, ch);
    const kit = local?.drum ?? drums.has(ch);
    const program = local?.gm ?? config.programs[ch];
    const bass = program >= 32 && program <= 39;
    const notes = kit ? [36, 42, 38, 46] : bass ? [40, 47] : [60, 67];
    try {
      synth.panic();
      await synth.init();
      if (id !== previewId.current) return;
      synth.resetControllers();
      if (profile?.gs || profile?.hr16Kit !== undefined) {
        const { gs, mix } = profile;
        // Listen with an isolated channel and the actual source keys. A
        // split outside middle C or a nonstandard drum kit may be silent
        // at the usual GM demonstration pitches.
        const valid = (n: number) => !mix || (n >= mix.low && n <= mix.high);
        const pads = (profile.triggers ?? []).filter(
          (k) => k.receive !== false && k.level !== 0 && valid(k.note),
        );
        const low = Math.max(mix?.low ?? 0, -(mix?.shift ?? 0));
        const high = Math.min(mix?.high ?? 127, 127 - (mix?.shift ?? 0));
        const selected =
          key !== undefined
            ? pads.filter((k) => k.note === key)
            : [...pads]
                .sort((a, b) => {
                  const rank = (n: number) => [36, 42, 38, 46].indexOf(n);
                  return (
                    (rank(a.note) < 0 ? 4 : rank(a.note)) -
                    (rank(b.note) < 0 ? 4 : rank(b.note))
                  );
                })
                .slice(0, 4);
        const rhythm = !gs || gs.rhythm;
        const keys = rhythm
          ? selected.map((k) => k.note)
          : [
              ...new Set(
                (gs.gm >= 32 && gs.gm <= 39 ? [40, 47] : [60, 67]).map((n) =>
                  Math.max(low, Math.min(high, n)),
                ),
              ),
            ].filter((n) => n <= high);
        if (!keys.length || mix?.level === 0) {
          setError("No audible keys in this part’s saved range and level.");
          return;
        }
        await synth.preloadForSong(
          rhythm ? selected.flatMap((k) => k.sampleProgram ?? []) : [gs.gm],
          selected.flatMap((k) => k.gm ?? []),
        );
        if (id !== previewId.current) return;
        synth.setProfiles([{ ...profile, channel: 0, port: 0 }]);
        synth.setChannelMix(0, mix?.level ?? 100, mix?.pan || 64);
        const now = synth.getAudioContext()!.currentTime;
        keys.forEach((n, i) => {
          const start = now + 0.025 + i * (rhythm ? 0.28 : 0.48);
          synth.noteOn(0, n, 98, start);
          synth.noteOff(0, n, start + (rhythm ? 0.22 : 0.44));
        });
        return;
      }
      const layers = profile?.layers ?? profile?.m1?.voices[profile.m1.initial]?.layers;
      if (profile && layers?.length) {
        await synth.preloadForSong(
          layers.filter((l) => l.drumKey === undefined && !l.k1?.oscillator).map((l) => l.gm),
          layers.flatMap((l) => (l.drumKey === undefined ? [] : [l.drumKey])),
        );
        if (id !== previewId.current) return;
        // Give the preview a finite key-up even on a latched M1 patch.
        // The staged program retains Hold for actual song playback.
        const previewLayers = layers.map((l) =>
          l.m1?.hold ? { ...l, m1: { ...l.m1, hold: false } } : l,
        );
        synth.setProfiles([{ ...profile, layers: previewLayers, channel: 0, port: 0 }]);
        if (profile.m1 && profile.mix) {
          synth.setChannelMix(0, profile.mix.level, profile.mix.pan);
        }
        const now = synth.getAudioContext()!.currentTime;
        for (const { note, velocity, offset, duration } of auditionLayers(
          layers,
          key,
        )) {
          const start = now + 0.03 + offset;
          synth.noteOn(0, note, velocity, start);
          synth.noteOff(0, note, start + duration);
        }
        return;
      }
      await synth.preloadForSong(kit ? [] : [program], kit ? notes : []);
      if (id !== previewId.current) return;
      const channel = kit ? GM_KIT : 0;
      if (!kit) synth.programChange(channel, program);
      const now = synth.getAudioContext()!.currentTime;
      notes.forEach((note, i) => {
        const start = now + i * (kit ? 0.16 : 0.32);
        synth.noteOn(channel, note, 98, start);
        synth.noteOff(channel, note, start + (kit ? 0.24 : 0.42));
      });
    } catch {
      if (id === previewId.current) setError("Audio preview unavailable.");
    } finally {
      if (id === previewId.current) setLoading(null);
    }
  }

  function update(next: ChannelMap) {
    previewId.current++;
    preview.current?.panic();
    setLoading(null);
    setError("");
    setDraft(next);
  }

  const bankActions = {
    listen: (p: RoutedProfile, note?: number) =>
      void listen(profileSource(map, p), p, note),
    stage: (parts: RoutedProfile[]) => {
      update(stageLocalParts(map, parts));
      if (parts.length) setPort(profileSource(map, parts[0]) >> 4);
    },
  };

  function mix(ch: number, key: "volumes" | "pans", value: number) {
    const values = [...config[key]];
    values[ch] = value;
    setDraft({ ...map, config: { ...config, [key]: values } });
  }

  return (
    <NativeDialog
      open
      onClose={onClose}
      title="MIDI Channel Map"
      subtitle="General MIDI"
      widthClass="w-[890px]"
      bodyClassName="p-0"
      id="channel-map-dialog"
      closeButtonId="channel-map-close"
      footer={
        <>
          <label className="mr-auto flex items-center gap-2 font-sans text-xs text-notator-text-muted max-sm:w-full">
            When opening songs
            <select
              className="h-8 rounded border border-notator-border-bright bg-notator-bg pl-2 text-notator-text"
              value={mode}
              onChange={(event) => setMode(event.target.value as OpenMapMode)}
            >
              <option value="ask">Ask if sounds differ</option>
              <option value="auto">Auto Map</option>
              <option value="original">Keep original</option>
            </select>
          </label>
          <button
            type="button"
            className="map-action max-sm:mr-auto"
            onClick={() => {
              update(songMap(original));
              setScanned(false);
            }}
            title="Restore the file’s programs, default mix and channel 10 drums"
            id="channel-map-reset"
          >
            Reset all
          </button>
          <button
            type="button"
            className="map-action"
            onClick={onClose}
            id="channel-map-cancel"
          >
            Cancel
          </button>
          <button
            type="button"
            className="map-action map-apply"
            onClick={() => onApply(map, mode)}
            id="channel-map-apply"
          >
            Apply
          </button>
        </>
      }
    >
      <div className="map-controls flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-notator-border px-3 py-3">
        <button
          type="button"
          id="channel-map-auto"
          className="map-action map-auto"
          onClick={() => {
            update(autoMap(map, suggestions, original));
            setScanned(true);
          }}
        >
          Auto Map all
        </button>
        <div
          className="order-last basis-full font-sans text-xs text-notator-text-muted sm:order-none sm:flex-1"
          role="status"
        >
          {error ||
            (scanned
              ? matches
                ? `${matches} channel${matches === 1 ? "" : "s"} matched. Press ▶ to preview a sound.`
                : "No new matches. Choose a sound manually or reset the map."
              : "Match tracks and devices. Press ▶ to listen.")}
        </div>
        <label className="ml-auto flex cursor-pointer items-center gap-2 text-notator-text-muted">
          <input
            type="checkbox"
            checked={all}
            onChange={(e) => setAll(e.target.checked)}
          />
          All 16 channels
        </label>
      </div>
      {sharedSource && setup.sysexCount > 0 && (
        <p className="px-3 py-2 font-sans text-xs text-notator-amber">
          Shared song. SysEx output to connected devices is blocked during
          playback.
        </p>
      )}
      {map.profiles.length > 0 && (
        <label className="flex cursor-pointer items-center gap-3 border-b border-notator-border bg-notator-bg px-3 py-2 font-sans text-xs">
          <input
            type="checkbox"
            checked={map.useProfiles}
            onChange={(e) => update({ ...map, useProfiles: e.target.checked })}
          />
          <span>
            <b>Use device settings in the built-in synth</b>
            <span className="mt-0.5 block text-notator-text-muted">
              Apply saved part levels, pan, key ranges and drum triggers to{" "}
              {map.profiles.length}{" "}
              {map.profiles.length === 1 ? "part" : "parts"}. Manual mix
              adjustments take priority. Original notes stay in the file.
            </span>
          </span>
        </label>
      )}
      <div className="map-banks">
      <DeviceSetupPanel
        setup={setup}
        exportHr16={exportHr16}
        source={song}
        actions={bankActions}
      >
        {setup.gs?.map((library, i) => (
          <SoundCanvasPanel
            key={i}
            library={library}
            source={song.soundCanvas}
            {...bankActions}
          />
        ))}
        {setup.u20?.map((library, i) => (
          <U20BankPanel key={i} library={library} {...bankActions} />
        ))}
        {setup.k1?.map((library, i) => (
          <K1BankPanel key={i} library={library} {...bankActions} />
        ))}
      </DeviceSetupPanel>
      <CompanionBank setup={setup} source={song} {...bankActions} />
      </div>
      {ports.length > 1 && (
        <div className="map-ports border-y border-notator-border bg-notator-bg px-3 py-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="font-sans text-xs font-medium text-notator-text-muted">
              Output port
            </span>
            <div
              role="group"
              aria-label="Output port"
              className="grid flex-1 grid-cols-6 gap-1 min-w-[238px]"
            >
              {ports.map((p) => {
                const label = "ABCDEF"[p];
                const count = active.filter((ch) => ch >> 4 === p).length;
                return (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={port === p}
                    id={`channel-map-port-${label}`}
                    aria-label={`Port ${label}, ${count} active channels`}
                    className="inline-flex min-h-9 items-center justify-center gap-1 rounded-md border border-notator-border font-mono text-xs text-notator-text-muted hover:bg-notator-surface-hover aria-pressed:border-notator-cyan aria-pressed:bg-notator-cyan/10 aria-pressed:text-notator-cyan"
                    onClick={() => {
                      update(map);
                      setPort(p);
                    }}
                  >
                    <b>{label}</b>
                    <span className="font-sans text-[10px] tabular-nums">
                      {count || "–"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          {conflicts.map((text) => (
            <p className="pt-2 font-sans text-xs text-notator-amber" key={text}>
              {text}
            </p>
          ))}
        </div>
      )}
      <div role="group" aria-label="MIDI channel assignments">
        {!channels.length && (
          <p className="px-3 py-5 text-center font-sans text-xs text-notator-text-muted">
            No active channels on port {"ABCDEF"[port]}.{" "}
            <button
              type="button"
              className="text-notator-cyan underline underline-offset-2"
              onClick={() => setAll(true)}
            >
              Show all 16
            </button>
          </p>
        )}
        {!!channels.length && (
          <div className="map-grid map-heading" aria-hidden="true">
            <span>CH</span>
            <span>Track names</span>
            <span>GM instrument</span>
            <span>Drums</span>
            <span>Volume</span>
            <span>Pan</span>
            <span />
          </div>
        )}
        {channels.map((ch) => {
          const s = suggestions[ch];
          const local = localVoice(map, ch);
          const kit = local?.drum ?? drums.has(ch);
          const pinned = !!local || overrides.has(ch);
          const src = sourceLabel(ch, suggestions.length);
          const dest = config.channels[ch] + 1;
          const name =
            s.names.join(", ") ||
            setup.channels[ch].devices.join(", ") ||
            (!s.used && portInstrument(song, port, ch & 15)) ||
            (s.hasProgramChange
              ? "Program only"
              : s.used
                ? "Unnamed"
                : "Unused");
          const label =
            local?.name ??
            (kit ? "Standard Kit" : GM_INSTRUMENTS[config.programs[ch]]);
          const mutedHint = pinned && !manual.has(ch) && s.fromMuted;
          const state = local
            ? localDevice(map, ch) + (kit ? "" : " · " + local.name)
            : pinned
              ? manual.has(ch)
                ? "Manual"
                : mutedHint
                  ? "From muted track"
                  : s.fromSetup
                    ? "Setup"
                    : s.fromComment
                      ? "Comment"
                      : "Auto"
              : s.conflict
                ? "Mixed"
                : "";
          return (
            <div
              key={ch}
              className="map-grid map-row"
              data-pinned={pinned}
              id={`channel-map-row-${ch}`}
              role="group"
              aria-label={`Channel ${src}, ${name}`}
            >
              <span
                className="map-source"
                title={`Source ${src}, GM output ${dest}`}
              >
                {src}
                {(ch & 15) + 1 !== dest && (
                  <span className="text-notator-amber">→{dest}</span>
                )}
              </span>
              <div className="map-names flex min-w-0 items-center gap-1.5">
                <span title={name} className="truncate text-notator-text-muted">
                  {name}
                </span>
                {state && (
                  <span
                    title={
                      mutedHint
                        ? "Suggested from a muted track. Check the sound before applying."
                        : undefined
                    }
                    className={`map-status text-[11px] ${pinned && !mutedHint ? "text-notator-green" : "text-notator-amber"}`}
                  >
                    {state}
                  </span>
                )}
              </div>
              <div className="map-patch flex min-w-0 items-center gap-1.5">
                <button
                  type="button"
                  className="map-small shrink-0"
                  title={`Preview ${label}`}
                  aria-label={`Preview ${label} on channel ${src}`}
                  onClick={() => void listen(ch)}
                >
                  {loading === ch ? "…" : "▶"}
                </button>
                {kit ? (
                  <span className="pl-1 font-bold text-notator-amber">
                    {local?.name || "Standard Kit"}
                  </span>
                ) : (
                  <SearchableSelect
                    options={instrumentOptions}
                    value={(local?.gm ?? config.programs[ch]) + 1}
                    onChange={(v) => update(setSound(map, ch, v - 1, original))}
                    placeholder="Search instruments…"
                    ariaLabel={`Channel ${src} instrument`}
                    id={`channel-map-program-${ch}`}
                  />
                )}
              </div>
              <button
                type="button"
                className="map-small map-kit"
                aria-pressed={kit}
                aria-label={`Channel ${src} drums`}
                title={kit ? "Switch to melodic" : "Use GM percussion"}
                onClick={() =>
                  update(
                    setSound(
                      map,
                      ch,
                      kit ? config.programs[ch] : "kit",
                      original,
                    ),
                  )
                }
                id={`channel-map-drum-${ch}`}
              >
                Kit
              </button>
              {(["volumes", "pans"] as const).map((key) => {
                const volume = key === "volumes";
                const value = config[key][ch];
                return (
                  <label
                    className={volume ? "map-volume" : "map-pan"}
                    key={key}
                  >
                    <span className="md:hidden">{volume ? "Vol" : "Pan"}</span>
                    <input
                      type="range"
                      min={0}
                      max={127}
                      value={value}
                      onChange={(e) => mix(ch, key, e.target.valueAsNumber)}
                      aria-label={`Channel ${src} ${volume ? "volume" : "pan"}`}
                      id={`channel-map-${volume ? "vol" : "pan"}-${ch}`}
                    />
                    <span className="w-6 text-right">
                      {volume
                        ? value
                        : value === 64
                          ? "C"
                          : value < 64
                            ? `L${64 - value}`
                            : `R${value - 64}`}
                    </span>
                  </label>
                );
              })}
              <button
                type="button"
                className="map-small map-revert"
                disabled={!pinned}
                aria-label={`Restore channel ${src} song sound`}
                title="Use the original song sound"
                onClick={() => update(setSound(map, ch, "original", original))}
              >
                ↶
              </button>
            </div>
          );
        })}
      </div>
      <div className="space-y-1 bg-notator-bg px-3 py-2.5 font-sans text-xs leading-relaxed text-notator-text-muted">
        {replacing > 0 && (
          <p className="text-notator-amber">
            Song program changes will be ignored on{" "}
            {replacing === 1 ? "channel" : "channels"}{" "}
            {suggestions
              .flatMap((s, i) =>
                s.hasProgramChange && overrides.has(i)
                  ? [sourceLabel(i, suggestions.length)]
                  : [],
              )
              .join(", ")}
            . Use ↶ to restore them.
          </p>
        )}
        {noSpare.length > 0 && (
          <p className="text-notator-amber">
            No free GM channel for {noSpare.join(", ")}. These parts will play
            drums on external GM devices and in MIDI exports.
          </p>
        )}
        <p>
          Applies to playback and full-song MIDI export for this session. Kits
          use GM channel 10. Your .SON file stays unchanged.
        </p>
      </div>
    </NativeDialog>
  );
}
