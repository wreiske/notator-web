"use client";

import { useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";

/** Buffer a draft until blur or Enter. Escape cancels only this edit, including
 * when the field is inside a modal. */
function useDraft(value: string, onCommit: (next: string) => void) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancel = useRef(false);
  return {
    value: draft ?? value,
    onChange(event: ChangeEvent<HTMLInputElement>) {
      setDraft(event.target.value);
    },
    onBlur() {
      const changed = !cancel.current && draft !== null && draft !== value;
      cancel.current = false;
      setDraft(null);
      if (changed) onCommit(draft);
    },
    onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
      event.stopPropagation();
      if (event.nativeEvent.isComposing) return;
      if (event.key !== "Enter" && event.key !== "Escape") return;
      event.preventDefault();
      // blur() runs synchronously, before React flushes state updates.
      cancel.current = event.key === "Escape";
      event.currentTarget.blur();
    },
  };
}

interface CommitNumberInputProps {
  id?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  width?: number | string;
  className?: string;
  ariaLabel?: string;
  onCommit: (value: number) => void;
}

export function CommitNumberInput({
  id,
  value,
  min,
  max,
  step = 1,
  disabled,
  width,
  className = "w-14",
  ariaLabel,
  onCommit,
}: CommitNumberInputProps) {
  const input = useDraft(String(value), (draft) => {
    // Browsers report an empty string for incomplete numbers like "-".
    if (!draft.trim()) return;
    const number = Number(draft);
    if (!Number.isFinite(number)) return;
    const snapped = Number((Math.round(number / step) * step).toFixed(8));
    const next = Math.max(min, Math.min(max, snapped));
    if (next !== value) onCommit(next);
  });

  return (
    <input
      id={id}
      type="number"
      inputMode={step < 1 ? "decimal" : min >= 0 ? "numeric" : undefined}
      aria-label={ariaLabel}
      className={`notator-commit-number rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-right text-[10px] tabular-nums text-notator-text hover:enabled:border-notator-border-bright disabled:opacity-60 ${className}`}
      style={width !== undefined ? { width } : undefined}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      {...input}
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
  const input = useDraft(value, onCommit);

  return (
    <input
      id={id}
      type="text"
      aria-label={ariaLabel}
      maxLength={maxLength}
      placeholder={placeholder}
      disabled={disabled}
      className={`rounded border border-notator-border bg-notator-bg px-1.5 py-0.5 text-[10px] text-notator-text hover:enabled:border-notator-border-bright disabled:opacity-60 ${className}`}
      {...input}
    />
  );
}
