"use client";

import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
  enabled,
  type Switch,
  type StaffGesture,
} from "@/lib/score/staff-edit";
import type { TrackStaffStyle } from "@/lib/son-parser/types";

export type ChangeStaff = (slot: number, gesture: StaffGesture) => void;

const controls: [Switch, string, string][] = [
  [
    "mini",
    "Mini",
    "Small staff (M). Shift-M applies the active size to all visible parts.",
  ],
  ["vocal", "Vocal", "Disable automatic beams (V)"],
  ["interpret", "Interpret", "Interpret written durations (I)"],
  ["rest", "Rest correction", "Correct short gaps (R)"],
  [
    "empty",
    "Empty",
    "Leave space for handwriting while keeping signs and lyrics",
  ],
  ["brace", "Brace", "Brace to the part above"],
  ["bracket", "Bracket", "Bracket to the part above"],
  ["join", "Link bars", "Connect barlines to the part above"],
];
const keyMap: Record<string, Switch> = {
  KeyM: "mini",
  KeyV: "vocal",
  KeyI: "interpret",
  KeyR: "rest",
};

export function StaffControls({
  slot,
  style,
  first,
  apply,
  undo,
}: {
  slot: number;
  style?: TrackStaffStyle | null;
  first: boolean;
  apply: ChangeStaff;
  undo?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const press = useEffectEvent((e: KeyboardEvent) => {
    const control = keyMap[e.code];
    if (
      !control ||
      !style ||
      e.defaultPrevented ||
      e.isComposing ||
      e.repeat ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      (e.shiftKey && control !== "mini") ||
      document.querySelector("dialog[open]") ||
      (e.target instanceof HTMLElement &&
        e.target.closest("input,textarea,select,[contenteditable=true]"))
    )
      return;
    e.preventDefault();
    apply(slot, { kind: "toggle", control, all: e.shiftKey });
  });
  useEffect(() => {
    const handle = (e: KeyboardEvent) => press(e);
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, []);
  if (!style) return null;
  const cls =
    "shrink-0 rounded border px-2 py-1 font-semibold disabled:opacity-40 disabled:cursor-not-allowed ";
  const inactive =
    "border-notator-border bg-notator-bg text-notator-text-muted hover:enabled:border-notator-accent";
  const active =
    "border-notator-accent bg-notator-accent/10 text-notator-accent";
  return (
    <>
      <button
        type="button"
        aria-expanded={expanded}
        className={cls + (expanded ? active : inactive)}
        title="Staff settings and spacing"
        onClick={() => setExpanded((v) => !v)}
      >
        Staff
      </button>
      {expanded && (
        <div
          className="flex shrink-0 items-center gap-1"
          role="group"
          aria-label="Quick staff settings"
        >
          {controls.map(([control, label, title]) => {
            const selected = enabled(style, control);
            const group =
              control === "brace" ||
              control === "bracket" ||
              control === "join";
            return (
              <button
                key={control}
                type="button"
                disabled={group && first}
                title={title}
                aria-pressed={selected}
                className={cls + (selected ? active : inactive)}
                onClick={(e) =>
                  apply(slot, {
                    kind: "toggle",
                    control,
                    all: e.shiftKey && (control === "mini" || group),
                  })
                }
              >
                {label}
              </button>
            );
          })}
          {undo && (
            <button
              type="button"
              onClick={undo}
              className={cls + inactive}
              title="Swap the last track edit or grouped staff change"
            >
              Undo edit
            </button>
          )}
          <span className="pr-1 pl-0.5 text-notator-text-muted">
            Drag a clef to move staves. Right-drag moves one.
          </span>
        </div>
      )}
    </>
  );
}

interface GripProps {
  slot: number;
  lower: boolean;
  top: number;
  x: number;
  value: number;
  apply: ChangeStaff;
  color: string;
}
export function StaffGrip({
  slot,
  lower,
  top,
  x,
  value,
  apply,
  color,
}: GripProps) {
  const drag = useRef<{
    id: number;
    origin: number;
    scale: number;
    right: boolean;
    commit: ChangeStaff;
  } | null>(null);
  const [delta, setDelta] = useState<number | null>(null);
  const distance = (e: PointerEvent<SVGRectElement>) => {
    const d = drag.current;
    return d?.id === e.pointerId
      ? Math.round((e.clientY - d.origin) / d.scale / 1.5)
      : 0;
  };
  const cancel = () => {
    drag.current = null;
    setDelta(null);
  };
  return (
    <g>
      <rect
        data-staff-grip={lower ? "lower" : "upper"}
        x={x}
        y={top - 5}
        width={24}
        height={46}
        rx={3}
        fill={color}
        fillOpacity={delta == null ? 0 : 0.1}
        className="cursor-ns-resize touch-none hover:fill-opacity-10"
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (drag.current || (e.button !== 0 && e.button !== 2)) return;
          e.preventDefault();
          e.stopPropagation();
          const scale = Math.abs(e.currentTarget.getScreenCTM()?.d ?? 0);
          if (!scale) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            id: e.pointerId,
            origin: e.clientY,
            scale,
            right: e.button === 2 || e.altKey,
            commit: apply,
          };
          setDelta(0);
        }}
        onPointerMove={(e) => {
          if (drag.current?.id === e.pointerId) setDelta(distance(e));
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          const amount = distance(e);
          cancel();
          if (amount)
            d.commit(slot, {
              kind: "move",
              delta: amount,
              lower,
              independent: d.right,
            });
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
      >
        <title>
          Drag to set the gap. Right-drag or Alt-drag to move only this staff.
        </title>
      </rect>
      {delta != null && (
        <g
          transform={`translate(${x} ${top + delta * 1.5})`}
          pointerEvents="none"
          fill={color}
        >
          <path d="M0 0H100" fill="none" stroke={color} strokeDasharray="3 2" />
          <text x={26} y={-5} fontSize={11} fontWeight={700}>
            Gap {value} {delta >= 0 ? "+" : "−"} {Math.abs(delta)}
          </text>
        </g>
      )}
    </g>
  );
}
