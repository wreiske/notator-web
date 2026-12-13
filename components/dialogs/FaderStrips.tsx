"use client";

import { useRef, useState } from "react";
import { Link2 } from "lucide-react";
import type { RmgTemplate } from "@/lib/son-parser/types";
import {
  channels,
  faderRange,
  faderValue,
  linkedPositions,
} from "@/lib/notator/faders";

export type MovePhase = "drag" | "release" | "single";

interface Props {
  title: string;
  names: (string | undefined)[];
  values: number[];
  selected: number;
  mask: number;
  templates?: RmgTemplate[];
  select: (ch: number) => void;
  link: (ch: number) => void;
  write: (moves: [number, number][], phase: MovePhase) => void;
  active: (busy: boolean) => void;
}

function Level({
  value,
  channel,
  template,
  select,
  write,
}: {
  value: number;
  channel: number;
  template?: RmgTemplate;
  select: () => void;
  write: (value: number) => void;
}) {
  const [text, edit] = useState<string | null>(null);
  const [min, max] = faderRange(template);
  const dirty = useRef(false);
  function commit() {
    if (!dirty.current) return;
    dirty.current = false;
    edit(null);
    if (text?.trim() && Number.isFinite(Number(text)))
      write(faderValue(Number(text), template));
  }
  return (
    <input
      type="text"
      inputMode="numeric"
      maxLength={3}
      aria-label={`Value on channel ${channel + 1}`}
      title={`Type a value from ${min} to ${max}`}
      value={text ?? value}
      onFocus={(e) => {
        select();
        e.currentTarget.select();
      }}
      onChange={(e) => {
        if (/^\d{0,3}$/.test(e.target.value)) {
          dirty.current = true;
          edit(e.target.value);
        }
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Escape" || e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          if (e.key === "Escape") {
            dirty.current = false;
            edit(null);
          }
          e.currentTarget.blur();
        } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          edit(null);
          dirty.current = false;
          write(faderValue(value + (e.key === "ArrowUp" ? 1 : -1), template));
        }
      }}
    />
  );
}

export function FaderStrips({
  title,
  names,
  values,
  selected,
  mask,
  templates,
  select,
  link,
  write,
  active,
}: Props) {
  const drag = useRef<{
    channel: number;
    initial: number[];
    value: number;
  } | null>(null);
  function begin(ch: number) {
    select(ch);
    active(true);
    drag.current = { channel: ch, initial: values, value: values[ch] };
  }
  function end(ch: number) {
    const g = drag.current;
    if (!g || g.channel !== ch) return;
    drag.current = null;
    write([[ch, g.value]], "release");
    active(false);
  }
  function set(ch: number, value: number) {
    const g = drag.current?.channel === ch ? drag.current : null;
    if (g) g.value = value;
    write(
      linkedPositions(g?.initial ?? values, ch, value, mask, templates),
      g ? "drag" : "single",
    );
  }
  return (
    <div className="rmg-strips" role="group" aria-label={title}>
      {channels.map((ch) => {
        const template = templates?.[ch],
          n = ch + 1;
        const [min, max] = faderRange(template);
        const linked = Boolean(mask & (1 << ch));
        const instrument = names[ch]?.trim();
        const label = `${title}, channel ${n}${instrument ? `, ${instrument}` : ""}`;
        const name = String(n).padStart(2, "0");
        return (
          <div
            key={ch}
            className="rmg-strip"
            data-selected={selected === ch}
            data-linked={linked}
            onPointerDown={() => select(ch)}
            onFocus={() => select(ch)}
          >
            <button
              type="button"
              className="rmg-channel"
              title={instrument || `Channel ${n}`}
              aria-label={`Select channel ${n}`}
              aria-pressed={ch === selected}
              onClick={() => select(ch)}
            >
              {name}
              {names.some((n) => n?.trim()) && <span>{instrument || "·"}</span>}
            </button>
            {template?.switchMode ? (
              <button
                type="button"
                className="rmg-switch"
                aria-label={label}
                aria-pressed={!!values[ch]}
                onClick={() => set(ch, values[ch] ? 0 : 1)}
              >
                {values[ch] ? "On" : "Off"}
              </button>
            ) : (
              <div className="rmg-rail">
                <input
                  type="range"
                  aria-label={label}
                  aria-orientation="vertical"
                  min={min}
                  max={max}
                  value={values[ch]}
                  disabled={min === max}
                  onChange={(e) => set(ch, Number(e.target.value))}
                  onPointerDown={(e) => {
                    if (e.button === 0 && e.isPrimary !== false) {
                      begin(ch);
                      e.currentTarget.setPointerCapture?.(e.pointerId);
                    }
                  }}
                  onPointerUp={() => end(ch)}
                  onPointerCancel={() => end(ch)}
                  onLostPointerCapture={() => end(ch)}
                  onKeyDown={(e) => {
                    if (!e.repeat && /^(Arrow|Page|Home|End)/.test(e.key))
                      begin(ch);
                  }}
                  onKeyUp={(e) => {
                    if (/^(Arrow|Page|Home|End)/.test(e.key)) end(ch);
                  }}
                  onBlur={() => end(ch)}
                />
              </div>
            )}
            <Level
              channel={ch}
              template={template}
              value={values[ch]}
              select={() => select(ch)}
              write={(value) => set(ch, value)}
            />
            <button
              type="button"
              className="rmg-link"
              aria-label={`Link channel ${n}`}
              aria-pressed={linked}
              title={`${linked ? "Unlink" : "Link"} channel ${n} for relative moves and partial snapshots`}
              onClick={() => link(ch)}
            >
              <Link2 aria-hidden size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
