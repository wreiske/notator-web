"use client";

import { useState, type FormEvent } from "react";
import { NativeDialog } from "@/components/ui/NativeDialog";

export interface PromptFieldSpec {
  key: string;
  label: string;
  type: "text" | "number";
  defaultValue: string;
  min?: number;
  max?: number;
  maxLength?: number;
  placeholder?: string;
}

export interface PromptRequest {
  title: string;
  message?: string;
  fields?: PromptFieldSpec[];
  confirmLabel?: string;
  cancelLabel?: string;
  secondaryLabel?: string;
  danger?: boolean;
  onConfirm: (values: Record<string, string>) => void;
  /** Optional alternate choice (e.g. "Skip" vs "Stop", "Keep" vs "Delete") */
  onSecondary?: () => void;
}

interface PromptConfirmDialogProps {
  request: PromptRequest | null;
  onClose: () => void;
}

function PromptDialogBody({
  request,
  onClose,
}: {
  request: PromptRequest;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const f of request.fields ?? []) {
      init[f.key] = f.defaultValue;
    }
    return init;
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    request.onConfirm(values);
    onClose();
  };

  return (
    <NativeDialog
      open
      onClose={onClose}
      title={request.title}
      widthClass="w-[420px]"
      id="notator-prompt-dialog"
      describedBy={request.message ? "notator-prompt-message" : undefined}
      bodyClassName="p-4"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            data-dialog-focus={
              request.danger && !request.fields?.length ? "" : undefined
            }
            className="min-h-9 rounded-md px-3 py-1.5 font-sans text-sm font-medium text-notator-text-muted hover:bg-notator-surface-hover hover:text-notator-text"
          >
            {request.cancelLabel ?? "Cancel"}
          </button>
          {request.secondaryLabel && request.onSecondary && (
            <button
              type="button"
              onClick={() => {
                request.onSecondary?.();
                onClose();
              }}
              className="min-h-9 rounded-md border border-notator-border-bright bg-notator-panel px-3 py-1.5 font-sans text-sm font-medium text-notator-text hover:border-notator-accent"
            >
              {request.secondaryLabel}
            </button>
          )}
          <button
            type="submit"
            form="notator-prompt-form"
            data-dialog-focus={
              !request.danger && !request.fields?.length ? "" : undefined
            }
            className={`min-h-9 rounded-md px-4 py-1.5 font-sans text-sm font-semibold ${
              request.danger
                ? "bg-notator-red text-notator-text-inverse hover:brightness-110"
                : "bg-notator-highlight text-white hover:brightness-110"
            }`}
            id="notator-prompt-confirm"
          >
            {request.confirmLabel ?? "OK"}
          </button>
        </>
      }
    >
      <form
        id="notator-prompt-form"
        onSubmit={handleSubmit}
        className="space-y-3 font-sans"
      >
        {request.message && (
          <p
            id="notator-prompt-message"
            className="whitespace-pre-line wrap-anywhere text-sm leading-relaxed text-notator-text-muted"
          >
            {request.message}
          </p>
        )}

        {(request.fields ?? []).map((field, idx) => (
          <label key={field.key} className="block space-y-1">
            <span className="block text-sm font-medium text-notator-text">
              {field.label}
            </span>
            <input
              type={field.type}
              data-dialog-focus={idx === 0 ? "" : undefined}
              min={field.min}
              max={field.max}
              maxLength={field.maxLength}
              placeholder={field.placeholder}
              value={values[field.key] ?? ""}
              onChange={(e) =>
                setValues((prev) => ({ ...prev, [field.key]: e.target.value }))
              }
              onKeyDown={(e) => e.stopPropagation()}
              className="min-h-10 w-full rounded-md border border-notator-border-bright bg-notator-bg px-3 py-2 text-base text-notator-text focus:border-notator-accent sm:text-sm"
              id={`prompt-field-${field.key}`}
            />
          </label>
        ))}
      </form>
    </NativeDialog>
  );
}

/**
 * Shared native `<dialog>` replacing `window.prompt` and `window.confirm`.
 * Mounts body keyed by request reference so state resets cleanly every time.
 */
export function PromptConfirmDialog({
  request,
  onClose,
}: PromptConfirmDialogProps) {
  if (!request) return null;
  return (
    <PromptDialogBody
      key={`${request.title}-${request.message ?? ""}`}
      request={request}
      onClose={onClose}
    />
  );
}
