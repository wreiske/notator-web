"use client";

import { useLayoutEffect, useRef } from "react";

/** Scroll only the table's own viewport. A sticky header obscures the first
 * part of it, and the visible area changes when the device rotates, the
 * score opens or another panel takes its place. Leave manual scrolling
 * alone between selection and layout changes. */
export function useRowCatch(visibleIndex: number) {
  const listRef = useRef<HTMLDivElement>(null);
  const activeRowRef = useRef<HTMLTableRowElement>(null);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || visibleIndex < 0) return;
    const follow = () => {
      const row = activeRowRef.current;
      if (!row || !list.clientHeight || list.scrollHeight <= list.clientHeight) return;
      const top = list.getBoundingClientRect().top + list.clientTop;
      const visibleTop = top + (list.querySelector("thead")?.offsetHeight ?? 0);
      const bottom = top + list.clientHeight;
      const target = row.getBoundingClientRect();
      if (target.top < visibleTop) list.scrollTop += Math.floor(target.top - visibleTop);
      else if (target.bottom > bottom) list.scrollTop += Math.ceil(target.bottom - bottom);
    };
    // Observe before paint. The initial delivery also handles a selection
    // change, without forcing synchronous layout during a pattern jump.
    if (typeof ResizeObserver === "undefined") return follow();
    const observer = new ResizeObserver(follow);
    observer.observe(list);
    // Row height also changes when switching between touch and desktop.
    if (list.firstElementChild) observer.observe(list.firstElementChild);
    return () => observer.disconnect();
  }, [visibleIndex]);

  return { listRef, activeRowRef };
}
