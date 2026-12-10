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
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="notator-btn rounded border-notator-border bg-notator-bg px-3 py-1.5 text-[10px] text-notator-text-dim hover:text-notator-text"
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
              className="notator-btn rounded border-notator-border-bright bg-notator-surface px-3 py-1.5 text-[10px] text-notator-text hover:border-notator-accent"
            >
              {request.secondaryLabel}
            </button>
          )}
          <button
            type="submit"
            form="notator-prompt-form"
            className={`notator-btn rounded px-4 py-1.5 text-[10px] text-white ${
              request.danger
                ? "border-notator-red bg-notator-red hover:bg-notator-red/90"
                : "border-notator-accent bg-notator-accent hover:bg-notator-accent-hover"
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
        className="space-y-3"
      >
        {request.message && (
          <p className="whitespace-pre-line text-xs leading-relaxed text-notator-text-muted">
            {request.message}
          </p>
        )}

        {(request.fields ?? []).map((field, idx) => (
          <label key={field.key} className="block space-y-1">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-notator-text-dim">
              {field.label}
            </span>
            <input
              type={field.type}
              autoFocus={idx === 0}
              min={field.min}
              max={field.max}
              maxLength={field.maxLength}
              placeholder={field.placeholder}
              value={values[field.key] ?? ""}
              onChange={(e) =>
                setValues((prev) => ({ ...prev, [field.key]: e.target.value }))
              }
              onKeyDown={(e) => e.stopPropagation()}
              className="w-full rounded border border-notator-border-bright bg-notator-bg px-2.5 py-1.5 font-mono text-xs text-notator-text outline-none focus:border-notator-accent"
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
