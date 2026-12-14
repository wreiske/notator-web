"use client";

import { useState } from "react";
import {
  type M1Combination,
  type M1Library,
  m1Voice,
  m1Audition,
  type M1Selection,
} from "@/lib/midi/korg-m1";
import { getInstrumentName } from "@/lib/midi/gm-instruments";
import { m1DelayMs } from "@/lib/midi/m1-voice";

import { BankAudition, type BankActions } from "./BankAudition";
import type { BankHint } from "@/lib/midi/device-setup";

const kinds = ["Single", "Layer", "Keyboard split", "Velocity switch", "Multi"];
const slot = (n: number, card = false) =>
  (card ? "C" : "I") + String(n).padStart(2, "0");
const count = (n: number, item: string) =>
  n + " " + item + (n === 1 ? "" : "s");

function Parts({
  combo,
  library,
}: {
  combo: M1Combination;
  library: M1Library;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left tabular-nums">
        <thead className="text-notator-text-muted">
          <tr>
            {[
              "Part",
              "Ch",
              "Program",
              "Level",
              "Pan",
              "Key range",
              "Velocity",
              "Shift",
              "Detune",
            ].map((s) => (
              <th className="whitespace-nowrap px-2 py-1.5 font-medium" key={s}>
                {s}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {combo.parts.map((t) => {
            const card = t.program >= 100;
            const number = t.program % 100;
            const p =
              card === library.card ? library.programs[number] : undefined;
            const pan = t.instrumentPan
              ? "Kit"
              : t.pan === 5
                ? "Center"
                : t.pan <= 10
                  ? (t.pan < 5 ? "L" : "R") + Math.abs(t.pan - 5)
                  : ["C", "C+D", "D"][t.pan - 11];
            return (
              <tr
                key={t.index}
                className="whitespace-nowrap border-t border-notator-border/70"
              >
                <td className="px-2 py-1">{t.index + 1}</td>
                <td className="px-2">
                  {1 + (combo.kind === 4 ? t.channel : library.globalChannel)}
                </td>
                <td className="px-2">
                  <span className="mr-2 font-mono text-notator-cyan">
                    {slot(number, card)}
                  </span>
                  {p?.name || "—"}
                </td>
                <td className="px-2">{t.level}</td>
                <td className="px-2">{pan}</td>
                <td className="px-2">
                  {t.low}–{t.high}
                </td>
                <td className="px-2">
                  {t.minVelocity}–{t.maxVelocity}
                </td>
                <td className="px-2">{t.transpose}</td>
                <td className="px-2">{t.detune}¢</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const field =
  "min-w-0 max-w-full rounded-md border border-notator-border bg-notator-bg px-2 py-1.5";

const signed = (n: number) => (n > 0 ? "+" : "") + n;

function Oscillators({
  program,
  part,
  actions,
}: {
  program: M1Library["programs"][number];
  part?: ReturnType<typeof m1Audition>["parts"][number];
  actions?: BankActions;
}) {
  if (program.mode === 2 || !program.oscillators) return null;
  return (
    <div className="space-y-2">
      <p className="text-notator-text-muted">
        {program.mode === 1 ? "Double" : "Single"} ·{" "}
        {program.mono ? "Mono" : "Poly"}
        {program.hold && " · Hold"}
        {program.bend != null && " · Bend " + signed(program.bend) + " st"}
      </p>
      <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr))]">
        {program.oscillators.map((o, i) => {
          const layer = part?.layers?.find((l) => l.m1?.number === i + 1);
          const octave = i ? program.secondOctave : program.octave;
          const silent = !o.level || (!o.amp[1] && !o.amp[3] && !o.amp[5]);
          return (
            <div
              key={i}
              className="min-w-0 space-y-1 rounded-md border border-notator-border bg-notator-bg p-2 tabular-nums"
            >
              <div className="flex flex-wrap items-center justify-between gap-1">
                <strong>
                  OSC {i + 1} · PCM {i ? program.second : program.sound}
                </strong>
                {layer && part && actions && (
                  <button
                    type="button"
                    aria-label={"Hear M1 oscillator " + (i + 1)}
                    onClick={() => actions.listen({ ...part, layers: [layer] })}
                    className="rounded border border-notator-border bg-notator-panel px-2 py-1 text-notator-cyan hover:border-notator-cyan"
                  >
                    ▶ Hear
                  </button>
                )}
              </div>
              <p className="text-notator-text-muted">
                {silent
                  ? "Silent"
                  : layer
                    ? "≈ " + getInstrumentName(layer.gm)
                    : "Preview unavailable"}
              </p>
              <p>
                Level {o.level} · {signed(12 * octave + o.interval)} st ·{" "}
                {signed(o.detune)}¢
              </p>
              <p>
                Cutoff {o.cutoff} · Delay {o.delay}
                {o.delay > 0 && " (≈ " + m1DelayMs(o.delay) + " ms)"}
              </p>
              <details className="text-notator-text-muted">
                <summary className="cursor-pointer py-1 text-notator-accent">
                  Envelope settings
                </summary>
                <table className="w-full text-left">
                  <thead>
                    <tr>
                      <th>Stage</th>
                      <th>Volume</th>
                      <th>Filter</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      "Attack time",
                      "Peak",
                      "Decay time",
                      "Break point",
                      "Slope time",
                      "Sustain",
                      "Release time",
                      "Release level",
                    ].map((name, j) => (
                      <tr key={name}>
                        <td>{name}</td>
                        <td>{o.amp[j] ?? "—"}</td>
                        <td>{o.filter[j]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-1">
                  Velocity {signed(o.velocity)} · Key tracking{" "}
                  {signed(o.keyTrack)} at {o.center}
                </p>
              </details>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function M1BankPanel({
  library,
  actions,
  hint,
  companion,
}: {
  library: M1Library;
  actions?: BankActions;
  hint?: BankHint;
  companion?: string;
}) {
  const {
    port,
    card,
    buffer,
    programs,
    combinations,
    global,
    selected,
    reason,
  } = library;
  const current = selected == null ? null : combinations[selected];
  const [query, setQuery] = useState("");
  const [choice, setChoice] = useState<number>();
  const [tab, setTab] = useState<M1Selection>(
    current
      ? "combination"
      : programs.length
        ? "program"
        : combinations.length
          ? "combination"
          : "kit",
  );
  const bank = buffer ? "Edit buffer" : card ? "Card" : "Internal";
  const term = query.toLowerCase().trim();
  const items =
    tab === "program"
      ? programs
      : tab === "combination"
        ? combinations
        : (global?.kits ?? []);
  const rows = items
    .map((item, i) => {
      const number = buffer ? "Edit" : slot(i, card);
      if (Array.isArray(item))
        return {
          i,
          text: "Kit " + (i + 1) + " · " + item.length + " assignments",
        };
      const name = number + " · " + (item.name || "Untitled");
      if ("parts" in item)
        return {
          i,
          text:
            name +
            " · " +
            kinds[item.kind] +
            " · " +
            item.parts.length +
            " parts",
        };
      const v = m1Voice(item, i);
      const info =
        item.mode === 2
          ? "Drum kit " + (item.sound + 1)
          : "PCM " +
            item.sound +
            (item.second != null ? " + " + item.second : "");
      const second =
        item.second != null
          ? m1Voice({ ...item, sound: item.second }, i)
          : null;
      return {
        i,
        text:
          name +
          " · " +
          info +
          (v && !v.drum ? " ≈ " + getInstrumentName(v.gm) : "") +
          (second ? " + " + getInstrumentName(second.gm) : ""),
      };
    })
    .filter((r) => r.text.toLowerCase().includes(term));
  const preferred =
    choice ?? (tab === "kit" ? undefined : (hint?.program ?? selected));
  const entry = rows.find((r) => r.i === preferred) ?? rows[0];
  const idx = entry?.i;
  const preview =
    idx != null && (actions || tab === "program")
      ? m1Audition(library, tab, idx, hint?.port ?? port, hint?.channel)
      : undefined;
  const combo =
    tab === "combination" && idx != null ? combinations[idx] : undefined;
  const kit = tab === "kit" && idx != null ? global?.kits[idx] : undefined;
  return (
    <section className="min-w-0 overflow-hidden rounded-lg border border-notator-border bg-notator-panel">
      <div className="space-y-1 p-3">
        <h3 className="text-sm font-semibold">
          {companion && companion + " · "}Korg M1 · Port{" "}
          {String.fromCharCode(65 + port)} · {bank}
        </h3>
        <p className="text-notator-text-muted">
          {count(programs.length, "program")} ·{" "}
          {count(combinations.length, "combination")} ·{" "}
          {count(global?.kits.length ?? 0, "drum kit")} · Global ch{" "}
          {library.globalChannel + 1}
        </p>
        {current && selected != null && (
          <p className="pt-1 font-semibold text-notator-cyan">
            Selected {slot(selected, card)} · {current.name} ·{" "}
            {kinds[current.kind]}
          </p>
        )}
        {hint && (
          <p className="text-notator-cyan">
            Song PC {hint.program} · Ch {hint.channel + 1}. Check Program or
            Combination mode before choosing a sound.
          </p>
        )}
        {reason && !companion && <p className="text-notator-amber">{reason}</p>}
      </div>
      {current && <Parts combo={current} library={library} />}
      <details className="border-t border-notator-border">
        <summary className="cursor-pointer px-3 py-2 text-notator-accent">
          Browse saved sounds
        </summary>
        <div className="space-y-2 px-3 pb-3">
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="M1 sound bank"
              value={tab}
              className={field}
              onChange={(e) => {
                setTab(e.target.value as M1Selection);
                setQuery("");
                setChoice(undefined);
              }}
            >
              {!!programs.length && <option value="program">Programs</option>}
              {!!combinations.length && (
                <option value="combination">Combinations</option>
              )}
              {!!global?.kits.length && <option value="kit">Drum kits</option>}
            </select>
            <input
              type="search"
              aria-label="Search saved M1 sounds"
              placeholder="Search number, name or sound"
              value={query}
              onKeyDown={(e) => e.stopPropagation()}
              onChange={(e) => setQuery(e.target.value)}
              className={field + " flex-1 basis-40"}
            />
          </div>
          {entry ? (
            <select
              aria-label="M1 sound"
              value={idx}
              onChange={(e) => setChoice(Number(e.target.value))}
              className={field + " w-full tabular-nums"}
            >
              {rows.map((r) => (
                <option key={r.i} value={r.i}>
                  {r.text}
                </option>
              ))}
            </select>
          ) : (
            <p role="status" className="text-notator-text-muted">
              No sounds match this search.
            </p>
          )}
          {tab === "program" && idx != null && (
            <Oscillators
              key={idx}
              program={programs[idx]}
              part={preview?.parts[0]}
              actions={actions}
            />
          )}
          {preview && actions && (
            <>
              <BankAudition
                key={tab + idx}
                parts={preview.parts}
                multi={preview.multi}
                actions={actions}
              />
              {!!preview.warnings.length && (
                <p className="text-notator-amber">
                  {preview.warnings.join(" ")}
                </p>
              )}
              <p className="text-notator-text-muted">
                Uses GM samples with the saved levels, tuning and ranges.
                Envelope timing and filtering are estimates. Original effects
                and PCM cards are unavailable.
              </p>
            </>
          )}
          {combo && combo !== current && (
            <Parts combo={combo} library={library} />
          )}
          {kit && (
            <div className="max-h-52 divide-y divide-notator-border/60 overflow-auto">
              {kit.map((p) => {
                const key = p.key - (global?.transpose ?? 0);
                const first = preview?.parts[0];
                const available = first?.layers?.some((l) => l.low === key);
                return (
                  <div
                    key={p.key}
                    className="flex flex-wrap gap-x-2 items-center px-1 py-1 tabular-nums"
                  >
                    {actions && first ? (
                      <button
                        type="button"
                        className="rounded px-1 py-0.5 text-notator-cyan disabled:opacity-50 hover:bg-notator-bg"
                        onClick={() => actions.listen(first, key)}
                        disabled={!available}
                        aria-label={"Hear M1 drum at key " + p.key}
                      >
                        ▶ Key {p.key}
                      </button>
                    ) : (
                      "Key " + p.key
                    )}
                    <span>
                      Sound {p.instrument} · Tune {p.tune * 10}¢ · Level{" "}
                      {p.level} · Decay {p.decay} · Pan {p.pan}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
