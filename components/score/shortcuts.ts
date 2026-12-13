/** Keep staff, page and view shortcuts out of fields and nested score dialogs. */
export function isScoreShortcut(e: KeyboardEvent) {
  return (
    !e.defaultPrevented &&
    !e.isComposing &&
    !e.repeat &&
    !e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    e.target instanceof Element &&
    e.target.closest("dialog[open]")?.id === "score-editor-modal" &&
    !e.target.closest("input,textarea,select,[contenteditable=true]")
  );
}
