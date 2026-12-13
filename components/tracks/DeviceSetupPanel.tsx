import { sourceLabel } from "@/lib/midi/source";
import { Hr16BankPanel, type Hr16Export } from "./Hr16BankPanel";
import type { BankActions } from "./BankAudition";
import type { SongData } from "@/lib/son-parser/types";
import { M1BankPanel } from "./M1BankPanel";
import type { RoutedProfile } from "@/lib/midi/device-profile";
import type { DeviceSetup } from "@/lib/midi/device-setup";
import { GM_INSTRUMENTS } from "@/lib/midi/gm-instruments";

function DeviceSettings({ profile }: { profile: RoutedProfile }) {
  const { mix, kit, triggers, port } = profile;
  return (
    <div className="ml-5 mt-1.5 mb-2 rounded-md border border-notator-border bg-notator-panel px-3 py-2">
      <b className="text-notator-cyan">
        Port {String.fromCharCode(65 + port)} · {profile.name}
      </b>
      {mix && (
        <p className="tabular-nums">
          Level {mix.level} · Pan{" "}
          {mix.pan === 0 ? "random" : mix.pan === 64 ? "center" : mix.pan} ·
          Keys {mix.low}–{mix.high} · Shift {mix.shift > 0 ? "+" : ""}
          {mix.shift}
          {mix.bend !== undefined ? " · Bend " + mix.bend + " st" : ""}
          {!profile.m1 && ` · Chorus ${mix.chorus} · Reverb ${mix.reverb}`}
        </p>
      )}
      {profile.m1 && (
        <p className="text-notator-text-muted">
          {profile.m1.changes
            ? "Follows program changes"
            : "Program changes filtered"}{" "}
          ·{" "}
          {Object.entries(profile.m1.voices)
            .map(([n, voice]) => `${n} ${voice.name}`)
            .join(" · ")}
        </p>
      )}
      {triggers && !profile.gs && (
        <details className="mt-1">
          <summary className="cursor-pointer text-notator-accent">
            {kit} · {triggers.length} trigger assignments
          </summary>
          <div className="mt-1 max-h-56 overflow-auto">
            <table className="w-full text-left tabular-nums">
              <thead className="sticky top-0 bg-notator-panel text-notator-text-muted">
                <tr>
                  <th>Note</th>
                  <th>Pad</th>
                  <th>GM key</th>
                  {mix && (
                    <>
                      <th>Pitch</th>
                      <th>Level</th>
                      <th>Pan</th>
                      <th>Group</th>
                      <th>Gate</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {triggers.map((pad, index) => (
                  <tr className="border-t border-notator-border" key={index}>
                    <td>{pad.note}</td>
                    <td>{pad.label}</td>
                    <td>
                      {pad.receive === false ? "Off" : (pad.gm ?? "Original")}
                    </td>
                    {mix && (
                      <>
                        <td>{pad.pitch}</td>
                        <td>{pad.level}</td>
                        <td>{pad.pan || "Random"}</td>
                        <td>{pad.group || "–"}</td>
                        <td>{pad.gate ? "Yes" : "No"}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}

export function DeviceSetupPanel({ setup, exportHr16, source, actions, children }: {
  setup: DeviceSetup; exportHr16?: Hr16Export; children?: React.ReactNode;
  source?:SongData; actions?:BankActions;
}) {
  const { devices, channels, sysexCount, programCount, warnings } = setup;
  if (!sysexCount && !programCount && !warnings.length) return null;
  return (
    <details
      id="setup-inspector"
      className="border-b border-notator-border bg-notator-bg"
    >
      <summary className="cursor-pointer px-3 py-2.5 text-xs text-notator-text-muted hover:bg-notator-surface">
        <b className="mr-3 text-notator-cyan">Device setup</b>
        {devices.length > 0 && (
          <span className="mr-3">
            {devices
              .slice(0, 4)
              .map((d) => d.displayName)
              .join(" · ")}
            {devices.length > 4 ? " …" : ""}
          </span>
        )}
        <span className="text-notator-text-dim">
          {sysexCount} SysEx · {programCount} program{" "}
          {programCount === 1 ? "change" : "changes"}
        </span>
        {!!warnings.length && (
          <span className="ml-2 text-notator-amber">Check setup</span>
        )}
      </summary>
      <div className="space-y-3 px-3 pb-4 font-sans text-xs leading-relaxed">
        <p className="text-notator-text-muted">
          {sysexCount
            ? "SysEx messages can store parts, patches and drum settings. The inspector reads these locally without sending them to your hardware."
            : "No SysEx dumps in this file. Device names come from track labels. Program changes select stored sounds or patterns on the original hardware."}{" "}
          PC numbers show the original MIDI values, 0–127.
        </p>
        {!!setup.masterVolumes && (
          <p className="text-notator-text-muted">
            {setup.masterVolumes} master volume{" "}
            {setup.masterVolumes === 1 ? "change" : "changes"} · The built-in
            synth follows these on each port independently.
          </p>
        )}
        {warnings.map((w) => (
          <p key={w} className="text-notator-amber">
            {w}
          </p>
        ))}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {devices.map((d) => (
            <div
              key={d.displayName}
              className="rounded-md border border-notator-border bg-notator-panel p-3"
            >
              <h3 className="text-sm font-semibold">{d.displayName}</h3>
              <p className="mt-1 font-mono text-[11px] text-notator-cyan">
                {d.source === "name"
                  ? "Track label"
                  : d.sysexCount +
                    " SysEx" +
                    (d.source === "both" ? " + label" : "")}
                {d.channels.length > 0
                  ? " · Ch " + d.channels.map((i) => sourceLabel(i, channels.length)).join(", ")
                  : ""}
              </p>
              {d.evidence.length > 0 && (
                <p className="mt-1 wrap-anywhere text-notator-text-muted">
                  {d.evidence[0]}
                </p>
              )}
              {d.evidence.length > 1 && (
                <details className="mt-1">
                  <summary className="cursor-pointer text-notator-accent">
                    More messages
                  </summary>
                  {d.evidence.slice(1).map((s) => (
                    <p className="wrap-anywhere" key={s}>
                      {s}
                    </p>
                  ))}
                </details>
              )}
            </div>
          ))}
        </div>
        {children}
        {setup.hr16?.map((library) => (
          <Hr16BankPanel key={library.index} library={library} exportMidi={exportHr16} source={source} actions={actions} />
        ))}
        {setup.m1?.map((library, i) => (
          <M1BankPanel key={i} library={library} actions={actions} />
        ))}
        {channels.map((ch, i) => {
          if (!ch.evidence.length) return null;
          const label = ch.drum
            ? "Standard Kit"
            : ch.program !== null
              ? GM_INSTRUMENTS[ch.program]
              : null;
          return (
            <details key={i} className="border-t border-notator-border pt-1.5">
              <summary className="cursor-pointer">
                <b className="mr-2 font-mono text-notator-accent">Ch {sourceLabel(i, channels.length)}</b>
                {ch.devices.join(", ")} {ch.patchName || "Program change"}
                {ch.programs.length > 0
                  ? " · PC " +
                    ch.programs.slice(0, 8).join(", ") +
                    (ch.programs.length > 8 ? " …" : "")
                  : ""}
                {label ? (
                  <span className="ml-2 text-notator-green">
                    → {label}
                    {ch.confidence === "medium" ? " (suggested)" : ""}
                  </span>
                ) : (
                  <span className="ml-2 text-notator-text-dim">
                    No fixed GM match
                  </span>
                )}
              </summary>
              {ch.profile && <DeviceSettings profile={ch.profile} />}
              {ch.evidence.map((s) => (
                <p className="pl-5 text-notator-text-muted" key={s}>
                  {s}
                </p>
              ))}
            </details>
          );
        })}
      </div>
    </details>
  );
}
