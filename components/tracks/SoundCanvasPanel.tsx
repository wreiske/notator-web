"use client";
import { useState } from "react";
import { Play } from "lucide-react";
import type { RoutedProfile } from "@/lib/midi/device-profile";
import { GM_INSTRUMENTS } from "@/lib/midi/gm-instruments";
import {
  gsName,
  gsProfile,
  gsProfiles,
  gsKitPart,
  gsReceivesNotes,
  gsTriggers,
  type GsControls,
  type GsLibrary,
  type GsPart,
  type GsSetup,
} from "@/lib/midi/sound-canvas";

type Props = {
  library: GsLibrary;
  source?: GsSetup;
  listen: (part: RoutedProfile, note?: number) => void;
  stage: (parts: RoutedProfile[]) => void;
};
const field =
  "min-w-0 max-w-full rounded-md border border-notator-border bg-notator-bg px-2 py-1.5";
const button =
  field +
  " font-semibold text-notator-accent hover:border-notator-accent disabled:opacity-50 disabled:cursor-not-allowed";
const portName = (n: number) => "Port " + String.fromCharCode(65 + n);
const ch = (n: number) => (n >= 16 ? "Off" : "Ch " + (n + 1));
const pan = (n: number) =>
  !n ? "Random" : n === 64 ? "Center" : (n < 64 ? "L" : "R") + Math.abs(n - 64);
const masks = [
  "Bend",
  "Channel pressure",
  "Program",
  "CC",
  "Key pressure",
  "Notes",
  "RPN",
  "NRPN",
];
const pedals = [
  "Modulation",
  "Volume",
  "Pan",
  "Expression",
  "Hold",
  "Portamento",
  "Sostenuto",
  "Soft",
];
function disabled(p: GsPart) {
  return [
    ...masks.filter((_, i) => !(p.receive & (128 >> i))),
    ...pedals.filter((_, i) => !(p.pedals & (128 >> i))),
  ];
}
function Controls({ c }: { c: GsControls }) {
  const sources = [
    ["Mod wheel", c.wheel],
    ["Pitch bend", c.bend],
    ["Channel pressure", c.pressure],
    ["Key pressure", c.key],
    ["CC " + c.cc[0], c.cc1],
    ["CC " + c.cc[1], c.cc2],
  ] as const;
  return (
    <details>
      <summary className="cursor-pointer text-notator-accent">
        Controller destinations
      </summary>
      <dl className="my-1 grid grid-cols-[auto_1fr] gap-x-3">
        {sources.map(([name, r], i) => {
          const targets = [
            r.pitch && "Pitch " + r.pitch + " st",
            r.cutoff && "Cutoff " + r.cutoff,
            r.amplitude && "Level " + r.amplitude,
            ...r.lfo.flatMap((lfo, j) => {
              const params = [
                lfo.rate && "rate " + lfo.rate,
                lfo.pitch && "pitch " + lfo.pitch,
                lfo.filter && "filter " + lfo.filter,
                lfo.amplitude && "level " + lfo.amplitude,
              ].filter(Boolean);
              return params.length
                ? ["LFO " + (j + 1) + " · " + params.join(", ")]
                : [];
            }),
          ].filter(Boolean);
          return (
            <div className="contents" key={i}>
              <dt>{name}</dt>
              <dd>{targets.join(" · ") || "Unassigned"}</dd>
            </div>
          );
        })}
      </dl>
      <p>
        Depths use the device’s values. The local synth approximates these
        controls.
      </p>
    </details>
  );
}
function Settings({ p, library }: { p: GsPart; library: GsLibrary }) {
  const mix = p.mix;
  const common = library.common;
  const off = disabled(p);
  return (
    <div className="space-y-1 text-notator-text-muted tabular-nums">
      <p>
        {p.poly ? "Poly" : "Mono"} ·{" "}
        {["Single", "Limited multi", "Full multi"][p.assign]} · Bank {p.bank} ·
        PC {p.program}
        {p.rhythm > 0 && " · Map " + p.rhythm}
        {p.defaults && " · Default routing"}
      </p>
      {mix && (
        <>
          <p>
            Keys {mix.low}–{mix.high} · Level {mix.level} · {pan(mix.pan)} ·
            Reverb {mix.reverb} · Chorus {mix.chorus}
          </p>
          <p>
            Transpose {mix.shift} · Offset {mix.fine / 10} Hz · Velocity depth{" "}
            {mix.depth}, offset {mix.offset}
            {mix.bend != null && " · Bend " + mix.bend + " st"}
          </p>
        </>
      )}
      {!!off.length && <p>Filtered · {off.join(", ")}</p>}
      {p.controls && <Controls c={p.controls} />}
      <details>
        <summary className="cursor-pointer text-notator-accent">
          Tuning, effects and reserve
        </summary>
        {mix && (
          <>
            <p>Scale in cents, C through B · {mix.scale.join(" ")}</p>
            <p>
              Vibrato rate, depth, filter cutoff, resonance, attack, decay,
              release, vibrato delay · {mix.tone.join(" ")}
            </p>
          </>
        )}
        {common && (
          <>
            <p>
              Reverb ·{" "}
              {
                [
                  "Room 1",
                  "Room 2",
                  "Room 3",
                  "Hall 1",
                  "Hall 2",
                  "Plate",
                  "Delay",
                  "Pan delay",
                ][common.reverb[0]]
              }{" "}
              · Level {common.reverb[3]} · Time {common.reverb[4]}
            </p>
            <p>
              Chorus ·{" "}
              {
                [
                  "Chorus 1",
                  "Chorus 2",
                  "Chorus 3",
                  "Chorus 4",
                  "Feedback",
                  "Flanger",
                  "Delay",
                  "Feedback delay",
                ][common.chorus[0]]
              }{" "}
              · Level {common.chorus[2]} · Depth {common.chorus[6]}
            </p>
            <p>
              Reserved voices in block order (10, 1–9, 11–16) ·{" "}
              {common.reserve.join(" ")}
            </p>
          </>
        )}
        {library.system && (
          <p>
            Master level {library.system.volume} · Key shift{" "}
            {library.system.shift} · Tune {library.system.tuning}
          </p>
        )}
        {!common && !mix && !library.system && (
          <p>No additional settings stored.</p>
        )}
      </details>
    </div>
  );
}

