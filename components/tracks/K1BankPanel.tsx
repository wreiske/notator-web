"use client";

import { useRef, useState } from "react";
import type { RoutedProfile, VoiceLayer } from "@/lib/midi/device-profile";
import { bankHint, type DeviceSetup } from "@/lib/midi/device-setup";
import {
  K1,
  k1Parts,
  k1SectionOn,
  k1Slot,
  type K1Library,
} from "@/lib/midi/kawai-k1";
import { readCompanionFiles } from "@/lib/midi/setup-file";
import { U20, u20Patch } from "@/lib/midi/roland-u20";
import { SoundCanvasPanel } from "./SoundCanvasPanel";
import { HR16 } from "@/lib/midi/device-dumps";
import { hrSlot } from "@/lib/midi/hr16";
import { M1 } from "@/lib/midi/korg-m1";
import type { SongData } from "@/lib/son-parser/types";
import { Hr16BankPanel } from "./Hr16BankPanel";
import { M1BankPanel } from "./M1BankPanel";
import type { BankActions as Actions } from "./BankAudition";
import { U20BankPanel } from "./U20BankPanel";
import { gsPad } from "@/lib/midi/gs-tones";
import { getInstrumentName } from "@/lib/midi/gm-instruments";

const field =
  "min-w-0 max-w-full rounded-md border border-notator-border bg-notator-bg px-2 py-1.5";
const control =
  field +
  " font-semibold text-notator-accent hover:border-notator-accent disabled:opacity-50";
const label = (p: { name: string; number: number }) =>
  k1Slot(p.number) + " · " + (p.name || "Untitled");

function sourceName(layer: VoiceLayer) {
  if (layer.k1?.oscillator === "sine")
    return "Sine ×" + (layer.k1.wave === 13 ? 16 : layer.k1.wave);
  if (layer.k1?.wave === 38) return "Inverse saw";
  if (layer.k1?.oscillator === "sawtooth") return "Saw " + (layer.k1.wave - 13);
  if (layer.k1?.oscillator === "square") return "Square " + (layer.k1.wave - 32);
  if (layer.k1?.oscillator)
    return {
      noise: "Noise",
      triangle: "Triangle",
      custom: "Wave",
    }[layer.k1.oscillator];
  if (layer.drumKey !== undefined)
    return gsPad(0, layer.drumKey)?.label ?? "Drum " + layer.drumKey;
  return getInstrumentName(layer.gm);
}

