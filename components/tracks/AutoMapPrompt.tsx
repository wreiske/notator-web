"use client";

import { isLocalProfile } from "@/lib/midi/device-profile";
import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { sourceLabel } from "@/lib/midi/source";
import { GM_KIT, localDevice, localVoice, mappedChannels } from "@/lib/midi/channel-map";
import { getInstrumentName } from "@/lib/midi/gm-instruments";
import type { OpeningMap, OpenMapMode } from "@/lib/midi/opening-map";

export function AutoMapPrompt({
  plan: { map, suggestions, setup },
  songName,
  originalPrograms,
  onApply,
  onReview,
  onClose,
}: {
  plan: OpeningMap;
  songName: string;
  originalPrograms: number[];
  onApply: (mode: OpenMapMode) => void;
  onReview: (mode: OpenMapMode) => void;
  onClose: () => void;
}) {
  const [always, setAlways] = useState(false);
  const mode = always ? "auto" : "ask";
  const channels = mappedChannels(map);
  const count = channels.length;
  const replaced = channels.filter((ch) => map.overrides.has(ch) && suggestions[ch].hasProgramChange);
  const button =
    "min-h-10 rounded-md border border-notator-border-bright px-3 font-sans text-sm font-medium hover:bg-notator-surface-hover";
  return (
    <NativeDialog
      open
      title="Auto Map instruments?"
      id="auto-map-prompt"
      describedBy="auto-map-summary"
      widthClass="w-[540px]"
      bodyClassName="p-4 sm:p-5"
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className={button + " mr-auto"}
            onClick={onClose}
          >
            Keep original
          </button>
          <button
            type="button"
            className={button}
            onClick={() => onReview(mode)}
          >
            Review
          </button>
          <button
            type="button"
            className="min-h-10 rounded-md bg-notator-green px-3 font-sans text-sm font-semibold text-notator-text-inverse hover:brightness-110"
            onClick={() => onApply(mode)}
          >
            Auto Map
          </button>
        </>
      }
    >
      <div className="space-y-4 font-sans text-sm">
        <p
          id="auto-map-summary"
          className="leading-relaxed text-notator-text-muted"
        >
          {count === 1 ? "One channel" : count + " channels"} in{" "}
          <strong className="wrap-anywhere text-notator-text">
            {songName}
          </strong>{" "}
          {count === 1
            ? "may have the wrong sound."
            : "may have the wrong sounds."}{" "}
          Use these General MIDI matches from the track names and device setup?
        </p>
        {map.profiles.some(isLocalProfile) && (
          <p className="mb-2 text-xs text-notator-text-muted">
            The built-in synth approximates sounds from saved banks.
            External MIDI keeps the song’s original program numbers.
          </p>
        )}
        <ul className="divide-y divide-notator-border rounded-lg border border-notator-border bg-notator-bg">
          {channels.map((ch) => {
            const s = suggestions[ch];
            const label =
              (s.fromSetup && setup.channels[ch].devices[0]) || s.names[0];
            const from =
              (ch & 15) === GM_KIT
                ? "Standard Kit"
                : getInstrumentName(originalPrograms[ch]);
            const local = localVoice(map, ch);
            const to = local ? localDevice(map, ch) + " · " + local.name : map.drums.has(ch)
              ? "Standard Kit"
              : getInstrumentName(map.config.programs[ch]);
            return (
              <li
                key={ch}
                className="grid items-center gap-x-3 gap-y-1 px-3 py-2.5 sm:grid-cols-[8rem_1fr]"
              >
                <span
                  className="truncate text-xs font-medium"
                  title={s.names.join(", ")}
                >
                  <span className="mr-2 font-mono text-notator-text-dim">
                    Ch {sourceLabel(ch, originalPrograms.length)}
                  </span>
                  {label}
                </span>
                <span className="flex items-center gap-2 text-[13px]">
                  <span className="text-notator-text-dim">{from}</span>
                  <ArrowRight
                    size={14}
                    aria-hidden
                    className="shrink-0 text-notator-text-dim"
                  />
                  <span className="font-semibold text-notator-green">{to}</span>
                </span>
              </li>
            );
          })}
        </ul>
        <div className="space-y-1 text-xs leading-relaxed text-notator-text-muted">
          {replaced.length > 0 && (
            <p className="text-notator-amber">
              Auto Map will override the file’s program changes on{" "}
              {replaced.length === 1 ? "channel" : "channels"}{" "}
              {replaced.map((ch) => ch + 1).join(", ")}.
            </p>
          )}
          <p>
            Only playback and full-song MIDI export change. Your .SON file stays
            intact.
          </p>
        </div>
        <label className="flex cursor-pointer items-start gap-2.5">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0"
            checked={always}
            onChange={(e) => setAlways(e.target.checked)}
          />
          <span>
            Auto Map future songs on this device
            <span className="mt-0.5 block text-xs text-notator-text-dim">
              You can change this in MIDI Map.
            </span>
          </span>
        </label>
      </div>
    </NativeDialog>
  );
}
