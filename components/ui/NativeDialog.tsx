"use client";

import { useEffect, useRef, type ReactNode } from "react";

interface NativeDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  /** Tailwind max-width / width class e.g. "w-[560px]" */
  widthClass?: string;
  /** Optional class override for body wrapper (e.g. "p-0" for full-bleed tables) */
  bodyClassName?: string;
  children: ReactNode;
  footer?: ReactNode;
  id?: string;
  closeButtonId?: string;
}

/**
 * Accessible Notator SL 3.21 modal built on native HTML `<dialog>` (`showModal()`).
 * Uses `overscroll-behavior: contain` on `:modal` and `::backdrop`, closes cleanly
 * on Escape (`cancel` event) or backdrop click, adapts cleanly to mobile `95vw` / `92dvh`,
 * and restores focus automatically on close.
 */
export function NativeDialog({
  open,
  onClose,
  title,
  subtitle,
  widthClass = "w-[540px]",
  bodyClassName = "p-3",
  children,
  footer,
  id,
  closeButtonId,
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
        if (e.target === ref.current) {
          onClose();
        }
      }}
    >
      <div className="notator-dialog-titlebar justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span
            id={id ? `${id}-title` : undefined}
            className="truncate font-bold uppercase tracking-wider"
          >
            {title}
          </span>
          {subtitle && (
            <span className="truncate text-[10px] text-white/75">
              {subtitle}
            </span>
          )}
        </div>
        <button
          type="button"
          id={closeButtonId}
          onClick={onClose}
          className="notator-dialog-close"
          aria-label={`Close ${title}`}
        >
          ✕
        </button>
      </div>

      <div className={`min-h-0 flex-1 overflow-y-auto text-[11px] ${bodyClassName}`}>
        {children}
      </div>

      {footer && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-notator-border bg-notator-surface px-3 py-2">
          {footer}
        </div>
      )}
    </dialog>
  );
}
