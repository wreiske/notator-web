import { NOTATOR_INPUT_LABELS as ports } from "@/lib/midi/midi-manager";
import type { InputHandling } from "@/lib/son-parser/types";

const slots = ["param3", "param2"] as const;

export function LiveTransformSlots({
  value,
  names,
  onChange,
}: {
  value: InputHandling;
  names: string[];
  onChange: (next: InputHandling) => void;
}) {
  return (
    <section
      className="space-y-2 border-t border-notator-border/40 pt-3"
      aria-labelledby="live-transform-title"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h3 id="live-transform-title" className="text-sm font-semibold">
          Realtime Transform
        </h3>
        <span className="text-[11px] text-notator-text-dim">
          After input filters · before recording and Thru
        </span>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-2 gap-y-1.5 text-xs sm:grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)] sm:items-center">
        {value.ports.map((port, i) => (
          <div key={i} className="contents">
            <span className="col-span-2 pt-1 font-semibold text-notator-cyan sm:col-span-1 sm:pt-0">
              {ports[i]}
            </span>
            {slots.map((k, j) => {
              const current = (port[k] >> 2) & 15;
              const which = j === 0 ? "First" : "Then";
              return (
                <label key={k} className="flex min-w-0 flex-col gap-1">
                  <span className="text-[11px] text-notator-text-dim sm:sr-only">
                    {which}
                  </span>
                  <select
                    aria-label={
                      ports[i] +
                      " " +
                      (j === 0 ? "first" : "second") +
                      " Transform set"
                    }
                    value={current}
                    onChange={(e) => {
                      const next = structuredClone(value);
                      next.ports[i][k] =
                        (port[k] & ~0x3c) | (Number(e.target.value) << 2);
                      onChange(next);
                    }}
                    className="min-h-8 w-full min-w-0 truncate rounded border border-notator-border bg-notator-bg px-2 text-xs"
                  >
                    <option value={0}>{which} · Off</option>
                    {names.map((name, n) => (
                      <option key={n} value={n + 1}>
                        {n + 1} · {name || "Untitled"}
                      </option>
                    ))}
                    {current > 10 && (
                      <option value={current}>
                        Special {current} · Preserve
                      </option>
                    )}
                  </select>
                </label>
              );
            })}
          </div>
        ))}
      </div>
      <p className="text-[11px] leading-relaxed text-notator-text-dim">
        Store sets 1–10 in Transform. The second set processes the main event
        only. Copies bypass it. Live input uses channel, data, multiply, add and
        map. Time, length, random and ramp apply to track edits.
      </p>
    </section>
  );
}