export function K1BankPanel({
  library,
  hint,
  listen,
  stage,
}: Actions & {
  library: K1Library;
  hint?: { channel: number; program: number; port?: number };
}) {
  const { singles, multis, channel, port, external, reason, selected } =
    library;
  const patches = [...singles, ...multis];
  const fallback = hint
    ? hint.program >= 96
      ? hint.program - 32
      : hint.program
    : selected;
  const [slot, setSlot] = useState(
    () =>
      patches.find((p) => p.number === fallback)?.number ?? patches[0]?.number,
  );
  const [output, setOutput] = useState(hint?.port ?? port);
  const [target, setTarget] = useState(-1);
  const [layered, setLayered] = useState(false);
  const [query, setQuery] = useState("");
  const [feedback, setFeedback] = useState("");
  const current = patches.find((p) => p.number === slot);
  if (!current) return null;
  const { parts, missing } = k1Parts(
    library,
    current,
    hint?.channel ?? channel,
    layered ? "sources" : "patch",
  );
  const profiles: RoutedProfile[] = parts.flatMap((v) =>
    v.profile
      ? [
          {
            ...v.profile,
            port: output,
            channel: target >= 0 && parts.length === 1 ? target : v.channel,
          },
        ]
      : [],
  );
  const term = query.trim().toLowerCase();
  const filtered = patches.filter((p) => label(p).toLowerCase().includes(term));
  const choice = (n: number) => {
    setSlot(n);
    setTarget(-1);
    setFeedback("");
  };
  const apply = (items: RoutedProfile[]) => {
    stage(items);
    setFeedback(
      "Staged for " +
        String.fromCharCode(65 + output) +
        " · Ch " +
        items.map((p) => p.channel + 1).join(", ") +
        ". Choose Apply to hear it in the song.",
    );
  };
  return (
    <section className="min-w-0 overflow-hidden rounded-lg border border-notator-border bg-notator-panel font-sans text-xs leading-relaxed">
      <div className="space-y-1 p-3">
        <h3 className="text-sm font-semibold">
          Kawai K1 · {external ? "Card" : "Internal"} · Ch {channel + 1}
        </h3>
        <p className="text-notator-text-muted">
          {singles.length} Singles · {multis.length} Multis · Port{" "}
          {String.fromCharCode(65 + port)}
        </p>
        {hint ? (
          <p className="font-semibold text-notator-cyan">
            Song PC {hint.program} · {k1Slot(hint.program)} · Check the section
            channels against your tracks.
          </p>
        ) : (
          selected !== undefined && (
            <p className="font-semibold text-notator-cyan">
              Normal mode · {k1Slot(selected)}
            </p>
          )
        )}
        {hint && !patches.some((p) => p.number === fallback) && (
          <p className="text-notator-amber">
            The requested slot is missing from this file.
          </p>
        )}
        {reason && !hint && <p className="text-notator-amber">{reason}</p>}
      </div>
      <details
        className="border-t border-notator-border"
        open={!!hint || undefined}
      >
        <summary className="cursor-pointer px-3 py-2 text-notator-accent">
          Browse patches and section routing
        </summary>
        <div className="space-y-2 px-3 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              className={field}
              type="search"
              placeholder="Search by patch or slot"
              aria-label="Search K1 patches"
              value={query}
              onChange={(e) => {
                const q = e.target.value;
                setQuery(q);
                const match = patches.find((p) =>
                  label(p).toLowerCase().includes(q.trim().toLowerCase()),
                );
                if (match && q) choice(match.number);
              }}
            />
            <select
              aria-label="K1 patch"
              className={field}
              value={filtered.length ? slot : ""}
              onChange={(e) => choice(Number(e.target.value))}
            >
              {!filtered.length && (
                <option value="">No matching patches</option>
              )}
              {filtered.map((p) => (
                <option key={p.number} value={p.number}>
                  {label(p)}
                </option>
              ))}
            </select>
            <select
              className={field}
              aria-label="K1 output port"
              value={output}
              onChange={(e) => {
                setOutput(Number(e.target.value));
                setFeedback("");
              }}
            >
              {Array.from("ABCDEF", (name, i) => (
                <option key={i} value={i}>
                  Port {name}
                </option>
              ))}
            </select>
          </div>
          {!!filtered.length && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <b className="font-mono text-notator-cyan">{label(current)}</b>
                <span>Level {current.level}</span>
                {"sources" in current && (
                  <span>
                    {current.sources.length} sources · Bend ±{current.bend} ·
                    Key curve {current.keyCurve} ·{" "}
                    {["Poly 1", "Poly 2", "Solo"][current.poly] ??
                      "Unknown mode"}
                  </span>
                )}
              </div>
              <div className="space-y-1 rounded-md border border-notator-border bg-notator-bg p-2">
                <label className="inline-flex min-h-8 cursor-pointer items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={layered}
                    onChange={(e) => {
                      setLayered(e.target.checked);
                      setFeedback("");
                    }}
                  />
                  Layer K1 sources
                </label>
                <p className="text-notator-text-muted">
                  {layered
                    ? "Play the channel to hear the layered sound. AM shows which source changes its partner’s volume. Tap any source to hear it alone."
                    : "Use separate sounds and envelopes for each active source when you preview or apply this patch."}
                </p>
              </div>
              <div className="max-h-56 overflow-auto rounded-md border border-notator-border">
                <table className="w-full whitespace-nowrap text-left tabular-nums">
                  {"sections" in current ? (
                    <>
                      <thead className="sticky top-0 bg-notator-bg text-notator-text-muted">
                        <tr>
                          {[
                            "Section",
                            "Single",
                            "Input",
                            "Ch",
                            "Keys",
                            "Velocity",
                            "Shift",
                            "Tune",
                            "Level",
                            "Out",
                          ].map((l) => (
                            <th key={l} className="px-2 py-1">
                              {l}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {current.sections.map((s, i) => {
                          const single = singles.find(
                            (p) => p.number === s.single,
                          );
                          return (
                            <tr
                              key={i}
                              className={
                                "border-t border-notator-border " +
                                (k1SectionOn(s)
                                  ? ""
                                  : "text-notator-text-muted")
                              }
                            >
                              <th scope="row" className="px-2 py-1">
                                {i + 1}
                              </th>
                              <td className="px-2">
                                {single ? (
                                  <button
                                    type="button"
                                    className="text-notator-accent hover:underline"
                                    onClick={() => {
                                      setQuery("");
                                      choice(single.number);
                                    }}
                                  >
                                    {label(single)}
                                  </button>
                                ) : (
                                  k1Slot(s.single) + " · Missing"
                                )}
                              </td>
                              {[
                                s.poly === 1 || !s.level
                                  ? "Muted"
                                  : ["Keys", "MIDI", "Both"][s.mode],
                                s.channel + 1,
                                s.low + "–" + s.high,
                                ["All", "Soft", "Loud"][s.velocity],
                                s.transpose,
                                s.tune,
                                s.level,
                                ["R", "L + R", "L"][s.output],
                              ].map((v, j) => (
                                <td key={j} className="px-2">
                                  {v}
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                      </tbody>
                    </>
                  ) : (
                    <>
                      <thead className="sticky top-0 bg-notator-bg text-notator-text-muted">
                        <tr>
                          {[
                            "Source",
                            "Wave",
                            "Pitch",
                            "Fine",
                            "Level",
                            "Delay",
                            "Attack",
                            "Decay",
                            "Sustain",
                            "Release",
                          ].map((l) => (
                            <th key={l} className="px-2 py-1">
                              {l}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {current.sources.map((s, i) => (
                          <tr
                            key={i}
                            className="border-t border-notator-border"
                          >
                            <th className="px-2 py-1" scope="row">
                              {i + 1}
                              {s.muted ? " · Off" : ""}
                            </th>
                            {[
                              s.wave,
                              s.keyTrack ? s.coarse : "Fixed " + s.fixed,
                              s.fine,
                              s.level,
                              s.delay,
                              s.attack,
                              s.decay,
                              s.sustain,
                              s.release,
                            ].map((v, j) => (
                              <td key={j} className="px-2">
                                {v}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </>
                  )}
                </table>
              </div>
              {!!missing.length && (
                <p className="text-notator-amber">
                  Missing or unsupported voices · Ch{" "}
                  {missing.map((ch) => ch + 1).join(", ")}.
                </p>
              )}
              {profiles.length === 1 && (
                <label className="inline-flex items-center gap-2">
                  Play on
                  <select
                    className={field}
                    value={target}
                    onChange={(e) => {
                      setTarget(Number(e.target.value));
                      setFeedback("");
                    }}
                  >
                    <option value={-1}>
                      Original channel {parts[0].channel + 1}
                    </option>
                    {Array.from({ length: 16 }, (_, i) => (
                      <option key={i} value={i}>
                        Channel {i + 1}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {profiles.map((part) => (
                <div
                  key={part.channel}
                  className="flex flex-wrap items-center gap-2"
                >
                  <button
                    type="button"
                    className={control}
                    onClick={() => listen(part)}
                  >
                    ▶ Ch {part.channel + 1}
                  </button>
                  <ul
                    aria-label="Preview sounds"
                    className="flex min-w-36 flex-1 flex-wrap gap-1 tabular-nums"
                  >
                    {part.layers?.map((layer, i) => (
                      <li
                        key={i}
                        className="rounded border border-notator-border bg-notator-bg px-1.5 py-0.5"
                      >
                        {layer.k1 ? (
                          <button
                            type="button"
                            className="min-h-8 font-semibold text-notator-accent hover:underline"
                            aria-label={`Preview ${layer.name} source ${layer.k1.source}, wave ${layer.k1.wave}, ${sourceName(layer)}`}
                            onClick={() => listen({ ...part, layers: [layer] })}
                          >
                            ▶ S{layer.k1.source} · {sourceName(layer)}
                          </button>
                        ) : (
                          sourceName(layer)
                        )}
                        {(layer.low !== 0 || layer.high !== 127) && (
                          <span className="text-notator-text-muted">
                            {" "}
                            {layer.low}–{layer.high}
                          </span>
                        )}
                        {!!layer.delayMs && (
                          <span className="text-notator-cyan">
                            {" "}
                            ≈{layer.delayMs} ms
                          </span>
                        )}
                        {layer.k1?.am && layer.k1.source === layer.k1.am.modulator && (
                          <span className="ml-1 inline-block whitespace-nowrap text-notator-cyan">
                            AM S{layer.k1.source} → S{layer.k1.am.carrier}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                  <button
                    className={control}
                    type="button"
                    onClick={() => apply([part])}
                  >
                    Use on Ch {part.channel + 1}
                  </button>
                </div>
              ))}
              {profiles.length > 1 && (
                <button
                  type="button"
                  className={control}
                  onClick={() => apply(profiles)}
                >
                  Use all {profiles.length} channels
                </button>
              )}
              <p role="status" className="text-notator-cyan">
                {feedback}
              </p>
              <p className="text-notator-text-muted">
                {layered
                  ? "Saw 1–19 and Square 1–5 use separate harmonic shapes. Other sources include sine waves, noise and GM approximations. Timing and AM depth are estimates. Omnibus loops are omitted. "
                  : "The browser uses a fixed GM approximation. "}
                Soft and loud split at velocity 64. MIDI output and export keep
                the original program changes.
              </p>
            </>
          )}
        </div>
      </details>
    </section>
  );
}

export function CompanionBank({
  setup,
  source,
  ...actions
}: Actions & { setup: DeviceSetup; source?: SongData }) {
  const [bank, setBank] =
    useState<Awaited<ReturnType<typeof readCompanionFiles>>>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [generation, setGeneration] = useState(0);
  const token = useRef(0);
  const hint = bankHint(setup, K1),
    rolandHint = bankHint(setup, U20);
  const drum = bankHint(setup, HR16),
    korg = bankHint(setup, M1);
  async function open(files: File[]) {
    const now = ++token.current;
    setLoading(true);
    setError("");
    setBank(undefined);
    try {
      const data = await readCompanionFiles(files);
      if (token.current === now) {
        setBank(data);
        setGeneration(now);
      }
    } catch (e) {
      if (token.current === now)
        setError(e instanceof Error ? e.message : "Could not open this bank.");
    } finally {
      if (token.current === now) setLoading(false);
    }
  }
  return (
    <details
      id="companion-banks"
      className="border-b border-notator-border px-3 py-2 font-sans text-xs leading-relaxed"
    >
      <summary className="cursor-pointer py-1 text-notator-accent">
        Load a local sound bank
        {drum ? " · HR-16 " + hrSlot(drum.program) + "?" : ""}
        {rolandHint ? " · U-20 " + u20Patch(rolandHint.program) + "?" : ""}
        {hint ? " · " + k1Slot(hint.program) : ""}
        {korg ? " · M1 PC " + korg.program + "?" : ""}
      </summary>
      <div className="mt-2 space-y-2">
        <p className="text-notator-text-muted">
          Choose a .SON backup, a .mid file or related .syx files together (2 MB
          total). Supports HR-16, Korg M1, Kawai K1, Roland U-20 / U-220 and
          Sound Canvas. Files stay on this device. Staged sounds apply to this
          listening session only.
        </p>
        <input
          type="file"
          accept=".syx,.mid,.midi,.son"
          multiple
          aria-label="Choose a local SON, MIDI or SysEx sound bank"
          className="w-full max-w-full file:mr-2 file:rounded file:border file:border-notator-border file:bg-notator-panel file:px-2 file:py-1 file:text-notator-accent"
          onChange={(e) => {
            const files = Array.from(e.currentTarget.files ?? []);
            e.currentTarget.value = "";
            if (files.length) void open(files);
          }}
        />
        {loading && <p role="status">Reading patches…</p>}
        {error && (
          <p role="alert" className="text-notator-amber">
            {error}
          </p>
        )}
        {bank && (
          <div key={generation} className="space-y-2">
            {bank.warnings.map((w) => (
              <p key={w} className="text-notator-amber">
                {w}
              </p>
            ))}
            {bank.hr16.map((lib, i) => (
              <Hr16BankPanel
                key={i}
                companion={"Bank " + (i + 1)}
                source={source}
                library={lib}
                hint={drum}
                exportMidi={bank.exportHr16}
                actions={actions}
              />
            ))}
            {bank.m1.map((lib, i) => (
              <M1BankPanel
                key={i}
                companion={"Bank " + (i + 1)}
                library={lib}
                hint={korg}
                actions={actions}
              />
            ))}
            {bank.gs.map((lib, i) => (
              <SoundCanvasPanel key={i} library={lib} {...actions} />
            ))}
            {bank.u20.map((lib, i) => (
              <U20BankPanel
                key={i}
                library={lib}
                companion
                hint={rolandHint}
                {...actions}
              />
            ))}
            {bank.k1.map((lib, i) => (
              <K1BankPanel key={i} library={lib} hint={hint} {...actions} />
            ))}
          </div>
        )}
      </div>
    </details>
  );
}
