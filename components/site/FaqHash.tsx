"use client";
import { useEffect } from "react";

// Keep the answers in the static HTML and ordinary disclosure controls.
// A result from site search can link directly to a closed question.
export function FaqHash() {
  useEffect(() => {
    const open = (event?: Event) => {
      const target = document.getElementById(
        event instanceof CustomEvent ? event.detail : window.location.hash.slice(1),
      );
      if (target instanceof HTMLDetailsElement) target.open = true;
    };
    open();
    window.addEventListener("hashchange", open);
    window.addEventListener("notator:find", open);
    return () => {
      window.removeEventListener("hashchange", open);
      window.removeEventListener("notator:find", open);
    };
  }, []);
  return null;
}