function Keys({
  p,
  library,
  play,
}: {
  p: GsPart;
  library: GsLibrary;
  play?: (note: number) => void;
}) {
  const [search, setSearch] = useState("");
  const keys = gsTriggers(library, p).filter((k) =>
    (k.note + " " + k.label)
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  return (
    <div className="space-y-1">
      <input
        type="search"
        aria-label="Search drum keys"
        placeholder="Find a drum or key number"
        className={field + " w-full"}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {!keys.length ? (
        <p>No matching keys.</p>
      ) : (
        <div className="max-h-52 overflow-auto rounded-md border border-notator-border">
          <table className="w-full whitespace-nowrap text-left text-xs tabular-nums [&_td]:px-2 [&_td]:py-1 [&_th]:px-2 [&_th]:py-1.5">
            <thead className="sticky top-0 bg-notator-bg text-notator-text-muted">
              <tr>
                {[
                  "Key",
                  "Source",
                  "GM preview",
                  "Pitch",
                  "Level",
                  "Pan",
                  "Choke",
                  "Gate",
                  "Reverb",
                  "Chorus",
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => {
                const enabled =
                  k.receive !== false &&
                  k.level !== 0 &&
                  (!p.mix || (k.note >= p.mix.low && k.note <= p.mix.high));
                return (
                  <tr key={k.note} className="border-t border-notator-border">
                    <td>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded px-1.5 py-1 font-semibold text-notator-accent hover:bg-notator-bg disabled:text-notator-text-dim"
                        disabled={!play || !enabled}
                        aria-label={"Play key " + k.note + " " + k.label}
                        onClick={() => play?.(k.note)}
                      >
                        <Play aria-hidden size={12} /> {k.note}
                      </button>
                    </td>
                    <td>{k.label}</td>
                    <td>
                      {!enabled
                        ? "Off"
                        : k.sampleProgram != null
                          ? GM_INSTRUMENTS[k.sampleProgram]
                          : (k.gm ?? "—")}
                    </td>
                    <td>{(k.pitch ?? 60) - 60}</td>
                    <td>{k.level ?? "—"}</td>
                    <td>{k.pan == null ? "—" : pan(k.pan)}</td>
                    <td>{k.group || "—"}</td>
                    <td>{k.gate ? "Yes" : "No"}</td>
                    <td>{k.reverb ?? "—"}</td>
                    <td>{k.chorus ?? "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function SoundCanvasPanel({ library, source, stage, listen }: Props) {
  const [port, setPort] = useState(library.port);
  const [channel, setChannel] = useState(9);
  const [selection, setSelection] = useState("");
  const [status, setStatus] = useState("");
  const [expanded, setExpanded] = useState(false);
  const { parts, kits, common, completePlayback } = library;
  const items = [
    ...parts.map((p) => ({
      value: "part" + p.number,
      part: p,
      label:
        "Part " + p.number + " · " + ch(p.channel) + " · " + gsName(library, p),
      kit: false,
    })),
    ...kits.map((k) => ({
      value: "map" + k.number,
      part: gsKitPart(k, channel),
      label: "Drum map " + k.number + " · " + (k.name || "Untitled"),
      kit: true,
    })),
  ];
  const item = items.find((x) => x.value === selection) ?? items[0];
  const p = item?.part;
  const embedded = port === library.port ? source : undefined;
  const current =
    p && gsProfile(library, p, port, item.kit ? undefined : embedded);
  const all = gsProfiles(library, port, embedded);
  const missing = library.incomplete + library.conflicts + library.invalid;
  function apply(profiles: RoutedProfile[]) {
    stage(profiles);
    setStatus(
      (profiles.length === 1
        ? profiles[0].name + " on " + ch(profiles[0].channel)
        : profiles.length + " parts") +
        " · " +
        portName(port) +
        " ready. Choose Apply to use this mix.",
    );
  }
  return (
    <details
      className="rounded-lg border border-notator-border bg-notator-panel p-3 text-xs leading-relaxed"
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary className="cursor-pointer text-notator-accent">
        <b>Sound Canvas</b> · {common?.name?.replace(/^- | -$/g, "") || "GS"} ·{" "}
        {portName(library.port)} · Unit {library.unit + 1} · {parts.length}{" "}
        parts · {kits.length} drum maps
        {source && !completePlayback && " · Review"}
      </summary>
      {expanded && (
        <div className="mt-2 space-y-2">
          {source && !completePlayback && (
            <p className="text-notator-amber">
              This setup does not run in full in the current arrangement. Choose
              a part to listen to it locally.
            </p>
          )}
          {!!missing && (
            <p className="text-notator-amber">
              Skipped {library.incomplete} incomplete, {library.conflicts}{" "}
              conflicting and {library.invalid} invalid blocks.
            </p>
          )}
          {item && (
            <>
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex min-w-0 flex-[1_1_12rem] flex-col gap-1">
                  Part or kit
                  <select
                    className={field}
                    aria-label="Sound Canvas part or kit"
                    value={item.value}
                    onChange={(e) => {
                      setSelection(e.target.value);
                      setStatus("");
                    }}
                  >
                    {items.map((x) => (
                      <option key={x.value} value={x.value}>
                        {x.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  Play on
                  <select
                    className={field}
                    aria-label="Sound Canvas port"
                    value={port}
                    onChange={(e) => {
                      setPort(+e.target.value);
                      setStatus("");
                    }}
                  >
                    {Array.from({ length: 6 }, (_, i) => (
                      <option key={i} value={i}>
                        {portName(i)}
                      </option>
                    ))}
                  </select>
                </label>
                {item.kit && (
                  <label className="flex flex-col gap-1">
                    Receive on
                    <select
                      className={field}
                      aria-label="Drum map channel"
                      value={channel}
                      onChange={(e) => {
                        setChannel(+e.target.value);
                        setStatus("");
                      }}
                    >
                      {Array.from({ length: 16 }, (_, i) => (
                        <option key={i} value={i}>
                          {ch(i)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {!item.kit && <Settings p={p} library={library} />}
              {p.rhythm > 0 && (
                <Keys
                  key={item.value}
                  library={library}
                  p={p}
                  play={current ? (note) => listen(current, note) : undefined}
                />
              )}
              {current ? (
                <p className="text-notator-text-muted">
                  Local preview ·{" "}
                  {p.rhythm
                    ? "GM kit and effects"
                    : GM_INSTRUMENTS[current.gs!.gm]}
                  . Original MIDI stays intact.
                </p>
              ) : (
                <p className="text-notator-amber">
                  {gsReceivesNotes(p)
                    ? "Unknown variation. No local sound assigned."
                    : "Note input is off for this part."}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={button}
                  disabled={!current}
                  onClick={() => current && listen(current)}
                >
                  Listen
                </button>
                <button
                  type="button"
                  className={button}
                  disabled={!current}
                  onClick={() => current && apply([current])}
                >
                  Use on {ch(p.channel)}
                </button>
                {all.length > 1 && (
                  <button
                    type="button"
                    className={button}
                    onClick={() => apply(all)}
                  >
                    Use {all.length} parts on {portName(port)}
                  </button>
                )}
              </div>
              {all.length < parts.length && (
                <p className="text-notator-text-muted">
                  The group excludes shared channels, disabled parts and unknown
                  variations.
                </p>
              )}
              {status && (
                <p role="status" className="text-notator-cyan">
                  {status}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </details>
  );
}
