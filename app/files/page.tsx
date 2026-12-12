"use client";

import Link from "next/link";
import { DriveSwitcher } from "@/components/files/DriveSwitcher";
import {
  CatalogDetail,
  formatSize,
  playerLink,
} from "@/components/files/Catalog";
import {
  DriveBrowser,
  clearDriveSearch,
  readDriveSearch,
} from "@/components/files/DriveBrowser";
import {
  FolderClosed,
  FolderOpen,
  FolderInput,
  Upload,
  Users,
} from "lucide-react";
import "./drive.css";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth/AuthContext";
import {
  deleteFile,
  deleteSong,
  downloadUserFile,
  getBilling,
  listFiles,
  listSongs,
  openBilling,
  refreshBilling,
  siteLink,
  setFileSharing,
  uploadFileWithProgress,
  type FileRecord,
  type SongPublic,
} from "@/lib/auth/api";
import { MobileNav } from "@/components/ui/MobileNav";
import { NativeDialog } from "@/components/ui/NativeDialog";
import { LoginModal } from "@/components/auth/LoginModal";
import { PublishModal } from "@/components/songs/PublishModal";
import {
  UploadProgressOverlay,
  type UploadItem,
} from "@/components/ui/UploadProgressOverlay";

const button =
  "inline-flex items-center justify-center rounded-md border border-notator-border-bright bg-notator-surface px-3 py-2 text-sm font-medium hover:border-notator-accent disabled:opacity-50";
const primary =
  "inline-flex items-center justify-center rounded-md bg-notator-green px-4 py-2.5 text-sm font-semibold text-notator-bg-deep hover:brightness-110 disabled:opacity-50";
const small =
  "rounded px-2 py-1.5 text-sm text-notator-accent hover:bg-notator-surface-hover hover:text-notator-text disabled:opacity-50";
const input =
  "w-full rounded border border-notator-border-bright bg-notator-bg px-3 py-2 text-sm";
const MB = 1024 * 1024;
const message = (err: unknown) =>
  err instanceof Error ? err.message : "Please try again.";
type Library = Awaited<ReturnType<typeof listFiles>>;
type Plan = Awaited<ReturnType<typeof getBilling>>;
type Songs = Awaited<ReturnType<typeof listSongs>>;

function LibraryView() {
  const { user } = useAuth();
  const query = useSearchParams();
  const drive = query.get("drive") || user!.id;
  return <DriveLibrary key={drive} drive={drive} />;
}

