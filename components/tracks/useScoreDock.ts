"use client";

import { useCallback, useState } from "react";

/**
 * Account for the actual space left by the transport, collaboration bar,
 * notifications and mobile tabs. Remember the two layouts independently so
 * rotating a device can't leave a landscape score covering portrait tracks.
 */
export function useScoreDock() {
  const [compact, setCompact] = useState(true);
  const [docked, setDocked] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const measure = useCallback((workspace: HTMLElement | null) => {
    if (!workspace) return;
    // Measure once on attachment. Waiting for the first resize delivery
    // lets a full-height track list shift when the score appears. Later
    // resizes use the browser's measurement, including fractional heights.
    const update = (height: number) => setCompact(height < 494);
    update(workspace.getBoundingClientRect().height);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => update(entry.contentRect.height));
    observer.observe(workspace);
    return () => observer.disconnect();
  }, []);
  return {
    measure,
    compact,
    visible: compact ? expanded : docked,
    toggle: () => (compact ? setExpanded : setDocked)((value) => !value),
  };
}
