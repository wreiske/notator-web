"use client";

import { useState } from "react";
import {
  type M1Combination,
  type M1Library,
  m1Voice,
} from "@/lib/midi/korg-m1";
import { getInstrumentName } from "@/lib/midi/gm-instruments";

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

export function M1BankPanel({ library }: { library: M1Library }) {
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
  const [tab, setTab] = useState(
    programs.length
      ? "Programs"
      : combinations.length
        ? "Combinations"
        : "Drum kits",
  );
  const bank = buffer ? "Edit buffer" : card ? "Card" : "Internal";
  const items =
    tab === "Programs" ? programs : tab === "Combinations" ? combinations : [];
  const term = query.trim().toLowerCase();
  const rows = items
    .map((item, i) => ({ i, item, number: buffer ? "Edit" : slot(i, card) }))
    .filter(({ item, number }) =>
      (number + " " + item.name).toLowerCase().includes(term),
    );
  return (
    <section className="min-w-0 overflow-hidden rounded-lg border border-notator-border bg-notator-panel">
      <div className="space-y-1 p-3">
        <h3 className="text-sm font-semibold">
          Korg M1 · Port {String.fromCharCode(65 + port)} · {bank}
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
        {reason && <p className="text-notator-amber">{reason}</p>}
      </div>
      {current && <Parts combo={current} library={library} />}
      <details className="border-t border-notator-border">
        <summary className="cursor-pointer px-3 py-2 text-notator-accent">
          Browse saved sounds
        </summary>
        <div className="flex flex-wrap gap-2 px-3 pb-2">
          <select
            aria-label="M1 sound bank"
            value={tab}
            onChange={(e) => {
              setTab(e.target.value);
              setQuery("");
            }}
            className="rounded border border-notator-border bg-notator-bg px-2 py-1"
          >
            {!!programs.length && <option>Programs</option>}
            {!!combinations.length && <option>Combinations</option>}
            {global && <option>Drum kits</option>}
          </select>
          {tab !== "Drum kits" && (
            <input
              type="search"
              aria-label="Search saved M1 sounds"
              placeholder="Search slot or name"
              value={query}
              onKeyDown={(e) => e.stopPropagation()}
              onChange={(e) => setQuery(e.target.value)}
              className="min-w-0 flex-1 rounded border border-notator-border bg-notator-bg px-2 py-1"
            />
          )}
        </div>
        <div className="max-h-60 divide-y divide-notator-border/60 overflow-auto">
          {rows.map(({ item, i, number }) => {
            if ("parts" in item)
              return (
                <details key={i}>
                  <summary className="cursor-pointer px-3 py-1">
                    <span className="mr-2 font-mono text-notator-cyan">
                      {number}
                    </span>
                    {item.name} · {kinds[item.kind]} · {item.parts.length} parts
                  </summary>
                  <Parts combo={item} library={library} />
                </details>
              );
            const v = m1Voice(item, i);
            const value =
              item.mode === 2
                ? "Drum kit " + (item.sound + 1)
                : "PCM " +
                  item.sound +
                  (item.second !== undefined ? " + " + item.second : "");
            return (
              <div
                className="flex flex-wrap items-center gap-x-3 px-3 py-1"
                key={i}
              >
                <span className="font-mono text-notator-cyan">{number}</span>
                <span className="min-w-24">{item.name || "Unnamed"}</span>
                <span className="text-notator-text-muted">{value}</span>
                {v && !v.drum && (
                  <span className="ml-auto text-notator-text-muted">
                    ≈ {getInstrumentName(v.gm)}
                  </span>
                )}
              </div>
            );
          })}
          {tab !== "Drum kits" && rows.length === 0 && (
            <p className="p-3 text-notator-text-muted">
              No sounds match this search.
            </p>
          )}
          {tab === "Drum kits" &&
            global?.kits.map((kit, i) => (
              <details key={i}>
                <summary className="cursor-pointer px-3 py-1.5 text-notator-cyan">
                  Kit {i + 1} · {kit.length} assignments
                </summary>
                {kit.map((p) => (
                  <p key={p.key} className="px-3 py-0.5 tabular-nums">
                    Key {p.key} · Sound {p.instrument} · Tune {p.tune * 10}¢ ·
                    Level {p.level} · Decay {p.decay} · Pan {p.pan}
                  </p>
                ))}
              </details>
            ))}
        </div>
      </details>
    </section>
  );
}
