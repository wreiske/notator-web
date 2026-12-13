"use client";

import { useEffect, useState } from "react";

export interface Notice {
  message: string;
  notepad?: boolean;
}

/** A temporary message never resizes the score or steals keyboard focus. */
export function PlayerNotice({
  notice,
  dismiss,
  openNotepad,
}: {
  notice: Notice;
  dismiss: () => void;
  openNotepad: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  useEffect(() => {
    if (focused || hovered) return;
    const timer = setTimeout(dismiss, notice.notepad ? 6000 : 3500);
    return () => clearTimeout(timer);
  }, [notice, dismiss, focused, hovered]);

  return (
    <div className="relative h-0 flex-none" data-notepad-notice={notice.notepad}>
      <div
        className="player-notice"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        <span role="status">{notice.message}</span>
        {notice.notepad && (
          <button
            type="button"
            onClick={() => {
              dismiss();
              openNotepad();
            }}
          >
            Open Notepad
          </button>
        )}
        <button type="button" onClick={dismiss} aria-label="Dismiss notification" title="Dismiss">
          ×
        </button>
      </div>
    </div>
  );
}
