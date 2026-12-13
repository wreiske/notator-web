"use client";

import { lazy, Suspense, type ComponentType } from "react";
import { NativeDialog } from "./NativeDialog";

/**
 * Load an editor only when opened. Keep the transport, song document and
 * any parent editor mounted while the chunk arrives, even if it fails.
 */
export function deferDialog<P extends { onClose: () => void }>(
  load: () => Promise<ComponentType<P>>,
) {
  const Dialog = lazy(async () => {
    try {
      return { default: await load() };
    } catch {
      return {
        default: function Unavailable({ onClose }: P) {
          return (
            <NativeDialog open title="Couldn’t load this tool" onClose={onClose}>
              <p role="alert" className="font-sans text-sm">
                Your song is still open. Check your connection and save any changes before
                refreshing the player.
              </p>
            </NativeDialog>
          );
        },
      };
    }
  });
  return function DeferredDialog(props: P) {
    return (
      <Suspense
        fallback={
          <NativeDialog open title="Opening tool…" onClose={props.onClose} widthClass="w-80">
            <progress aria-label="Loading" className="block w-full" />
          </NativeDialog>
        }
      >
        <Dialog {...props} />
      </Suspense>
    );
  };
}