function DriveLibrary({ drive }: { drive: string }) {
  const { user } = useAuth();
  const own = drive === user?.id;
  const [folder, setFolder] = useState(
    () => readDriveSearch(user!, drive)?.folder ?? "",
  );
  const [detailsId, setDetailsId] = useState("");
  const [uploadBatch, setUploadBatch] = useState(0);
  const [page, setPage] = useState(1);
  // Publish confirmation links and back/forward navigation also change tabs.
  const tab =
    useSearchParams().get("tab") === "songs" && own ? "songs" : "files";
  const setTab = (value: "files" | "songs") =>
    window.history.replaceState(
      null,
      "",
      value === "songs" ? "/files?tab=songs" : "/files",
    );
  const [library, setLibrary] = useState<Library | null>(null);
  const [songs, setSongs] = useState<Songs | null>(null);
  const [billing, setBilling] = useState<Plan | null>(null);

  const [publish, setPublish] = useState<FileRecord | SongPublic | null>(null);
  const [share, setShare] = useState<{ url: string; name: string } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [working, setWorking] = useState(false);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState("");
  const chooser = useRef<HTMLInputElement>(null);
  const reload = () => setRefresh((v) => v + 1);
  const uploading = uploads.some(
    (u) => u.status === "pending" || u.status === "uploading",
  );

  useEffect(() => {
    if (!uploads.length || uploads.some((u) => u.status !== "done")) return;
    const timer = window.setTimeout(() => setUploads([]), 5000);
    return () => window.clearTimeout(timer);
  }, [uploads]);

  useEffect(() => {
    let active = true;
    async function load() {
      const query = new URLSearchParams(window.location.search);
      const returning = query.get("billing");
      if (returning === "success" || returning === "return") {
        await refreshBilling().catch(() => {});
        if (!active) return;
        window.history.replaceState(null, "", "/files");
      }
      const [files, posts, plan] = await Promise.all([
        listFiles(null, own ? undefined : drive),
        own ? listSongs({ mine: true, page, limit: 12 }) : null,
        own ? getBilling().catch(() => null) : null,
      ]);
      if (!active) return;
      setLibrary(files);
      setSongs(posts);
      setBilling(plan);
      if (posts && page > Math.max(1, posts.pagination.totalPages))
        setPage(Math.max(1, posts.pagination.totalPages));
      if (returning === "success")
        setNotice(
          plan?.upgraded
            ? "Your new storage is ready."
            : "Waiting for Stripe confirmation. Refresh to check your storage.",
        );
    }
    load().catch((err) => {
      if (active) setError(message(err));
    });
    return () => {
      active = false;
    };
  }, [page, refresh, drive, own]);

  async function act(fn: () => Promise<void>) {
    if (working) return;
    setWorking(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (err) {
      setError(message(err));
    } finally {
      setWorking(false);
    }
  }
  const storage = library?.storage;
  async function upload(list: FileList) {
    if (!own || uploading || !list.length) return;
    const batch = Array.from(list);
    setTab("files");
    clearDriveSearch(user!);
    setUploadBatch((n) => n + 1);
    setError("");
    setNotice("");
    setUploads(
      batch.map((file) => ({
        name: file.name,
        progress: 0,
        status: "pending",
      })),
    );
    let remaining = storage
      ? Math.max(0, storage.limitBytes - storage.usedBytes)
      : Infinity;
    for (const [i, file] of batch.entries()) {
      const change = (patch: Partial<UploadItem>) =>
        setUploads((prev) =>
          prev.map((item, n) => (i === n ? { ...item, ...patch } : item)),
        );
      try {
        if (!/\.son$/i.test(file.name) || !file.size)
          throw Error("Select a nonempty .SON file.");
        if (file.size > 20 * MB)
          throw Error("A single file must fit within 20 MB.");
        if (file.size > remaining)
          throw Error("Not enough storage. Free space or upgrade your plan.");
        change({ status: "uploading" });
        await uploadFileWithProgress(file, folder || "/", (loaded, total) =>
          change({ progress: Math.round((loaded * 100) / total) }),
        );
        remaining -= file.size;
        change({ status: "done", progress: 100 });
      } catch (err) {
        change({ status: "error", error: message(err) });
      }
    }
    reload();
  }
  const upgrade = () =>
    act(async () => {
      const { url } = await openBilling();
      const target = new URL(url);
      if (
        target.protocol !== "https:" ||
        !["checkout.stripe.com", "billing.stripe.com"].includes(target.hostname)
      )
        throw Error("Invalid billing link.");
      window.location.assign(url);
    });
  const details = library?.files.find((file) => file.id === detailsId);
  const folders = [
    ...new Set(["/", folder, ...(library?.folders ?? [])].filter(Boolean)),
  ];
  const files = folder
    ? library?.files.filter((f) => f.folder === folder)
    : library?.files;
  const ready = library && (!own || !!songs);
  const bar = storage
    ? Math.min(100, (storage.usedBytes / storage.limitBytes) * 100)
    : 0;
  const showLink = (name: string, url: string) => {
    setDetailsId("");
    setCopied(false);
    setShare({ name, url });
  };
  const download = (file: FileRecord) =>
    act(async () => {
      const { buffer, filename } = await downloadUserFile(file.id);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([buffer]));
      a.download = filename;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });
  const options = (file: FileRecord) => (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1 font-sans max-sm:[&>button]:min-h-10">
      {own && !file.catalog?.issue && (
        <>
          <button
            className={small}
            onClick={() => {
              setDetailsId("");
              setPublish(file);
            }}
          >
            Publish
          </button>
          {file.is_shared && file.share_token ? (
            <>
              <button
                className={small}
                onClick={() =>
                  showLink(
                    file.filename,
                    siteLink(
                      "/shared?token=" + encodeURIComponent(file.share_token!),
                    ),
                  )
                }
              >
                View link
              </button>
              <button
                disabled={working}
                className={small}
                onClick={() =>
                  act(async () => {
                    if (
                      !confirm(
                        "Revoke this file link? Anyone using it will lose access.",
                      )
                    )
                      return;
                    await setFileSharing(file.id, false);
                    setDetailsId("");
                    setNotice("Link revoked.");
                    reload();
                  })
                }
              >
                Revoke
              </button>
            </>
          ) : (
            <button
              disabled={working}
              className={small}
              title="Anyone with the link can download this file"
              onClick={() =>
                act(async () => {
                  const res = await setFileSharing(file.id, true);
                  if (res.token)
                    showLink(
                      file.filename,
                      siteLink(
                        "/shared?token=" + encodeURIComponent(res.token),
                      ),
                    );
                  reload();
                })
              }
            >
              Create link
            </button>
          )}
        </>
      )}
      <button
        className={small}
        disabled={working}
        onClick={() => download(file)}
      >
        Download
      </button>
      {own && (
        <button
          disabled={working}
          className={small + " text-notator-red"}
          onClick={() =>
            act(async () => {
              if (
                !confirm(
                  "Delete " +
                    file.filename +
                    " and revoke its file link? Any published songs stay available until removed separately.",
                )
              )
                return;
              await deleteFile(file.id);
              setDetailsId("");
              reload();
            })
          }
        >
          Delete
        </button>
      )}
    </div>
  );
  return (
    <main
      className="mx-auto w-full max-w-6xl px-3 py-6 font-sans sm:px-6 sm:py-9"
      onDragOver={(e) => {
        e.preventDefault();
        if (own && e.dataTransfer.types.includes("Files")) setDrag(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setDrag(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        void upload(e.dataTransfer.files);
      }}
    >
      <header className="mb-6 flex flex-wrap items-center gap-x-2 gap-y-4">
        <div className="mr-auto flex min-w-0 flex-wrap items-center gap-3">
          <div className="flex size-12 items-center justify-center rounded-xl bg-notator-accent/10 text-notator-accent">
            {own ? <FolderClosed size={25} /> : <Users size={25} />}
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-[1.7rem]">
              {own ? "My Files" : "Shared drive"}
            </h1>
            {own ? (
              <Link
                href={"/profile?id=" + user?.id}
                className="mt-0.5 block text-xs text-notator-text-dim hover:text-notator-accent hover:underline"
              >
                Public profile ↗
              </Link>
            ) : (
              library && (
                <p className="mt-0.5 flex items-center gap-2 text-xs text-notator-text-dim">
                  <span className="font-semibold text-notator-green">
                    {library.role === "editor" ? "Editor" : "Viewer"}
                  </span>
                  {library.role === "editor"
                    ? "Edits save to this drive"
                    : "Read only"}
                </p>
              )
            )}
          </div>
        </div>
        <div className="max-sm:order-2 min-w-0 max-w-full max-sm:w-full">
          <DriveSwitcher
            ownerId={drive}
            onChange={(id) =>
              window.history.pushState(
                null,
                "",
                id === user?.id
                  ? "/files"
                  : "/files?drive=" + encodeURIComponent(id),
              )
            }
          />
        </div>
        {own && (
          <>
            <input
              hidden
              type="file"
              multiple
              ref={chooser}
              id="file-upload-input"
              accept=".son,.SON"
              onChange={(e) => {
                if (e.target.files) void upload(e.target.files);
                e.currentTarget.value = "";
              }}
            />
            <button
              disabled={uploading || !library}
              className={primary + " gap-2 max-sm:px-3"}
              onClick={() => chooser.current?.click()}
            >
              <Upload size={16} />
              {uploading ? (
                "Uploading…"
              ) : (
                <span>
                  Upload<span className="max-[365px]:hidden"> songs</span>
                </span>
              )}
            </button>
          </>
        )}
      </header>
      {own && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-notator-border pb-3">
          <div className="flex gap-1">
            {(["files", "songs"] as const).map((value) => (
              <button
                key={value}
                className="rounded-md px-3 py-2 text-sm font-medium text-notator-text-muted hover:bg-notator-surface aria-pressed:bg-notator-surface-active aria-pressed:text-notator-accent"
                aria-pressed={tab === value}
                onClick={() => setTab(value)}
              >
                {value === "files" ? "Library" : "My songs"}{" "}
                <span className="ml-1 text-xs tabular-nums">
                  {value === "files"
                    ? library?.files.length
                    : songs?.pagination.total}
                </span>
              </button>
            ))}
          </div>
          {storage && (
            <section
              aria-label="Storage"
              className="flex min-w-0 flex-wrap items-center gap-3"
            >
              <div>
                <div className="mb-1.5 flex flex-wrap items-baseline gap-2 text-xs">
                  <b>
                    {billing?.upgraded ? "Upgraded storage" : "Free storage"}
                  </b>
                  <span className="tabular-nums text-notator-text-muted">
                    {formatSize(storage.usedBytes)} of{" "}
                    {formatSize(storage.limitBytes)}
                  </span>
                </div>
                <div
                  role="meter"
                  aria-label="Storage used"
                  aria-valuenow={bar}
                  aria-valuetext={formatSize(storage.usedBytes) + " used"}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-1.5 overflow-hidden rounded bg-notator-border"
                >
                  <div
                    className={
                      "h-full rounded " +
                      (bar >= 90 ? "bg-notator-amber" : "bg-notator-green")
                    }
                    style={{ width: bar + "%" }}
                  />
                </div>
                {bar >= 100 && (
                  <p className="mt-2 text-xs text-notator-amber">
                    Storage full. Free up space or upgrade to upload more.
                  </p>
                )}
              </div>
              {billing?.available && (
                <button
                  className={button}
                  disabled={working}
                  onClick={upgrade}
                  title="Review subscription and pricing on Stripe"
                >
                  {billing.manage
                    ? "Manage subscription ↗"
                    : "Upgrade to " + formatSize(billing.upgradedBytes) + " ↗"}
                </button>
              )}
            </section>
          )}
        </div>
      )}
      {error && (
        <div role="alert" className="my-4 text-sm text-notator-red">
          {error}{" "}
          <button
            className={small}
            onClick={() => {
              setError("");
              reload();
            }}
          >
            Retry
          </button>
        </div>
      )}
      {notice && (
        <p role="status" className="mb-3 text-sm text-notator-green">
          {notice}
        </p>
      )}
      {!ready ? (
        !error && (
          <p
            role="status"
            className="py-8 text-center text-sm text-notator-text-dim"
          >
            Loading your music…
          </p>
        )
      ) : tab === "files" ? (
        <>
          {folders.length > 1 && (
            <label className="mb-4 flex items-center gap-2 text-sm text-notator-text-muted">
              <FolderOpen size={17} />
              Folder
              <select
                className={button + " max-w-[65vw]"}
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
              >
                <option value="">All folders</option>
                {folders.map((f) => (
                  <option key={f} value={f}>
                    {f === "/" ? "Root folder" : f}
                  </option>
                ))}
              </select>
            </label>
          )}
          {own && (drag || !files?.length) && (
            <button
              disabled={uploading}
              onClick={() => chooser.current?.click()}
              className={
                "mb-4 flex w-full flex-col items-center gap-2 rounded-xl border border-dashed px-5 py-16 text-sm text-notator-text-muted hover:border-notator-accent " +
                (drag
                  ? "pointer-events-none border-notator-green bg-notator-surface-active"
                  : "border-notator-border-bright")
              }
            >
              <FolderInput className="mb-2 text-notator-accent" size={30} />
              <span>
                <strong className="text-notator-accent">
                  Choose .SON files
                </strong>{" "}
                or drop them here
              </span>
              <span className="text-xs">
                New uploads are private to your drive.
              </span>
            </button>
          )}
          {files?.length ? (
            <DriveBrowser
              drive={drive}
              folder={folder}
              key={folder + "-" + uploadBatch}
              files={files}
              working={working}
              onDownload={download}
              onDetails={(file) => setDetailsId(file.id)}
            />
          ) : (
            !own && (
              <p className="py-14 text-center text-sm text-notator-text-muted">
                This folder is empty.
              </p>
            )
          )}
          {own && !!files?.length && (
            <p className="mt-4 text-center text-xs text-notator-text-dim">
              Drop .SON files anywhere in the library to upload. New uploads are
              private to your drive.
            </p>
          )}
          {details && (
            <NativeDialog
              open
              title="File details"
              id="file-details"
              bodyClassName="p-5"
              widthClass="w-[600px]"
              onClose={() => setDetailsId("")}
              footer={
                <>
                  {options(details)}
                  {!details.catalog?.issue && (
                    <Link
                      className={button + " font-sans"}
                      href={playerLink(details, !own)}
                    >
                      Open in player
                    </Link>
                  )}
                </>
              }
            >
              <CatalogDetail file={details} />
            </NativeDialog>
          )}
        </>
      ) : (
        songs && (
          <>
            <p className="mb-4 text-sm text-notator-text-muted">
              Manage public and private songs here. File links in your library
              are managed separately.
            </p>
            {!songs.songs.length && (
              <button className={button} onClick={() => setTab("files")}>
                Choose a library file to publish
              </button>
            )}
            {songs.songs.map((song) => (
              <article
                key={song.id}
                className="flex flex-wrap items-center justify-between gap-3 border-b border-notator-border py-4"
              >
                <div>
                  <Link
                    href={"/player?song=" + song.id}
                    className="font-semibold wrap-anywhere hover:text-notator-accent"
                  >
                    ▶ {song.title}
                  </Link>
                  <p className="mt-1 text-xs text-notator-text-muted">
                    {song.is_public ? "Public" : "Only me"} ·{" "}
                    {formatSize(song.file_size)} · {song.play_count}{" "}
                    {song.play_count === 1 ? "play" : "plays"}
                  </p>
                </div>
                <div className="flex flex-wrap items-center">
                  {!!song.is_public && (
                    <Link className={small} href={"/community?song=" + song.id}>
                      Public page ↗
                    </Link>
                  )}
                  <button className={small} onClick={() => setPublish(song)}>
                    Edit &amp; visibility
                  </button>
                  <button
                    className={small + " text-notator-red"}
                    disabled={working}
                    onClick={() =>
                      act(async () => {
                        if (
                          !confirm(
                            "Delete " +
                              song.title +
                              " and its comments permanently? Any separate library file stays available.",
                          )
                        )
                          return;
                        await deleteSong(song.id);
                        reload();
                      })
                    }
                  >
                    Delete
                  </button>
                </div>
              </article>
            ))}
            {songs.pagination.totalPages > 1 && (
              <div className="mt-4 flex justify-center gap-3">
                <button
                  disabled={page === 1}
                  className={button}
                  onClick={() => setPage(page - 1)}
                >
                  Previous
                </button>
                <button
                  disabled={page >= songs.pagination.totalPages}
                  className={button}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </button>
              </div>
            )}
          </>
        )
      )}

      {publish && (
        <PublishModal
          isOpen
          onClose={() => setPublish(null)}
          songFileName={
            "filename" in publish ? publish.filename : publish.title
          }
          fileId={"filename" in publish ? publish.id : undefined}
          existing={"title" in publish ? publish : undefined}
          onPublished={reload}
        />
      )}
      {share && (
        <NativeDialog
          open
          onClose={() => setShare(null)}
          title="File link"
          id="file-link"
          widthClass="w-[440px]"
          bodyClassName="p-5"
        >
          <p className="mb-3 text-sm wrap-anywhere">
            Anyone with this link can download {share.name}. Revoke it from your
            library at any time.
          </p>
          <input
            className={input}
            readOnly
            aria-label="File link"
            onFocus={(e) => e.target.select()}
            value={share.url}
          />
          <button
            className={primary + " mt-3"}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(share.url);
                setCopied(true);
              } catch {
                setError("Select and copy the link manually.");
              }
            }}
          >
            {copied ? "Copied" : "Copy link"}
          </button>
        </NativeDialog>
      )}
      <UploadProgressOverlay items={uploads} onClose={() => setUploads([])} />
    </main>
  );
}

