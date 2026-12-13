"use client";

import { useLayoutEffect, useRef, type KeyboardEvent } from "react";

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
  orientation?: "horizontal" | "vertical";
  /** Compact pill style (default) or full-width bar tab style (mobile panel switcher) */
  variant?: "pill" | "bar";
  className?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  orientation = "horizontal",
  variant = "pill",
  className = "",
}: SegmentedControlProps<T>) {
  const listRef = useRef<HTMLDivElement>(null);
  const bar = variant === "bar";
  const selected = options.findIndex((option) => option.value === value);

  // Long tab lists can open with the selected item off-screen. Scroll just the
  // tab strip, keeping the surrounding editor or dialog stationary.
  useLayoutEffect(() => {
    const list = listRef.current;
    const tab = list?.children[selected];
    if (!list || !tab) return;
    const follow = () => {
      const vertical = orientation === "vertical";
      if (vertical ? list.scrollHeight <= list.clientHeight : list.scrollWidth <= list.clientWidth)
        return;
      const bounds = list.getBoundingClientRect();
      const active = tab.getBoundingClientRect();
      if (vertical) {
        if (active.top < bounds.top) list.scrollTop += active.top - bounds.top - 3;
        else if (active.bottom > bounds.bottom) list.scrollTop += active.bottom - bounds.bottom + 3;
      } else {
        if (active.left < bounds.left) list.scrollLeft += active.left - bounds.left - 3;
        else if (active.right > bounds.right) list.scrollLeft += active.right - bounds.right + 3;
      }
    };
    // The initial observer delivery handles the selection itself and lets
    // the browser lay out newly mounted editors before measuring them.
    if (typeof ResizeObserver === "undefined") return follow();
    const observer = new ResizeObserver(follow);
    observer.observe(list);
    observer.observe(tab);
    return () => observer.disconnect();
  }, [selected, orientation, value]);

  function handleKeyDown(event: KeyboardEvent, index: number) {
    if (event.key === "Tab") event.stopPropagation();
    let next: number;
    const vertical = orientation === "vertical";
    if (event.key === (vertical ? "ArrowDown" : "ArrowRight")) next = (index + 1) % options.length;
    else if (event.key === (vertical ? "ArrowUp" : "ArrowLeft"))
      next = (index - 1 + options.length) % options.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = options.length - 1;
    else return;
    event.preventDefault();
    event.stopPropagation();
    listRef.current
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
      [next]?.focus({ preventScroll: true });
    onChange(options[next].value);
  }

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-orientation={orientation}
      data-variant={variant}
      aria-label={ariaLabel}
      className={`notator-segments no-scrollbar min-w-0 max-w-full flex-nowrap overflow-x-auto ${
        bar
          ? "flex border-b border-notator-border bg-notator-surface"
          : "inline-flex items-center rounded-md border border-notator-border bg-notator-bg p-0.5 text-[10px]"
      } ${className}`}
    >
      {options.map((option, index) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          id={option.id}
          aria-selected={selected === index}
          tabIndex={Math.max(0, selected) === index ? 0 : -1}
          onClick={() => onChange(option.value)}
          onKeyDown={(event) => handleKeyDown(event, index)}
          className={`shrink-0 whitespace-nowrap font-bold text-notator-text-muted transition-colors hover:bg-notator-surface-hover hover:text-notator-text ${
            bar
              ? "flex-1 border-b-2 border-transparent px-3 py-2.5 text-xs tracking-wide aria-selected:border-notator-accent aria-selected:bg-notator-surface-active aria-selected:text-notator-accent"
              : "rounded border border-transparent px-2 py-0.5 aria-selected:border-notator-highlight aria-selected:bg-notator-highlight aria-selected:text-white"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
