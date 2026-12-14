"use client";
import { useState } from "react";
import type { RoutedProfile, VoiceLayer } from "@/lib/midi/device-profile";
import { GM_INSTRUMENTS } from "@/lib/midi/gm-instruments";
import { u20Offset, u20Structure } from "@/lib/midi/u20-voice";
import {
  patchRhythm,
  patchTimbre,
  pcmName,
  rhythmLayer,
  silentKey,
  timbreLayers,
  u20Parts,
  u20Patch,
  u20Rhythm,
  u20Timbre,
  type U20Library,
  type RhythmSetup,
  type SoundPatch,
  type Timbre,
} from "@/lib/midi/roland-u20";

type Item = { id: string; label: string } & (
  | { type: "Sound"; patch: SoundPatch }
  | { type: "Timbre"; timbre: Timbre }
  | { type: "Rhythm"; rhythm: RhythmSetup }
);
function items(lib: U20Library): Item[] {
  return [
    ...lib.patches.map((p) => ({
      type: "Sound" as const,
      patch: p,
      id: "p" + p.number,
      label: "Sound " + u20Patch(p.number) + " · " + (p.name || "Untitled"),
    })),
    ...lib.timbres.map((t) => ({
      type: "Timbre" as const,
      timbre: t,
      id: "t" + t.number,
      label:
        "Timbre " +
        u20Timbre(t.number) +
        " · " +
        (t.name || "Untitled") +
        " · " +
        pcmName(t),
    })),
    ...lib.rhythms.map((r) => ({
      type: "Rhythm" as const,
      rhythm: r,
      id: "r" + r.number,
      label: "Rhythm " + u20Rhythm(r.number) + " · " + (r.name || "Untitled"),
    })),
  ];
}
const field =
  "min-w-0 max-w-full rounded-md border border-notator-border bg-notator-bg px-2 py-1.5";
const button =
  field +
  " text-notator-accent font-semibold hover:border-notator-accent disabled:opacity-50";
const ch = (n: number) => (n >= 16 ? "Off" : "Ch " + (n + 1));
const pan = (p: number) =>
  p === 15 ? "Rnd" : p === 7 ? "C" : (p < 7 ? "L" : "R") + Math.abs(p - 7);
function describe(v?: VoiceLayer) {
  if (!v) return "Unmapped";
  return v.drumKey === undefined
    ? GM_INSTRUMENTS[v.gm]
    : "GM drum " + v.drumKey;
}
const signed = (n?: number | null) =>
  n == null ? "—" : n > 0 ? "+" + n : String(n);

