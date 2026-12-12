"use client";

import type { EventInfo, FastAction, FastField } from "@/lib/son-parser/types";
import type { fastSummary } from "@/lib/notator/fast-events";
const button =
  "notator-btn whitespace-nowrap rounded px-2 py-1 text-[11px] disabled:opacity-40";
export function FastEventBar({
  source,
  summary,
  field,
  choose,
  run,
  review,
  cancel,
}: {
  source: EventInfo;
  summary: ReturnType<typeof fastSummary>;
  field: FastField;
  choose: (v: FastField) => void;
  run: (action: FastAction) => void;
  review: "delete" | "keep" | null;
  cancel: () => void;
}) {
  const { fields, following, matches, others, group, kind } = summary;
  const label = group ?? kind;
  const deleting = review === "delete";
  const count = deleting ? matches : others;
  return (
    <div className="flex w-max min-w-full items-center gap-1.5">
      {review ? (
        <>
          <span role="alert" className="mr-auto text-notator-amber">
            Remove {count} {kind} {count === 1 ? "event" : "events"}{" "}
            {deleting
              ? group
                ? "matching " + label
                : ""
              : "other than " + label}{" "}
            across this track?{" "}
            {source.status === 9 && "Paired releases follow."}
          </span>
          <button type="button" className={button} onClick={cancel}>
            Cancel
          </button>
          <button
            type="button"
            className={button + " border-notator-red text-notator-red"}
            onClick={() => run(review)}
          >
            Remove {count}
          </button>
        </>
      ) : (
        <>
          <span className="mr-0.5 font-medium text-notator-text">
            Whole track · Event {source.index}
          </span>
          {fields.channel && (
            <>
              <select
                aria-label="Value to copy"
                value={field}
                onChange={(e) => choose(e.target.value as FastField)}
                className="rounded border border-notator-border bg-notator-bg px-1.5 py-1 text-xs"
              >
                {Object.entries(fields).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={button}
                disabled={!following}
                title={"Copy to the next " + kind + " event (T)"}
                aria-keyshortcuts="T"
                onClick={() => run("next")}
              >
                To next
              </button>
              <button
                type="button"
                className={button}
                disabled={!following}
                title={
                  "Copy to all following " +
                  kind +
                  " events in the track (Shift+T)"
                }
                aria-keyshortcuts="Shift+T"
                onClick={() => run("all")}
              >
                To following ({following})
              </button>
            </>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            {group && (
              <button
                type="button"
                className={button}
                disabled={!others || summary.protectedCommands}
                title={
                  summary.protectedCommands
                    ? "This track includes protected setup or timing data."
                    : "Keep this value among " + kind + " events"
                }
                aria-keyshortcuts="Alt+Shift+Delete"
                onClick={() => run("keep")}
              >
                Keep {label}
              </button>
            )}
            <button
              type="button"
              className={button + " text-notator-red"}
              aria-keyshortcuts="Shift+Delete"
              onClick={() => run("delete")}
            >
              Remove {label} ({matches})
            </button>
          </div>
        </>
      )}
    </div>
  );
}
