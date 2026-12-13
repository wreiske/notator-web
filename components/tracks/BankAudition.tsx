"use client";

import { useMemo, useState } from "react";
import { hrSound } from "@/lib/midi/hr16";
import { songTriggers } from "@/lib/midi/auto-map";
import type { RoutedProfile } from "@/lib/midi/device-profile";
import type { SongData } from "@/lib/son-parser/types";

export type BankActions = {
  stage: (parts: RoutedProfile[]) => void;
  listen: (part: RoutedProfile, note?: number) => void;
};

const field =
  "rounded-md border border-notator-border bg-notator-bg px-2 py-1.5 text-notator-text";
const button =
  field + " font-semibold hover:border-notator-accent disabled:opacity-50";

function TriggerMatch({ song, part }: { song: SongData; part: RoutedProfile }) {
  const { port, channel } = part;
  const played = useMemo(
    () => songTriggers(song, port, channel),
    [song, port, channel],
  );
  const pads = new Map(part.triggers?.map((p) => [p.note, p]));
  const other = played.filter((p) => !pads.has(p.note)).map((p) => p.note);
  const muted = played
    .filter((p) => pads.get(p.note)?.level === 0)
    .map((p) => p.note);
  const votes = played.flatMap(({ note, name, family }) => {
    const gm = pads.get(note)?.gm;
    return name && family && gm !== undefined
      ? [{ note, name, gm, match: family.includes(gm) }]
      : [];
  });
  const matches = votes.filter((v) => v.match);
  if (!played.length)
    return (
      <p className="text-notator-text-muted">
        No active notes found on this port and channel.
      </p>
    );
  return (
    <div className="text-notator-text-muted tabular-nums">
      <strong className="text-notator-text">
        {played.length - other.length} of {played.length} song keys
      </strong>{" "}
      match a pad.
      {!!other.length && (
        <span className="text-notator-amber">
          {" "}
          Keeping drum keys {other.join(", ")} unchanged.
        </span>
      )}
      {!!muted.length && (
        <span className="text-notator-amber">
          {" "}
          Silent pads on {muted.join(", ")}.
        </span>
      )}
      {!!votes.length && (
        <details className="mt-1">
          <summary className="cursor-pointer text-notator-accent">
            {matches.length} of {votes.length} named keys agree with the
            suggested sounds
          </summary>
          <p>
            Track names are clues. Keys with conflicting or unclear names are
            omitted.
          </p>
          <ul className="mt-1 grid gap-x-3 sm:grid-cols-2">
            {votes.map((v) => (
              <li key={v.note} className={v.match ? "" : "text-notator-amber"}>
                {v.note} · {v.name} → {hrSound(v.gm)} {v.match ? "" : "· Check"}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** The parent resets these controls on patch change. A multichannel
 * combination always keeps its own channels and moves as one unit. */
export function BankAudition({
  parts,
  actions,
  source,
  beforePlay,
  multi = false,
}: {
  parts: RoutedProfile[];
  actions: BankActions;
  source?: SongData;
  beforePlay?: () => void;
  multi?: boolean;
}) {
  const first = parts[0];
  const [output, setOutput] = useState(first?.port ?? 0);
  const [target, setTarget] = useState(first?.channel ?? 0);
  const [feedback, setFeedback] = useState("");
  if (!first)
    return (
      <p className="text-notator-amber">
        No playable assignments in this selection.
      </p>
    );
  const name = first.device ?? "Bank";
  const fixed = multi || parts.length > 1;
  const routed = parts.map((p) => ({
    ...p,
    port: output,
    channel: fixed ? p.channel : target,
  }));
  const port = String.fromCharCode(65 + output);
  const channels = routed.map((p) => p.channel + 1).join(", ");
  return (
    <div className="space-y-2 rounded-lg border border-notator-border bg-notator-bg/60 p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5">
          Port
          <select
            aria-label={name + " output port"}
            className={field}
            value={output}
            onChange={(e) => {
              setOutput(Number(e.target.value));
              setFeedback("");
            }}
          >
            {Array.from("ABCDEF", (p, i) => (
              <option key={p} value={i}>
                {p}
              </option>
            ))}
          </select>
        </label>
        {!fixed ? (
          <label className="flex items-center gap-1.5">
            Channel
            <select
              aria-label={name + " preview channel"}
              className={field}
              value={target}
              onChange={(e) => {
                setTarget(Number(e.target.value));
                setFeedback("");
              }}
            >
              {Array.from({ length: 16 }, (_, i) => (
                <option key={i} value={i}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span>Ch {channels}</span>
        )}
        <button
          type="button"
          className={button + " ml-auto text-notator-accent"}
          onClick={() => {
            beforePlay?.();
            actions.stage(routed);
            setFeedback(
              "Staged on port " +
                port +
                " · Ch " +
                channels +
                ". Choose Apply to hear it in the song.",
            );
          }}
        >
          {routed.length === 1
            ? "Stage"
            : "Stage " + routed.length + " channels"}
        </button>
      </div>
      {routed.map((p) => (
        <div key={p.channel} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 break-words">
            {fixed && <b>Ch {p.channel + 1} · </b>}
            {p.name}
          </span>
          <button
            type="button"
            aria-label={"Preview " + p.name + " on channel " + (p.channel + 1)}
            className={button + " text-notator-cyan"}
            onClick={() => {
              beforePlay?.();
              actions.listen(p);
            }}
          >
            {p.hr16Kit === undefined ? "Preview" : "Hear pads"}
          </button>
        </div>
      ))}
      {source && first.hr16Kit !== undefined && (
        <TriggerMatch song={source} part={routed[0]} />
      )}
      <p
        role="status"
        className={feedback ? "text-notator-cyan" : "text-notator-text-muted"}
      >
        {feedback ||
          "Fixed sound for the built-in synth. MIDI output and song data stay unchanged."}
      </p>
    </div>
  );
}
