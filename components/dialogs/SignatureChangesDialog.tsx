"use client";

import { useState } from "react";
import type { SignatureChange } from "@/lib/son-parser/types";
import { NativeDialog } from "@/components/ui/NativeDialog";

interface SignatureChangesDialogProps {
  open: boolean;
  signatures: SignatureChange[];
  ticksPerMeasure: number;
  onChangeMeter: (tick: number, numerator: number, denominator: number) => boolean;
  onClose: () => void;
}

const DENOMINATORS = [1, 2, 4, 8, 16, 32] as const;

function tickForBar(signatures: SignatureChange[], targetBar: number, fallbackMeasure: number): number {
  const barNum = Math.max(1, Math.round(targetBar));
  if (barNum === 1 || signatures.length === 0) {
    return barNum === 1 ? 0 : (barNum - 1) * fallbackMeasure;
  }
  let active = signatures[0];
  for (const sig of signatures) {
    if (sig.bar <= barNum) active = sig;
    else break;
  }
  return active.tick + (barNum - active.bar) * active.barTicks;
}

/**
 * Notator SL 3.21 `Edit -> Signature Changes` (`CR3 0xa7`):
 * inspect and add/update Slot 15 time signature changes across bars.
 */
export function SignatureChangesDialog({
  open,
  signatures,
  ticksPerMeasure,
  onChangeMeter,
  onClose,
}: SignatureChangesDialogProps) {
  const [bar, setBar] = useState(1);
  const [numerator, setNumerator] = useState(signatures[0]?.numerator ?? 4);
  const [denominator, setDenominator] = useState(signatures[0]?.denominator ?? 4);
  const [status, setStatus] = useState<string | null>(null);

  const applyChange = (targetBar: number, num: number, den: number) => {
    const tick = tickForBar(signatures, targetBar, ticksPerMeasure);
    if (onChangeMeter(tick, num, den)) {
      setStatus(`Set bar ${targetBar} to ${num}/${den}.`);
    } else {
      setStatus("Could not update time signature at that bar.");
    }
  };

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="Signature Changes (Slot 15)"
      subtitle="View and insert bar-line meter changes across the song."
      widthClass="w-[520px]"
      id="signature-changes-dialog"
      footer={
        <>
          {status && (
            <span className="mr-auto text-[10px] text-notator-cyan">{status}</span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px] text-notator-text-dim"
          >
            Close
          </button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        <div className="max-h-52 overflow-auto rounded border border-notator-border bg-notator-bg-deep">
          <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
            <thead className="sticky top-0 bg-notator-surface text-[9px] uppercase text-notator-text-muted">
              <tr>
                <th className="px-2 py-1 text-right">Bar</th>
                <th className="px-2 py-1 text-left">Signature</th>
                <th className="px-2 py-1 text-right">View Tick</th>
                <th className="px-2 py-1 text-right">Bar Ticks</th>
              </tr>
            </thead>
            <tbody>
              {signatures.map((sig, i) => (
                <tr
                  key={`${sig.bar}-${sig.tick}-${i}`}
                  onClick={() => {
                    setBar(Math.max(1, sig.bar));
                    setNumerator(sig.numerator);
                    setDenominator(sig.denominator);
                  }}
                  className="cursor-pointer border-t border-notator-border/40 hover:bg-notator-surface-hover"
                >
                  <td className="px-2 py-1 text-right font-bold">{sig.bar}</td>
                  <td className="px-2 py-1 font-bold text-notator-cyan">
                    {sig.numerator}/{sig.denominator}
                  </td>
                  <td className="px-2 py-1 text-right text-notator-text-dim">{sig.tick}</td>
                  <td className="px-2 py-1 text-right text-notator-text-dim">{sig.barTicks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-3 gap-2 rounded border border-notator-border/60 bg-notator-surface/40 p-2.5 text-[11px]">
          <label className="flex flex-col gap-1">
            <span className="text-[10px] text-notator-text-muted">Bar #</span>
            <input
              id="sig-change-bar"
              type="number"
              min={1}
              max={999}
              value={bar}
              onChange={(e) => setBar(Math.max(1, Number(e.target.value)))}
              className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-xs tabular-nums"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] text-notator-text-muted">Numerator</span>
            <input
              id="sig-change-num"
              type="number"
              min={1}
              max={32}
              value={numerator}
              onChange={(e) => setNumerator(Math.max(1, Math.min(32, Number(e.target.value))))}
              className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-xs tabular-nums"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[10px] text-notator-text-muted">Denominator</span>
            <select
              id="sig-change-den"
              value={denominator}
              onChange={(e) => setDenominator(Number(e.target.value))}
              className="rounded border border-notator-border bg-notator-bg px-2 py-1 text-xs tabular-nums"
            >
              {DENOMINATORS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1">
            {(
              [
                [4, 4],
                [3, 4],
                [6, 8],
                [2, 4],
                [5, 4],
                [7, 8],
                [12, 8],
              ] as const
            ).map(([n, d]) => (
              <button
                key={`${n}/${d}`}
                type="button"
                onClick={() => {
                  setNumerator(n);
                  setDenominator(d);
                }}
                className="notator-btn rounded border-notator-border bg-notator-bg px-2 py-0.5 text-[10px] text-notator-text-dim hover:text-notator-text"
              >
                {n}/{d}
              </button>
            ))}
          </div>
          <button
            type="button"
            id="btn-apply-sig-change"
            onClick={() => applyChange(bar, numerator, denominator)}
            className="notator-btn rounded border-notator-accent bg-notator-accent px-3 py-1 text-[10px] font-bold text-white"
          >
            Set Bar {bar} ({numerator}/{denominator})
          </button>
        </div>
      </div>
    </NativeDialog>
  );
}
