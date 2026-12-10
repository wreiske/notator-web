"use client";

import { useEffect, useRef, type ReactNode } from "react";

interface NativeDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  /** Tailwind width class e.g. "w-[560px]" */
  widthClass?: string;
  children: ReactNode;
  footer?: ReactNode;
  id?: string;
}

/**
 * Accessible Notator SL 3.21 modal built on native HTML `<dialog>` (`showModal()`).
 * Uses `overscroll-behavior: contain` on `:modal` and `::backdrop`, closes cleanly
 * on Escape (`cancel` event) or backdrop click, and returns focus automatically.
 */
export function NativeDialog({
  open,
  onClose,
  title,
  subtitle,
  widthClass = "w-[540px]",
  children,
  footer,
  id,
}: NativeDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      id={id}
      aria-labelledby={id ? `${id}-title` : undefined}
      className={`notator-native-dialog ${widthClass} flex flex-col`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        // Click on the ::backdrop hits the <dialog> element itself
        if (e.target === ref.current) {
          onClose();
        }
      }}
    >
      <div className="notator-dialog-titlebar justify-between">
        <div className="flex items-center gap-2 min-w-0">
          <span
            id={id ? `${id}-title` : undefined}
            className="font-bold uppercase tracking-wider truncate"
          >
            {title}
          </span>
          {subtitle && (
            <span className="text-[10px] text-white/75 truncate">
              {subtitle}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="notator-dialog-close"
          aria-label={`Close ${title}`}
        >
          ✕
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 text-[11px]">{children}</div>

      {footer && (
        <div className="flex items-center justify-end gap-2 border-t border-notator-border bg-notator-surface px-3 py-2">
          {footer}
        </div>
      )}
    </dialog>
  );
}
