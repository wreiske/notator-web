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
    const update = () => setCompact(workspace.clientHeight < 494);
    // Initial delivery is after layout. Reading clientHeight synchronously
    // here would lay out every player pane inside the React commit.
    if (typeof ResizeObserver === "undefined") return update();
    const observer = new ResizeObserver(update);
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
