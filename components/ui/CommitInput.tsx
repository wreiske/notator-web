"use client";

import {
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { applyDynamicMouseDelta } from "@/lib/notator/mouse-ux";
import { useMouseUx } from "@/lib/ui/mouse-ux-context";

/** Buffer a draft until blur or Enter. Escape cancels only this edit, including
 * when the field is inside a modal. */
function useDraft(value: string, onCommit: (next: string) => void) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancel = useRef(false);
  return {
    clearDraft: () => setDraft(null),
    setDraftValue: (v: string) => setDraft(v),
    input: {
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
  const { mouseAsSlider, dynamicMouse } = useMouseUx();
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    lastY: number;
    startValue: number;
    currentValue: number;
    dragging: boolean;
  } | null>(null);

  const snapClamp = (n: number) => {
    const snapped = Number((Math.round(n / step) * step).toFixed(8));
    return Math.max(min, Math.min(max, snapped));
  };

  const { clearDraft, setDraftValue, input } = useDraft(String(value), (draft) => {
    // Browsers report an empty string for incomplete numbers like "-".
    if (!draft.trim()) return;
    const number = Number(draft);
    if (!Number.isFinite(number)) return;
    const next = snapClamp(number);
    if (next !== value) onCommit(next);
  });

  const handlePointerDown = (e: PointerEvent<HTMLInputElement>) => {
    if (!mouseAsSlider || disabled || e.button !== 0) return;
    if (e.altKey) {
      e.preventDefault();
      const reset = snapClamp(0);
      if (reset !== value) onCommit(reset);
      return;
    }
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      lastY: e.clientY,
      startValue: value,
      currentValue: value,
      dragging: false,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLInputElement>) => {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const totalDy = d.startY - e.clientY;
    if (!d.dragging) {
      if (Math.abs(totalDy) < 3) return;
      d.dragging = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore in synthetic environments.
      }
      e.currentTarget.blur();
    }
    const rawStepDy = d.lastY - e.clientY;
    d.lastY = e.clientY;
    const accelDy = applyDynamicMouseDelta(rawStepDy, dynamicMouse);
    const mult = e.shiftKey || (e.buttons & 3) === 3 ? 10 : 1;
    const rangeScale = Math.max(1, Math.min(16, Math.floor((max - min) / 120) + 1));
    const delta = Math.round(accelDy / 2) * step * mult * rangeScale;
    if (delta !== 0) {
      const next = snapClamp(d.currentValue + delta);
      if (next !== d.currentValue) {
        d.currentValue = next;
        setDraftValue(String(next));
      }
    }
  };

  const handlePointerUp = (e: PointerEvent<HTMLInputElement>) => {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.pointerId) return;
    dragRef.current = null;
    if (d.dragging) {
      e.preventDefault();
      clearDraft();
      if (d.currentValue !== d.startValue) {
        onCommit(d.currentValue);
      }
    }
  };

  return (
    <input
      id={id}
      type="number"
      inputMode={step < 1 ? "decimal" : min >= 0 ? "numeric" : undefined}
      aria-label={ariaLabel}
      className={`notator-commit-number rounded border border-notator-border bg-notator-bg px-1 py-0.5 text-right text-[10px] tabular-nums text-notator-text hover:enabled:border-notator-border-bright disabled:opacity-60 ${mouseAsSlider && !disabled ? "cursor-ns-resize" : ""} ${className}`}
      style={width !== undefined ? { width } : undefined}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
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
  const { input } = useDraft(value, onCommit);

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
