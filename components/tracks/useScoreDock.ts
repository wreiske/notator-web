"use client";

import { useCallback, useState } from "react";

/**
 * Account for the actual space left by the transport, collaboration bar,
 * notifications and mobile tabs. Remember the two layouts independently so
 * rotating a device can't leave a landscape score covering portrait tracks.
 */
export function useScoreDock() {
  // Reserve the split layout on first paint. The workspace container query
  // hides the dock on short screens until the first size notification.
  const [compact, setCompact] = useState(false);
  const [docked, setDocked] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const measure = useCallback((workspace: HTMLElement | null) => {
    if (!workspace) return;
    // Reading the bounds while React attaches this ref forces layout of
    // the entire workstation in the same task as rendering the song.
    const update = (height: number) => setCompact(height < 494);
    if (typeof ResizeObserver === "undefined") {
      update(workspace.getBoundingClientRect().height);
      return;
    }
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
