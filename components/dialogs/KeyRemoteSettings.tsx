import type { SongFlags } from "@/lib/son-parser/types";
import { remoteKeys, remotePitch } from "@/lib/midi/key-remote";

export function KeyRemoteSettings({
  flags,
  onChange,
  polling = false,
  onPollingChange,
}: {
  flags: SongFlags;
  onChange: (flags: SongFlags) => void;
  polling?: boolean;
  onPollingChange?: (enabled: boolean) => void;
}) {
  const base = flags.remoteBasicNote ?? 36;
  const pedal = flags.dropControlCc ?? 65;
  return (
    <fieldset className="space-y-2.5 rounded border border-notator-border p-3 text-xs">
      <label className="flex items-center gap-2 font-semibold">
        <input
          type="checkbox"
          id="flag-midiRemoteControl"
          checked={flags.midiRemoteControl}
          onChange={(e) => {
            const enabled = e.currentTarget.checked;
            const init = enabled && !base && !pedal;
            onChange({
              ...flags,
              midiRemoteControl: enabled,
              remoteBasicNote: init ? 36 : base,
              dropControlCc: init ? 65 : pedal,
            });
          }}
        />
        MIDI Key Remote
      </label>
      {flags.midiRemoteControl && (
        <>
          <p className="text-notator-text-dim">
            These keys control the player. Thru and recording skip them. Record
            starts a new take on the selected track. Use Drop to merge.
          </p>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2">
              Basic note
              <select
                value={base}
                onChange={(e) =>
                  onChange({
                    ...flags,
                    remoteBasicNote: Number(e.target.value),
                  })
                }
                className="rounded border border-notator-border bg-notator-bg px-2 py-1 tabular-nums"
              >
                {base > 117 && (
                  <option value={base}>{base} (partial range)</option>
                )}
                {Array.from({ length: 118 }, (_, n) => (
                  <option key={n} value={n}>
                    {remotePitch(n)} · {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2">
              Drop pedal
              <select
                value={pedal}
                onChange={(e) =>
                  onChange({ ...flags, dropControlCc: Number(e.target.value) })
                }
                className="rounded border border-notator-border bg-notator-bg px-2 py-1 tabular-nums"
              >
                {pedal >= 122 && (
                  <option value={pedal}>Inactive ({pedal})</option>
                )}
                {Array.from({ length: 122 }, (_, n) => (
                  <option key={n} value={n}>
                    CC {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {onPollingChange && (
            <div className="space-y-1.5">
              <label className="flex flex-wrap items-center gap-2">
                Remote timing
                <select
                  id="key-remote-timing"
                  value={polling ? "display" : "arrival"}
                  onChange={e => onPollingChange(e.currentTarget.value === "display")}
                  aria-describedby="key-remote-timing-help"
                  className="max-w-full rounded border border-notator-border bg-notator-bg px-2 py-1"
                >
                  <option value="arrival">MIDI arrival</option>
                  <option value="display">Display polls</option>
                </select>
                <span className="text-notator-text-dim">This session</span>
              </label>
              <p id="key-remote-timing-help" className="leading-relaxed text-notator-text-dim">
                {polling
                  ? "After two browser frames, the last key runs first, then the pedal. Early notes can miss Punch. Stop stays immediate."
                  : "Drop uses the time the key or pedal reached MIDI, even if the screen was busy."}
              </p>
            </div>
          )}
          <dl className="grid grid-cols-2 gap-1 sm:grid-cols-3">
            {remoteKeys.map(
              (label, i) =>
                base + i <= 127 && (
                  <div
                    key={label}
                    className="flex items-center gap-1.5 rounded bg-notator-bg px-1.5 py-1"
                  >
                    <dt className="min-w-9 font-mono font-medium text-notator-cyan">
                      {remotePitch(base + i)}
                    </dt>
                    <dd>{label}</dd>
                  </div>
                ),
            )}
          </dl>
        </>
      )}
    </fieldset>
  );
}
