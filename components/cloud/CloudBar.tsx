"use client";

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
  type Ref,
  type RefObject,
} from "react";
import Link from "next/link";
import { FolderOpen, History as HistoryIcon } from "lucide-react";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { communityDate } from "@/lib/auth/api";
import type { PlaybackEngine } from "@/lib/playback/engine";
import type { SongData } from "@/lib/son-parser/types";
import { type CloudSession, type History } from "@/lib/cloud/session";
import {
  followTransport,
  joinRoom,
  type Cursor,
  type Member,
} from "@/lib/cloud/live";

const button =
  "inline-flex shrink-0 items-center gap-1.5 rounded-md border border-notator-border bg-notator-surface px-2 py-1 font-semibold hover:border-notator-accent hover:bg-notator-surface-hover disabled:opacity-50";
const colors = [
  "var(--color-notator-accent)",
  "var(--color-notator-green)",
  "var(--color-notator-amber)",
  "var(--color-notator-red)",
  "var(--color-notator-cyan)",
];
const color = (id: string) =>
  colors[(id.charCodeAt(0) + id.charCodeAt(id.length - 1)) % colors.length];

export function SaveCopy({
  name,
  onCopy,
  copy = false,
  ref,
  disabled = false,
}: {
  name: string;
  onCopy: (name: string) => Promise<void>;
  copy?: boolean;
  ref?: Ref<{ open: () => void }>;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const label = copy ? "Save a copy" : "Save to My Files";
  // The File menu and the landscape header open the very same dialog.
  // Keep its filename and submission state mounted across rotation.
  const show = useCallback(() => {
    if (disabled) return;
    setError("");
    setOpen(true);
  }, [disabled]);
  useImperativeHandle(ref, () => ({ open: show }), [show]);
  return (
    <>
      <button
        type="button"
        className={button + " text-notator-green"}
        disabled={disabled}
        onClick={show}
      >
        {label}
      </button>
      {open && (
        <NativeDialog
          open
          title={label}
          onClose={() => {
            if (!busy) setOpen(false);
          }}
          id="save-private-song"
          widthClass="w-[410px]"
          bodyClassName="p-4"
        >
          <form
            className="space-y-3 font-sans text-sm"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              const stem = String(
                new FormData(e.currentTarget).get("name") || "",
              )
                .trim()
                .replace(/\.son$/i, "");
              if (!stem || /[\\/]/.test(stem))
                return setError("Enter a file name without slashes.");
              setBusy(true);
              setError("");
              try {
                await onCopy(stem + ".SON");
                setOpen(false);
              } catch (err) {
                setError(
                  err instanceof Error ? err.message : "The upload failed.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            <label className="block">
              File name
              <input
                name="name"
                required
                autoFocus
                maxLength={245}
                defaultValue={
                  name.replace(/\.son$/i, "") + (copy ? " copy" : "")
                }
                className="mt-1 block w-full rounded border border-notator-border-bright bg-notator-bg p-2 text-base sm:text-sm"
              />
            </label>
            <p className="text-notator-text-muted">
              This saves a new song in your drive. People with access to your
              drive can open it. Future edits here will save to that file
              automatically.
            </p>
            {error && (
              <p role="alert" className="text-notator-red">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => setOpen(false)}
              >
                Cancel
              </button>
              <button
                className={button + " text-notator-green"}
                disabled={busy}
              >
                {busy ? "Saving…" : "Save to My Files"}
              </button>
            </div>
          </form>
        </NativeDialog>
      )}
    </>
  );
}

function RevisionHistory({
  file,
  close,
}: {
  file: CloudSession;
  close: () => void;
}) {
  const state = useSyncExternalStore(
    file.subscribe,
    file.snapshot,
    file.snapshot,
  );
  const [data, setData] = useState<History | null>(null);
  const [error, setError] = useState("");
  const [target, setTarget] = useState<number | null>(null);
  useEffect(() => {
    let current = true;
    file
      .history()
      .then((result) => {
        if (current) setData(result);
      })
      .catch((err) => {
        if (current)
          setError(
            err instanceof Error ? err.message : "History is unavailable.",
          );
      });
    return () => {
      current = false;
    };
  }, [file, state.revision]);
  const canRestore =
    state.role !== "viewer" &&
    !state.pending &&
    state.phase === "ready" &&
    state.revision === data?.revision;
  return (
    <NativeDialog
      open
      title="Revision history"
      subtitle={file.filename}
      onClose={close}
      id="revision-history"
      bodyClassName="p-4 font-sans"
    >
      <p className="mb-3 text-sm text-notator-text-muted">
        Restore a saved version as a new revision. This updates the file for
        everyone on the drive.
      </p>
      {error && (
        <p role="alert" className="text-notator-red">
          {error}
        </p>
      )}
      {!error && !data && <p role="status">Loading revisions…</p>}
      {data?.revisions.map((item) => (
        <div
          key={item.revision}
          className="flex flex-wrap items-center gap-2 border-t border-notator-border py-3 text-xs"
        >
          <div className="min-w-0 flex-1">
            <div className="font-semibold">
              Revision {item.revision}
              {item.revision === data.revision && (
                <span className="ml-2 text-notator-green">Latest</span>
              )}
              {item.restored_from && (
                <span> · From revision {item.restored_from}</span>
              )}
            </div>
            <div className="mt-1 break-words text-notator-text-muted">
              {item.author_name} · {communityDate(item.created_at)} ·{" "}
              {Math.ceil(item.file_size / 1024)} KB
            </div>
          </div>
          {canRestore &&
            item.revision !== data.revision &&
            (target === item.revision ? (
              <>
                <button className={button} onClick={() => setTarget(null)}>
                  Cancel
                </button>
                <button
                  className={button + " text-notator-amber"}
                  onClick={() => {
                    void file.save(item.revision);
                    close();
                  }}
                >
                  Confirm restore
                </button>
              </>
            ) : (
              <button
                className={button}
                onClick={() => setTarget(item.revision)}
              >
                Restore
              </button>
            ))}
        </div>
      ))}
    </NativeDialog>
  );
}

interface Props {
  file: CloudSession;
  drive: string | null;
  engine: RefObject<PlaybackEngine | null>;
  song: SongData;
  onCopy: (name: string) => Promise<void>;
  download: () => void;
  busy: boolean;
}

export function CloudBar({
  file,
  drive,
  engine,
  song,
  onCopy,
  download,
  busy,
}: Props) {
  const status = useSyncExternalStore(
    file.subscribe,
    file.snapshot,
    file.snapshot,
  );
  const [history, setHistory] = useState(false);
  const [people, setPeople] = useState<Member[] | null>(null);
  const [cursors, setCursors] = useState(false);
  const [sync, setSync] = useState(false);
  const [pointers, setPointers] = useState<Map<string, Cursor>>(
    () => new Map(),
  );
  const live = useRef({ song, busy, sync, cursors });
  useEffect(() => {
    live.current = { song, busy, sync, cursors };
  }, [song, busy, sync, cursors]);
  const revoked = status.phase === "revoked";
  useEffect(() => {
    if (revoked) return;
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const room = joinRoom(file, {
      roster(members) {
        setPeople(members);
        setPointers(
          (prev) =>
            new Map(
              [...prev].filter(([id]) => members?.some((m) => m.id === id)),
            ),
        );
      },
      cursor(point) {
        if (!live.current.cursors) return;
        setPointers((prev) => new Map(prev).set(point.id, point));
        clearTimeout(timers.get(point.id));
        timers.set(
          point.id,
          setTimeout(() => {
            timers.delete(point.id);
            setPointers((prev) => {
              const next = new Map(prev);
              next.delete(point.id);
              return next;
            });
          }, 3500),
        );
      },
      transport(message) {
        if (live.current.sync && !live.current.busy && engine.current)
          followTransport(engine.current, live.current.song, message);
      },
    });
    file.setTransportSender((action) => {
      const player = engine.current;
      if (
        !player ||
        !live.current.sync ||
        live.current.busy ||
        file.snapshot().role === "viewer"
      )
        return;
      room.send({
        type: "transport",
        action,
        tick: Math.max(0, Math.round(player.getSongTick())),
        tempo: player.getTempo(),
        sentAt: Date.now(),
      });
    });
    let last = -Infinity;
    const move = (event: PointerEvent) => {
      if (
        !live.current.cursors ||
        performance.now() - last < 90 ||
        (event.target instanceof Element &&
          event.target.closest('input,textarea,dialog,[role="dialog"]'))
      )
        return;
      last = performance.now();
      room.send({
        type: "cursor",
        x: event.clientX / window.innerWidth,
        y: event.clientY / window.innerHeight,
      });
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => {
      file.setTransportSender();
      room.close();
      window.removeEventListener("pointermove", move);
      for (const timer of timers.values()) clearTimeout(timer);
    };
  }, [file, engine, revoked]);

  const role = status.role;
  const sharedDrive = role === "owner" ? null : drive;
  const uploading =
    status.phase === "saving" ||
    status.phase === "restoring" ||
    status.phase === "loading";
  const label =
    status.phase === "saving"
      ? "Saving…"
      : status.phase === "loading"
        ? "Updating…"
        : status.phase === "restoring"
          ? "Restoring…"
          : status.phase === "conflict"
            ? "Conflicting edits"
            : revoked
              ? "Access ended"
              : status.phase === "error"
                ? "Sync error"
                : status.pending
                  ? role === "viewer"
                    ? "Local edits"
                    : "Unsaved edits"
                  : status.incoming > status.revision
                    ? "Update pending"
                    : role === "viewer"
                      ? "View only"
                      : "Saved";
  return (
    <>
      <section
        className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-notator-border bg-notator-panel px-2.5 py-1 font-sans text-xs sm:gap-x-3"
        aria-label="Cloud collaboration"
      >
        <Link prefetch={false}
          href={sharedDrive ? "/files?drive=" + encodeURIComponent(sharedDrive) : "/files"}
          className={button + " text-notator-accent"}
          title={sharedDrive ? "Return to shared drive" : "Go to My files"}
        >
          <FolderOpen size={14} aria-hidden />
          {sharedDrive ? "Shared drive" : "My files"}
        </Link>
        <span
          role="status"
          className={
            status.message || status.pending
              ? "text-notator-amber"
              : "text-notator-green"
          }
        >
          {label} · <span className="tabular-nums">r{status.revision}</span>
        </span>
        {!revoked && (
          <>
            <button className={button} onClick={() => setHistory(true)}>
              <HistoryIcon size={14} aria-hidden />
              History
            </button>
            <span
              className="flex min-w-0 items-center gap-1 text-notator-text-muted"
              title={people?.map((p) => p.name).join(", ")}
            >
              <span
                className={
                  "size-1.5 rounded-full " +
                  (people ? "bg-notator-green" : "bg-notator-amber")
                }
              />
              {people
                ? people.length === 0
                  ? "Only you"
                  : people.map((member) => (
                      <span
                        className="max-w-36 truncate"
                        key={member.id}
                        style={{ color: color(member.id) }}
                      >
                        {member.name}
                      </span>
                    ))
                : "Connecting…"}
            </span>
            <label className="ml-auto inline-flex cursor-pointer items-center gap-1.5 py-1">
              <input
                type="checkbox"
                checked={cursors}
                onChange={(e) => {
                  setCursors(e.target.checked);
                  setPointers(new Map());
                }}
              />
              Share cursors
            </label>
            <label
              className="inline-flex cursor-pointer items-center gap-1.5 py-1"
              title="Follow start, pause, stop and locate actions. Recording stays local."
            >
              <input
                type="checkbox"
                checked={sync}
                onChange={(e) => {
                  setSync(e.target.checked);
                  if (e.target.checked) void engine.current?.initSynth();
                }}
              />
              {role === "viewer" ? "Follow playback" : "Sync playback"}
            </label>
          </>
        )}
        {(role === "viewer" || status.message) && (
          <SaveCopy name={file.filename} onCopy={onCopy} copy />
        )}
        {status.message && (
          <div
            role="alert"
            className="flex w-full flex-wrap items-center gap-2 text-xs"
          >
            <span className="text-notator-amber">{status.message}</span>
            <button className={button} onClick={download}>
              Download .SON
            </button>
            {status.phase === "error" && (
              <button
                className={button}
                disabled={busy}
                onClick={() =>
                  void (status.pending ? file.save() : file.reload())
                }
              >
                Retry
              </button>
            )}
            {status.phase === "conflict" && (
              <button
                disabled={busy || uploading}
                className={button}
                onClick={() => {
                  if (
                    window.confirm(
                      "Discard your local edits and load the latest saved revision?",
                    )
                  )
                    void file.reload(true);
                }}
              >
                Reload latest
              </button>
            )}
          </div>
        )}
      </section>
      {history && !revoked && (
        <RevisionHistory file={file} close={() => setHistory(false)} />
      )}
      {cursors &&
        !revoked &&
        [...pointers.values()].map((point) => (
          <div
            key={point.id}
            aria-hidden="true"
            className="pointer-events-none fixed z-[130] text-xs"
            style={{
              left: point.x * 100 + "vw",
              top: point.y * 100 + "vh",
              color: color(point.id),
            }}
          >
            <svg width="14" height="19" viewBox="0 0 14 19" fill="currentColor">
              <path d="M1 1L13 12H8L10 17L7 18L5 13L1 17Z" />
            </svg>
            <span
              className="absolute -top-1 max-w-40 truncate rounded px-1.5 py-0.5 font-semibold text-notator-bg-deep"
              style={{
                background: color(point.id),
                ...(point.x > 0.7 ? { right: 16 } : { left: 16 }),
              }}
            >
              {point.name}
            </span>
          </div>
        ))}
    </>
  );
}