function structure(t: Timbre) {
  const type = u20Structure(t);
  if (type === "Velocity switch") return "Switch at 100";
  if (type === "Detune") return "Detune " + t.detune;
  if (type === "Octave") return "Lower octave";
  return type;
}
function receives(volume: boolean, pan: boolean, hold: boolean) {
  return (
    [volume && "Volume", pan && "Pan", hold && "Hold"]
      .filter(Boolean)
      .join(" · ") || "None"
  );
}
function Routing({ patch, lib }: { patch: SoundPatch; lib: U20Library }) {
  const kit = patchRhythm(lib, patch);
  return (
    <div>
      <div className="@container overflow-auto rounded-md border border-notator-border">
        <table className="w-full text-left text-xs tabular-nums [&_td]:px-2 [&_td]:py-1.5 [&_th]:px-2 [&_th]:py-1.5 @max-[42rem]:[&_tr>*:nth-child(n+4)]:hidden">
          <thead className="bg-notator-bg text-notator-text-muted">
            <tr>
              {[
                "Part",
                "In",
                "Timbre",
                "PCM",
                "Keys",
                "Velocity",
                "Level",
                "Pan",
                "Receives",
              ].map((s) => (
                <th key={s}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {patch.parts.map((p, i) => {
              const t = patchTimbre(lib, patch, i);
              const rx = receives(p.receiveVolume, p.receivePan, p.receiveHold);
              return (
                <tr
                  key={i}
                  className={
                    "border-t border-notator-border " +
                    (p.channel >= 16 || !p.level ? "text-notator-text-dim" : "")
                  }
                >
                  <td>{i + 1}</td>
                  <td>{ch(p.channel)}</td>
                  <td>
                    {t
                      ? t.name || u20Timbre(t.number)
                      : "Missing · " + (p.timbre + 1)}
                    {t && (
                      <div className="text-notator-text-muted">
                        {structure(t)}
                      </div>
                    )}
                    <div className="text-[11px] @[42rem]:hidden">
                      {t && <div>{pcmName(t)}</div>}
                      {p.channel < 16 && (
                        <>
                          <div>
                            Keys {p.low}–{p.high} · Velocity {p.minVelocity}–
                            {p.maxVelocity}
                          </div>
                          <div>
                            Level {p.level} · Pan {pan(p.pan)}
                          </div>
                          <div>Receives {rx}</div>
                        </>
                      )}
                    </div>
                  </td>
                  <td>{t ? pcmName(t) : "—"}</td>
                  <td>
                    {p.low}–{p.high}
                  </td>
                  <td>
                    {p.minVelocity}–{p.maxVelocity}
                  </td>
                  <td>{p.level}</td>
                  <td>{pan(p.pan)}</td>
                  <td>{rx}</td>
                </tr>
              );
            })}
            <tr
              className={
                "border-t border-notator-border " +
                (patch.rhythmChannel >= 16 || !patch.rhythmLevel
                  ? "text-notator-text-dim"
                  : "")
              }
            >
              <td>R</td>
              <td>{ch(patch.rhythmChannel)}</td>
              <td colSpan={2}>
                {kit?.name || "Rhythm " + (patch.rhythm + 1)}
                {patch.rhythmChannel < 16 && (
                  <div className="text-[11px] @[42rem]:hidden">
                    <div>Keys 35–98 · Level {patch.rhythmLevel}</div>
                    <div>
                      Receives{" "}
                      {receives(
                        patch.rhythmReceiveVolume,
                        false,
                        patch.rhythmReceiveHold,
                      )}
                    </div>
                  </div>
                )}
              </td>
              <td>35–98</td>
              <td>1–127</td>
              <td>{patch.rhythmLevel}</td>
              <td>Per key</td>
              <td>
                {receives(
                  patch.rhythmReceiveVolume,
                  false,
                  patch.rhythmReceiveHold,
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="pt-1 text-notator-text-muted">
        Chorus {patch.chorusLevel}/31 · Reverb {patch.reverbLevel}/31
        {patch.boost ? " · Rhythm boost" : ""}
      </p>
    </div>
  );
}
function KeyList({ kit }: { kit: RhythmSetup }) {
  return (
    <details>
      <summary className="cursor-pointer py-1 text-notator-accent">
        {kit.name || "Rhythm setup"} · Show key assignments
      </summary>
      <div className="max-h-60 overflow-auto rounded-md border border-notator-border">
        <table className="w-full whitespace-nowrap text-left text-xs tabular-nums [&_td]:px-2 [&_td]:py-1 [&_th]:px-2 [&_th]:py-1.5">
          <thead className="sticky top-0 bg-notator-bg text-notator-text-muted">
            <tr>
              {[
                "Key",
                "Source",
                "PCM",
                "Preview",
                "Mutes",
                "Level",
                "Pan",
                "Pitch",
              ].map((s) => (
                <th key={s}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {kit.instruments.map((k) => (
              <tr key={k.key} className="border-t border-notator-border">
                <td>{k.key}</td>
                <td>{k.source}</td>
                <td>{pcmName(k)}</td>
                <td>{silentKey(k) ? "Off" : describe(rhythmLayer(k))}</td>
                <td>{k.mute >= 35 && k.mute <= 98 ? k.mute : "—"}</td>
                <td>{k.level}</td>
                <td>{pan(k.pan)}</td>
                <td>{k.coarse * 100 + k.fine}¢</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
export function U20BankPanel({
  library: lib,
  hint,
  stage,
  listen,
  companion = false,
}: {
  library: U20Library;
  hint?: { channel: number; program: number; port?: number };
  stage: (profiles: RoutedProfile[]) => void;
  listen: (profile: RoutedProfile) => void;
  companion?: boolean;
}) {
  const all = items(lib);
  const preferred = hint?.program ?? lib.selected;
  const [id, setId] = useState(
    () =>
      all.find((i) => i.id === "p" + preferred)?.id ??
      all.find((i) => i.id === "t" + preferred)?.id ??
      all[0]?.id,
  );
  const [query, setQuery] = useState("");
  const [output, setOutput] = useState(hint?.port ?? lib.port);
  const [channel, setChannel] = useState<number>();
  const [status, setStatus] = useState("");
  const filtered = all.filter((i) =>
    i.label.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const current = filtered.find((i) => i.id === id) ?? filtered[0];
  if (!all.length) return null;
  const patch = current?.type === "Sound" ? current.patch : undefined;
  const tone = current?.type === "Timbre" ? current.timbre : undefined;
  const kit =
    current?.type === "Rhythm"
      ? current.rhythm
      : patch
        ? patchRhythm(lib, patch)
        : undefined;
  const selection = patch ? u20Parts(lib, patch) : undefined;
  const parts: RoutedProfile[] =
    selection?.parts.flatMap((p) =>
      p.profile ? [{ ...p.profile, channel: p.channel, port: output }] : [],
    ) ?? [];
  const target = channel ?? (tone ? (hint?.channel ?? 0) : 9);
  const missing = selection?.missing ?? [];
  if (!patch && current) {
    const layers = tone
      ? timbreLayers(tone)
      : (kit?.instruments.flatMap((k) => rhythmLayer(k) ?? []) ?? []);
    if (layers.length) {
      parts.push({
        name: tone?.name || kit?.name || current.label,
        layers,
        port: output,
        channel: target,
        device: "U-20",
      });
      if (
        kit &&
        layers.length < kit.instruments.filter((k) => !silentKey(k)).length
      )
        missing.push(target);
    }
  }
  function apply(selected: RoutedProfile[]) {
    stage(selected);
    setStatus(
      "Staged on port " +
        String.fromCharCode(65 + output) +
        " · " +
        selected.map((p) => ch(p.channel)).join(", ") +
        ". Choose Apply to hear it in the song.",
    );
  }
  const safe = parts.filter((p) => !missing.includes(p.channel));
  const required = lib.setup?.channel;
  return (
    <section className="min-w-0 overflow-hidden rounded-lg border border-notator-border bg-notator-panel font-sans text-xs leading-relaxed">
      <div className="space-y-1 p-3">
        <h3 className="text-sm font-semibold">
          Roland U-20 / U-220 · Unit {lib.unit}
        </h3>
        <p className="text-notator-text-muted">
          {lib.patches.length} sound {lib.patches.length === 1 ? "patch" : "patches"} ·{" "}
          {lib.timbres.length} {lib.timbres.length === 1 ? "timbre" : "timbres"} ·{" "}
          {lib.rhythms.length} rhythm {lib.rhythms.length === 1 ? "setup" : "setups"}
          {required !== undefined && " · Sound control " + ch(required)}
        </p>
        {hint && (
          <p className="text-notator-cyan">
            Song PC {hint.program} · {ch(hint.channel)} · Check sound{" "}
            {u20Patch(hint.program)} or timbre {u20Timbre(hint.program)} against
            the original receive mode.
          </p>
        )}
        {hint &&
          !all.some(
            (item) =>
              item.id === "p" + hint.program || item.id === "t" + hint.program,
          ) && (
            <p className="text-notator-amber">
              Neither matching slot is in this file.
            </p>
          )}
        {!companion && lib.reason && (
          <p className="text-notator-amber">{lib.reason}</p>
        )}
      </div>
      <details
        open={companion || undefined}
        className="border-t border-notator-border"
      >
        <summary className="cursor-pointer px-3 py-2 text-notator-accent">
          Browse sounds and part routing
        </summary>
        <div className="space-y-2 px-3 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              className={field + " flex-auto"}
              type="search"
              placeholder="Name, slot or card"
              aria-label="Search U-20 bank"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setStatus("");
              }}
            />
            <select
              aria-label="U-20 sound, timbre or rhythm"
              className={field + " flex-auto"}
              value={current?.id ?? ""}
              onChange={(e) => {
                setId(e.target.value);
                setStatus("");
                setChannel(undefined);
              }}
            >
              {!current && <option value="">No matching sounds</option>}
              {filtered.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          {current && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="U-20 output port"
                  className={field}
                  value={output}
                  onChange={(e) => {
                    setOutput(Number(e.target.value));
                    setStatus("");
                  }}
                >
                  {Array.from("ABCDEF", (l, i) => (
                    <option key={i} value={i}>
                      Port {l}
                    </option>
                  ))}
                </select>
                {!patch && (
                  <label className="inline-flex items-center gap-2">
                    Play on
                    <select
                      className={field}
                      aria-label="U-20 preview channel"
                      value={target}
                      onChange={(e) => {
                        setChannel(Number(e.target.value));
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
                {safe.length > 1 && (
                  <button
                    type="button"
                    className={button + " ml-auto"}
                    onClick={() => apply(safe)}
                  >
                    Stage {safe.length} complete parts
                  </button>
                )}
              </div>
              {patch && <Routing patch={patch} lib={lib} />}
              {tone && (
                <div className="rounded border border-notator-border bg-notator-bg p-2 tabular-nums">
                  <p className="font-semibold">
                    {pcmName(tone)} · {structure(tone)}
                  </p>
                  <p>
                    Level {tone.level}/127 · Pitch{" "}
                    {signed(tone.coarse * 100 + tone.fine)}¢ · Bend{" "}
                    {tone.bendDown} to +{tone.bendUp}
                  </p>
                  <p>
                    Velocity {signed(tone.velocitySensitivity)} · Channel
                    pressure {signed(tone.pressureSensitivity)}
                  </p>
                  <p>
                    ADSR offsets{" "}
                    {tone.adsr
                      .map((v) => (v ? signed(u20Offset(v)) : "—"))
                      .join(" / ")}
                  </p>
                </div>
              )}
              {kit && <KeyList kit={kit} />}
              <div className="divide-y divide-notator-border">
                {parts.map((p) => (
                  <div
                    className="flex flex-wrap items-center gap-2 py-1"
                    key={p.channel}
                  >
                    <div className="min-w-0 flex-1">
                      <b>
                        {ch(p.channel)} · {p.name}
                      </b>
                      <p className="text-notator-text-muted">
                        {p.layers?.length === 1
                          ? describe(p.layers[0])
                          : p.layers?.length + " voice zones"}
                      </p>
                    </div>
                    <button
                      className={button}
                      type="button"
                      onClick={() => listen(p)}
                      aria-label={"Preview " + ch(p.channel) + " " + p.name}
                    >
                      ▶ Preview
                    </button>
                    <button
                      className={button}
                      type="button"
                      onClick={() => apply([p])}
                    >
                      {missing.includes(p.channel) ? "Stage partial" : "Stage"}
                    </button>
                  </div>
                ))}
              </div>
              {missing.length > 0 && (
                <p className="text-notator-amber">
                  Missing or unsupported sounds on {missing.map(ch).join(", ")}.
                  Partial previews leave those voices silent.
                </p>
              )}
              {!parts.length && (
                <p className="text-notator-text-muted">
                  No playable parts in this selection. Check the level, channel,
                  and source bank.
                </p>
              )}
              <p className="text-notator-text-muted">
                Preview holds this selection fixed. It uses GM sounds and
                estimates envelope times, detuning and dynamics. Original MIDI
                stays intact.
              </p>
              {status && (
                <p role="status" className="text-notator-cyan">
                  {status}
                </p>
              )}
            </>
          )}
        </div>
      </details>
    </section>
  );
}
