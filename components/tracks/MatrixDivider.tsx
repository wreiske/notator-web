import { useLayoutEffect, useRef, useState } from "react";
import { matrixHeight, resizeMatrix } from "@/lib/notator/matrix-mouse";

interface SplitDrag {
  pointer: number;
  y: number;
  rows: number;
  scale: number;
}

export function MatrixDivider({
  rows,
  target,
  resize,
}: {
  rows: number;
  target: string;
  resize: (rows: number) => void;
}) {
  const drag = useRef<SplitDrag | null>(null);
  const [moving, setMoving] = useState(false);
  const { min, max, normal, step } = matrixHeight;
  const value = rows ? `${rows} rows` : "Keyboard only";
  function finish(cancel: boolean) {
    const start = drag.current;
    if (!start) return;
    drag.current = null;
    setMoving(false);
    if (cancel) resize(start.rows);
  }
  // In the single-pane mobile layout the table is hidden. A collapsed
  // desktop grid must not leave a phone with only the keyboard.
  useLayoutEffect(() => {
    const compact = window.matchMedia(
      "(max-width: 640px), (max-height: 520px)",
    );
    const reset = () => {
      if (!compact.matches) return;
      drag.current = null;
      setMoving(false);
      resize(normal);
    };
    compact.addEventListener("change", reset);
    return () => compact.removeEventListener("change", reset);
  }, [normal, resize]);
  return (
    <div
      role="separator"
      aria-label="Matrix height"
      aria-controls={target}
      aria-orientation="horizontal"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={rows}
      aria-valuetext={value}
      tabIndex={0}
      className="matrix-divider"
      data-moving={moving || undefined}
      title="Drag or use the up and down arrows. Double-click or press Enter to reset."
      onDoubleClick={() => resize(normal)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && drag.current) finish(true);
        else if (e.key === "ArrowUp") resize(resizeMatrix(rows, -step));
        else if (e.key === "ArrowDown") resize(resizeMatrix(rows, step));
        else if (e.key === "Home") resize(max);
        else if (e.key === "End") resize(min);
        else if (e.key === "Enter") resize(normal);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0 || drag.current) return;
        const sheet = document.getElementById(target);
        if (!sheet) return;
        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = {
          pointer: e.pointerId,
          y: e.clientY,
          rows,
          scale:
            (rows + 20) / Math.max(1, sheet.getBoundingClientRect().height),
        };
        setMoving(true);
      }}
      onPointerMove={(e) => {
        const start = drag.current;
        if (start?.pointer === e.pointerId)
          resize(resizeMatrix(start.rows, (e.clientY - start.y) * start.scale));
      }}
      onPointerUp={(e) => {
        if (drag.current?.pointer === e.pointerId) finish(false);
      }}
      onLostPointerCapture={(e) => {
        if (drag.current?.pointer === e.pointerId) finish(true);
      }}
      onPointerCancel={() => finish(true)}
      onBlur={() => finish(true)}
    >
      <span aria-hidden="true">{value}</span>
    </div>
  );
}
