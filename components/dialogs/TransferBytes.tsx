import {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { transferCheck } from "@/lib/midi/transfer-check";
import {
  firstDifference,
  openTransferCapture,
  transferBytes,
} from "@/lib/midi/transfer-bytes";

type Args = Parameters<typeof transferBytes>;
type Source = {
  steps: Args[0];
  streams: Args[1];
  plan: Args[2];
  result?: Args[3];
};
const pageSize = 8;
const button = "notator-btn min-h-9 rounded px-2 py-1 text-[11px]";
const count = (n: number) => n.toLocaleString("en-US");

export function TransferBytes(props: Source) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="text-[11px] leading-relaxed text-notator-text-muted">
      <button
        type="button"
        aria-label="Compare transfer bytes"
        aria-controls={id}
        aria-expanded={open}
        className="min-h-9 cursor-pointer text-left font-semibold text-notator-accent"
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden="true">{open ? "▾ " : "▸ "}</span>Compare transfer
        bytes
      </button>
      <div id={id} hidden={!open}>
        {open && <Inspector {...props} />}
      </div>
    </div>
  );
}

function Inspector({ steps, streams, plan, result }: Source) {
  const picker = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const [capture, setCapture] = useState<Uint8Array>();
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [offset, seek] = useState<number>();
  const cancel = useCallback(() => {
    request.current++;
  }, []);
  useLayoutEffect(() => {
    setCapture(undefined);
    setError("");
    setReading(false);
    return cancel;
  }, [plan, cancel]);
  useLayoutEffect(() => {
    seek(undefined);
  }, [capture, plan, result]);
  const review = useMemo(() => {
    try {
      const report = result ?? transferCheck(steps, streams, plan, "all");
      const bytes = transferBytes(steps, streams, plan, report);
      const { original, browser } = bytes;
      return {
        ...bytes,
        mode: report.serial ? "Serial MIDI" : "Web MIDI",
        reason: report.error,
        webDiff: browser ? firstDifference(original, browser) : -1,
        captureDiff: capture ? firstDifference(original, capture) : -1,
        webCaptureDiff:
          browser && capture ? firstDifference(browser, capture) : -1,
      };
    } catch (e) {
      return {
        error:
          e instanceof Error ? e.message : "Unable to compare these bytes.",
      };
    }
  }, [steps, streams, plan, result, capture]);
  if ("error" in review) return <p role="alert">{review.error}</p>;
  const {
    original,
    browser,
    rows,
    mode,
    webDiff,
    captureDiff,
    webCaptureDiff,
  } = review;
  const n = Math.max(
    original.length,
    browser?.length ?? 0,
    capture?.length ?? 0,
  );
  const selected = Math.min(
    Math.max(0, n - 1),
    offset ?? Math.max(0, captureDiff >= 0 ? captureDiff : webDiff),
  );
  const page = Math.floor(selected / pageSize) * pageSize;
  const end = Math.min(page + pageSize, n);
  const event = rows.find((r) => selected >= r.start && selected < r.end);
  const load = async (file?: File) => {
    const id = ++request.current;
    setCapture(undefined);
    setError("");
    setReading(!!file);
    if (!file) return;
    try {
      const data = await openTransferCapture(file);
      if (id === request.current) setCapture(data);
    } catch (e) {
      if (id === request.current)
        setError(
          e instanceof Error ? e.message : "Could not read the capture.",
        );
    } finally {
      if (id === request.current) setReading(false);
    }
  };
  const diff = (label: string, at: number) =>
    at < 0 ? (
      <div className="py-1">{label} · All bytes match</div>
    ) : (
      <button
        type="button"
        className="flex min-h-9 w-full flex-wrap items-center justify-between gap-x-1 text-left"
        aria-label={label + " · First difference at byte " + count(at + 1)}
        onClick={() => seek(at)}
      >
        <span>{label}</span>
        <span className="text-notator-accent underline underline-offset-2">
          Byte {count(at + 1)}
        </span>
      </button>
    );
  const row = (label: string, data: Uint8Array) => (
    <div className="grid items-center gap-x-2 @min-[296px]:grid-cols-[1fr_auto]">
      <span>
        {label} · {count(data.length)}
      </span>
      <code className="grid w-fit grid-cols-8 gap-0.5 font-mono text-xs text-notator-text">
        {Array.from({ length: end - page }, (_, i) => {
          const k = page + i,
            byte = data[k];
          return (
            <span
              key={i}
              className={
                "w-[2.4ch] rounded-sm py-0.5 text-center " +
                (k === selected
                  ? "bg-notator-accent/20 underline underline-offset-2 "
                  : "") +
                (original[k] !== byte ? "text-notator-amber" : "")
              }
            >
              {byte === undefined
                ? "—"
                : byte.toString(16).padStart(2, "0").toUpperCase()}
            </span>
          );
        })}
      </code>
    </div>
  );
  return (
    <section
      aria-label="Transfer bytes"
      className="@container space-y-2 rounded border border-notator-border bg-notator-surface p-2"
    >
      <div role="status" className="divide-y divide-notator-border/60">
        {(webDiff >= 0 || captureDiff >= 0 || webCaptureDiff >= 0) && (
          <strong className="block pb-1 text-notator-text">
            First difference
          </strong>
        )}
        {browser ? diff("3.21 and " + mode, webDiff) : <p>{review.reason}</p>}
        {capture && diff("Capture and 3.21", captureDiff)}
        {capture && browser && diff("Capture and " + mode, webCaptureDiff)}
      </div>
      {n > 0 && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-1">
            <button
              type="button"
              className={button}
              disabled={!page}
              onClick={() => seek(page - pageSize)}
            >
              Previous
            </button>
            <strong className="tabular-nums text-notator-text">
              Bytes {count(page + 1)}–{count(end)}
            </strong>
            <button
              type="button"
              className={button}
              disabled={end === n}
              onClick={() => seek(end)}
            >
              Next
            </button>
          </div>
          {n > pageSize * 2 && (
            <input
              type="range"
              aria-label="Byte position"
              min={1}
              max={n}
              value={selected + 1}
              onChange={(e) => seek(e.target.valueAsNumber - 1)}
              className="block min-h-7 w-full accent-notator-cyan"
            />
          )}
          <div className="space-y-1 tabular-nums">
            {row("3.21", original)}
            {browser && row(mode, browser)}
            {capture && row("Capture", capture)}
          </div>
          <p aria-live="polite">
            Byte {count(selected + 1)} ·{" "}
            {event
              ? `3.21 event ${count(event.eventIndex + 1)} · tick ${count(event.tick)}`
              : "Past the end of the 3.21 transfer"}
          </p>
        </>
      )}
      <div className="flex flex-wrap gap-1">
        <input
          type="file"
          ref={picker}
          hidden
          accept=".syx,.bin,.txt"
          aria-label="SysEx capture"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void load(file);
          }}
        />
        <button
          type="button"
          className={button}
          disabled={reading}
          onClick={() => picker.current?.click()}
        >
          {reading ? "Reading…" : "Compare capture…"}
        </button>
        {(capture || reading || error) && (
          <button type="button" className={button} onClick={() => void load()}>
            Clear capture
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-notator-amber">
          {error}
        </p>
      )}
      <p>
        Choose raw SysEx (.syx or .bin) or a Hatari MIDI log (.txt) up to 4 MiB.
        Realtime bytes are ignored. Everything stays on this device. Nothing is
        sent.
      </p>
    </section>
  );
}
