"use client";

import { useState } from "react";

interface CommitNumberInputProps {
  id?: string;
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  width?: number | string;
  className?: string;
  ariaLabel?: string;
  onCommit: (value: number) => void;
}

/**
 * Shared numeric input that buffers edits until blur/Enter, clamps to `[min, max]`,
 * reverts cleanly on Escape, and stops keyboard shortcut propagation.
 */
export function CommitNumberInput({
  id,
  value,
  min,
  max,
  disabled,
  width,
  className = "w-14",
  ariaLabel,
  onCommit,
}: CommitNumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);

  const commit = () => {
    if (draft === null) return;
    const v = Math.max(min, Math.min(max, Math.round(Number(draft))));
    setDraft(null);
    if (Number.isFinite(v) && v !== value) onCommit(v);
  };

  return (
    <input
      id={id}
      type="number"
      aria-label={ariaLabel}
      className={`rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-right text-[10px] tabular-nums text-notator-text disabled:opacity-40 ${className}`}
      style={width !== undefined ? { width } : undefined}
      value={draft ?? value}
      min={min}
      max={max}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        else if (e.key === "Escape") {
          setDraft(null);
          (e.target as HTMLInputElement).blur();
        }
        e.stopPropagation();
      }}
    />
  );
}

interface CommitTextInputProps {
  id?: string;
  value: string;
  maxLength?: number;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
  onCommit: (value: string) => void;
}

/**
 * Shared text input that buffers edits until blur/Enter and reverts on Escape.
 */
export function CommitTextInput({
  id,
  value,
  maxLength,
  placeholder,
  disabled,
  className = "w-full",
  ariaLabel,
  onCommit,
}: CommitTextInputProps) {
  const [draft, setDraft] = useState<string | null>(null);

  const commit = () => {
    if (draft === null) return;
    const next = draft;
    setDraft(null);
    if (next !== value) onCommit(next);
  };

  return (
    <input
      id={id}
      type="text"
      aria-label={ariaLabel}
      maxLength={maxLength}
      placeholder={placeholder}
      disabled={disabled}
      className={`rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px] text-notator-text disabled:opacity-40 ${className}`}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        else if (e.key === "Escape") {
          setDraft(null);
          (e.target as HTMLInputElement).blur();
        }
        e.stopPropagation();
      }}
    />
  );
}
