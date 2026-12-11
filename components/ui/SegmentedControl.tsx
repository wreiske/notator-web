"use client";

import { useRef } from "react";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  id?: string;
}

interface SegmentedControlProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  /** Compact pill style (default) or full-width bar tab style (mobile panel switcher) */
  variant?: "pill" | "bar";
  className?: string;
}

/**
 * Shared accessible segmented tab/mode control (`role="tablist"` + `role="tab"`).
 * Keeps tabs on a single horizontal row (scrollable if tight), supports ArrowLeft/
 * ArrowRight/Home/End keyboard navigation, and marks active tabs with both shape
 * (underline/border) and contrast rather than color alone.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  variant = "pill",
  className = "",
}: SegmentedControlProps<T>) {
  const listRef = useRef<HTMLDivElement>(null);

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % options.length;
    else if (e.key === "ArrowLeft")
      nextIdx = (idx - 1 + options.length) % options.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = options.length - 1;
    if (nextIdx < 0) return;

    e.preventDefault();
    onChange(options[nextIdx].value);
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>(
      '[role="tab"]',
    );
    buttons?.[nextIdx]?.focus();
  };

  if (variant === "bar") {
    return (
      <div
        ref={listRef}
        role="tablist"
        aria-label={ariaLabel}
        className={`flex flex-nowrap overflow-x-auto no-scrollbar border-b border-notator-border bg-notator-surface ${className}`}
        style={{ scrollSnapType: "inline proximity" }}
      >
        {options.map((opt, idx) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              role="tab"
              id={opt.id}
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => onChange(opt.value)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              style={{ scrollSnapAlign: "start" }}
              className={`relative flex-1 shrink-0 whitespace-nowrap px-3 py-2.5 text-xs font-bold tracking-wide transition-colors ${
                active
                  ? "bg-notator-surface-active text-notator-accent after:absolute after:inset-x-0 after:bottom-0 after:border-b-2 after:border-notator-accent"
                  : "text-notator-text-dim hover:text-notator-text"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex max-w-full shrink-0 flex-nowrap items-center overflow-x-auto no-scrollbar rounded border border-notator-border bg-notator-bg p-0.5 text-[10px] ${className}`}
      style={{ scrollSnapType: "inline proximity" }}
    >
      {options.map((opt, idx) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            id={opt.id}
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            style={{ scrollSnapAlign: "start" }}
            className={`shrink-0 whitespace-nowrap rounded px-2 py-0.5 font-bold transition-colors ${
              active
                ? "border border-notator-border-bright bg-notator-highlight text-white"
                : "border border-transparent text-notator-text-dim hover:text-notator-text"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