export default function FilesPage() {
  const { user, isLoading } = useAuth();
  const [login, setLogin] = useState(false);
  return (
    <div className="min-h-dvh bg-notator-bg-deep">
      <MobileNav activePage="files" onLoginClick={() => setLogin(true)} />
      {user ? (
        <LibraryView key={user.id} />
      ) : isLoading ? (
        <p className="p-12 text-center">Loading…</p>
      ) : (
        <LibrarySignIn onLogin={() => setLogin(true)} />
      )}
      <LoginModal isOpen={login} onClose={() => setLogin(false)} />
    </div>
  );
}

function LibrarySignIn({ onLogin }: { onLogin: () => void }) {
  const invited = useSearchParams().has("drive");
  return (
    <main className="mx-auto max-w-xl px-6 py-20 text-center font-sans">
      <svg
        aria-hidden="true"
        width="100"
        height="74"
        viewBox="0 0 100 74"
        fill="none"
        className="mx-auto mb-6"
      >
        <path
          d="M9 62V11h29l8 8h45v43z"
          fill="var(--color-notator-surface-active)"
          stroke="var(--color-notator-accent)"
          strokeWidth="2"
        />
        <path
          d="M3 26h94l-6 38H9z"
          fill="var(--color-notator-panel)"
          stroke="var(--color-notator-accent)"
          strokeWidth="2"
        />
        <path
          d="M24 47h9m4-6h12m7 11h6m4-7h10"
          stroke="var(--color-notator-green)"
          strokeWidth="5"
        />
      </svg>
      <h1 className="text-4xl font-semibold tracking-tight">
        {invited ? "Open a shared drive" : "Your song library"}
      </h1>
      <p className="mx-auto mt-4 max-w-sm leading-relaxed text-notator-text-muted">
        {invited ? (
          "Use the email address that received the invitation to access this private library."
        ) : (
          <>
            Get <strong className="text-notator-green">20 MB free</strong> for
            your .SON files. Keep recordings private, send a link to a friend or
            share your setup with the community.
          </>
        )}
      </p>
      <button
        className={primary + " mt-7 px-6"}
        id="files-login-btn"
        onClick={onLogin}
      >
        Continue with email
      </button>
      <p className="mt-3 text-sm text-notator-text-dim">
        We’ll email you a one-time code. No password needed.
      </p>
    </main>
  );
}
