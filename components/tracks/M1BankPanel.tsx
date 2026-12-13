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

import { BankAudition, type BankActions } from "./BankAudition";
import type { BankHint } from "@/lib/midi/device-setup";

const kinds = ["Single", "Layer", "Keyboard split", "Velocity switch", "Multi"];
const slot = (n: number, card = false) =>
  (card ? "C" : "I") + String(n).padStart(2, "0");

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
            (item.second !== undefined ? " + " + item.second : "");
      return {
        i,
        text:
          name +
          " · " +
          info +
          (v && !v.drum ? " ≈ " + getInstrumentName(v.gm) : ""),
      };
    })
    .filter((r) => r.text.toLowerCase().includes(term));
  const preferred =
    choice ?? (tab === "kit" ? undefined : (hint?.program ?? selected));
  const entry = rows.find((r) => r.i === preferred) ?? rows[0];
  const idx = entry?.i;
  const preview =
    idx != null && actions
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
          {programs.length} programs · {combinations.length} combinations ·{" "}
          {global?.kits.length ?? 0} drum kits · Global ch{" "}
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
                Uses GM samples for the stored oscillators, key and velocity
                ranges, level, pan and pitch. Full effects, envelopes and card
                waveforms are unavailable.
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
