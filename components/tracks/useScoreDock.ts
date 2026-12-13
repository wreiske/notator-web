"use client";

import { useCallback, useState } from "react";
import { flushSync } from "react-dom";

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
    if (typeof ResizeObserver === "undefined") return setCompact(workspace.clientHeight < 494);
    let previous: boolean | undefined;
    const observer = new ResizeObserver(([entry]) => {
      const next = entry.contentRect.height < 494;
      if (next === previous) return;
      previous = next;
      // Commit a mode change before the browser paints the wrong layout.
      // The workspace has size containment, so the score can't resize it.
      flushSync(() => setCompact(next));
    });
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
