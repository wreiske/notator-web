import { useLayoutEffect, useRef } from "react";
import {
  matrixFieldRepeat,
  type MatrixFieldName,
} from "@/lib/notator/matrix-mouse";

export function MatrixField({
  field,
  value,
  change,
  zoom,
  scale,
}: {
  field: MatrixFieldName;
  value: string;
  zoom?: number;
  scale: number;
  change: (increase: boolean) => void;
}) {
  const active = useRef<{
    pointer: number;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const latest = useRef({ change, zoom });
  useLayoutEffect(() => {
    latest.current = { change, zoom };
  }, [change, zoom]);
  function finish() {
    if (active.current) clearTimeout(active.current.timer);
    active.current = null;
  }
  useLayoutEffect(() => {
    window.addEventListener("blur", finish);
    document.addEventListener("visibilitychange", finish);
    return () => {
      finish();
      window.removeEventListener("blur", finish);
      document.removeEventListener("visibilitychange", finish);
    };
  }, []);
  const label = field === "lowest" ? "Lowest pitch" : "Zoom";
  return (
    <button
      type="button"
      className={
        "matrix-field min-h-7 touch-none rounded border border-notator-border bg-notator-bg text-center text-notator-cyan tabular-nums hover:border-notator-accent active:border-current " +
        (field === "lowest" ? "min-w-7" : "min-w-11")
      }
      aria-label={label + " " + value}
      title={
        label +
        ". Left-click to raise or right-click to lower. Hold to repeat, or use the arrow keys."
      }
      onPointerDown={(e) => {
        if (
          active.current ||
          !e.isPrimary ||
          (e.button !== 0 && e.button !== 2)
        )
          return;
        e.preventDefault();
        const pointer = e.pointerId,
          increase = e.button === 0;
        const { delay } = matrixFieldRepeat(field, increase, zoom, scale);
        e.currentTarget.focus({ preventScroll: true });
        e.currentTarget.setPointerCapture(pointer);
        function repeat() {
          const press = active.current;
          if (press?.pointer !== pointer) return;
          press.timer = setTimeout(
            repeat,
            matrixFieldRepeat(field, increase, latest.current.zoom, scale).interval,
          );
          latest.current.change(increase);
        }
        active.current = { pointer, timer: setTimeout(repeat, delay) };
        change(increase);
      }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerUp={(e) => {
        if (e.pointerId === active.current?.pointer) finish();
      }}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onBlur={finish}
      onClick={(e) => {
        if (!e.detail) change(true);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && active.current) finish();
        else if (e.key === "ArrowUp" || e.key === "ArrowRight") change(true);
        else if (e.key === "ArrowDown" || e.key === "ArrowLeft") change(false);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {value}
    </button>
  );
}
