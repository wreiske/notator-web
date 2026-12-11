"use client";

import { useState } from "react";
import type { NotepadData } from "@/lib/son-parser/types";
import { NativeDialog } from "@/components/ui/NativeDialog";

interface NotepadDialogProps {
  open: boolean;
  initialData: NotepadData | null;
  onSave: (lines: string[]) => void;
  onClose: () => void;
}

const MAX_LINES = 16;
const MAX_COLS = 64;

function normalizeLines(data: NotepadData | null): {
  text: string;
  autoOpen: boolean;
} {
  if (!data) return { text: "", autoOpen: false };
  const raw = [...data.lines];
  while (raw.length > 0 && raw[raw.length - 1].trim() === "") raw.pop();
  const autoOpen = data.autoOpen || (raw[0]?.startsWith("!") ?? false);
  if (autoOpen && raw[0]?.startsWith("!")) {
    raw[0] = raw[0].slice(1);
  }
  return { text: raw.join("\n"), autoOpen };
}

export function NotepadDialog({
  open,
  initialData,
  onSave,
  onClose,
}: NotepadDialogProps) {
  const init = normalizeLines(initialData);
  const [text, setText] = useState(init.text);
  const [autoOpen, setAutoOpen] = useState(init.autoOpen);

  const rawLines = text.split("\n").slice(0, MAX_LINES);
  const lineCount = rawLines.length;

  const handleSave = () => {
    const out: string[] = [];
    for (let i = 0; i < MAX_LINES; i++) {
      let line = (rawLines[i] ?? "").slice(0, MAX_COLS);
      if (i === 0 && autoOpen) {
        line = `!${line.slice(0, MAX_COLS - 1)}`;
      }
      out.push(line);
    }
    onSave(out);
    onClose();
  };

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="Song Notepad"
      subtitle="16 × 64 Atari ST Charset"
      widthClass="w-[620px]"
      id="notepad-dialog"
      footer={
        <>
          <button
            type="button"
            onClick={() => setText("")}
            className="notator-btn mr-auto rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px] text-notator-text-dim hover:text-notator-red"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={onClose}
            className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1 text-[10px] text-notator-text-dim"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="notator-btn rounded border-notator-accent bg-notator-accent px-4 py-1 text-[10px] text-white"
            id="btn-save-notepad"
          >
            Save to .SON
          </button>
        </>
      }
    >
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[10px] text-notator-text-muted">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={autoOpen}
              onChange={(e) => setAutoOpen(e.target.checked)}
            />
            <span>
              Auto-open on load (<code className="text-notator-amber">!</code>{" "}
              on line 1)
            </span>
          </label>
          <span className="shrink-0 whitespace-nowrap tabular-nums text-notator-text-dim">
            {lineCount}/{MAX_LINES} lines · max {MAX_COLS} cols
          </span>
        </div>

        <textarea
          value={text}
          onChange={(e) => {
            const lines = e.target.value
              .split("\n")
              .slice(0, MAX_LINES)
              .map((l) => l.slice(0, MAX_COLS));
            setText(lines.join("\n"));
          }}
          onKeyDown={(e) => e.stopPropagation()}
          rows={16}
          cols={64}
          spellCheck={false}
          placeholder="Enter song notes, studio patch sheet, tempo/mix cues..."
          className="w-full resize-none rounded border border-notator-border-bright bg-notator-bg p-2.5 font-mono text-xs leading-relaxed text-notator-text outline-none focus:border-notator-accent"
          id="notepad-textarea"
        />
      </div>
    </NativeDialog>
  );
}
