"use client";

import { X } from "lucide-react";
import {
  useId,
  useLayoutEffect,
  useRef,
  type KeyboardEventHandler,
  type ReactNode,
  type SyntheticEvent,
} from "react";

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
  describedBy?: string;
  onKeyDown?: KeyboardEventHandler<HTMLDialogElement>;
}

/** Shared focus lifecycle for standard dialogs and full-screen editors. */
function useModalDialog(open: boolean, preventScroll = false) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    const opener = document.activeElement;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-dialog-focus]")?.focus({ preventScroll });
    return () => {
      dialog.close();
      // Focus can still be inside a closing dialog, or lost during unmount.
      if (
        (document.activeElement === document.body || dialog.contains(document.activeElement)) &&
        opener instanceof HTMLElement &&
        opener.isConnected
      ) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [open, preventScroll]);
  return ref;
}

/**
 * Editors can dismiss a drawer or a selection while remaining modal.
 * Repeated close requests can produce a non-cancelable native cancel event.
 * Handle Escape before the browser closes the dialog, and keep native cancel
 * for platform actions such as Back.
 */
export function useEditorDialog(
  dismiss: () => void,
  shortcut?: KeyboardEventHandler<HTMLDialogElement>,
) {
  const ref = useModalDialog(true, true);
  const onKeyDown: KeyboardEventHandler<HTMLDialogElement> = (e) => {
    if (
      e.defaultPrevented ||
      e.nativeEvent.isComposing ||
      !(e.target instanceof Element) ||
      e.target.closest("dialog") !== e.currentTarget
    ) return;
    if (e.key !== "Escape") return shortcut?.(e);
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) dismiss();
  };
  function onCancel(e: SyntheticEvent<HTMLDialogElement>) {
    if (e.target !== e.currentTarget) return;
    e.preventDefault();
    e.stopPropagation();
    dismiss();
  }
  function onClose(e: SyntheticEvent<HTMLDialogElement>) {
    // A non-cancelable Back can close the native dialog after dismissing
    // a panel. Only a still-mounted editor should reclaim the top layer.
    const dialog = e.currentTarget;
    if (e.target === dialog && dialog.isConnected && !dialog.open) dialog.showModal();
  }
  return { ref, onKeyDown, onCancel, onClose };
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
  describedBy,
  onKeyDown,
}: NativeDialogProps) {
  const ref = useModalDialog(open);
  const pressedBackdrop = useRef(false);
  const generatedId = useId();
  const titleId = `${id ?? generatedId}-title`;

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      id={id}
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      aria-describedby={describedBy}
      className={`notator-native-dialog ${widthClass} flex flex-col`}
      onCancel={(e) => {
        // A nested confirmation owns its Escape, including React synthetic events.
        e.stopPropagation();
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (!pressedBackdrop.current || e.target !== e.currentTarget) return;
        const rect = e.currentTarget.getBoundingClientRect();
        if (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        )
          onClose();
      }}
    >
      <div className="notator-dialog-titlebar justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <h2 id={titleId} className="wrap-anywhere font-semibold">
            {title}
          </h2>
          {subtitle && (
            <span className="truncate text-xs text-notator-text-muted">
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
          <X aria-hidden="true" size={17} />
        </button>
      </div>

      <div
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain text-[11px] ${bodyClassName}`}
      >
        {children}
      </div>

      {footer && (
        <div className="notator-dialog-footer flex max-h-[35dvh] shrink-0 flex-wrap items-center justify-end gap-2 overflow-y-auto border-t border-notator-border bg-notator-surface px-3 py-2">
          {footer}
        </div>
      )}
    </dialog>
  );
}
