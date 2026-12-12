"use client";

import { UserPlus, HardDrive } from "lucide-react";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/auth/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { NativeDialog } from "@/components/ui/NativeDialog";

type Role = "viewer" | "editor";
type Member = { email: string; role: Role };
type Drive = Member & { owner_id: string; display_name: string | null };
type Sharing = { drives: Drive[]; members: Member[] };

const field =
  "min-w-0 rounded-md border border-notator-border-bright bg-notator-bg px-3 py-2 text-sm disabled:opacity-60";
const button =
  "rounded-md border border-notator-border-bright bg-notator-surface px-3 py-2 text-sm font-medium hover:border-notator-accent disabled:opacity-60";
const roles = (
  <>
    <option value="viewer">Viewer</option>
    <option value="editor">Editor</option>
  </>
);

function driveName(drive: Drive) {
  const name = drive.display_name?.trim();
  return name && !/^Member [a-f0-9]{8}$/i.test(name) && name !== drive.email
    ? name + " · " + drive.email
    : drive.email;
}

export function DriveSwitcher({
  ownerId,
  onChange,
  allowSharing = true,
}: {
  ownerId: string;
  onChange: (ownerId: string) => void;
  allowSharing?: boolean;
}) {
  const { user } = useAuth();
  const [data, setData] = useState<Sharing>();
  const [refresh, setRefresh] = useState(0);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("viewer");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const currentId = ownerId || user?.id;
  const own = currentId === user?.id;
  const shared = data?.drives.find((drive) => drive.owner_id === currentId);

  useEffect(() => {
    if (!user) return;
    let active = true;
    async function load() {
      try {
        const response = await apiFetch<Sharing>("/drives");
        if (active) {
          setData(response);
          setLoadError("");
        }
      } catch {
        if (active) setLoadError("Couldn't load sharing details.");
      }
    }
    void load();
    const reload = () => setRefresh((value) => value + 1);
    window.addEventListener("focus", reload);
    return () => {
      active = false;
      window.removeEventListener("focus", reload);
    };
  }, [user, refresh]);

  if (!user) return null;
  async function change(
    method: "POST" | "PATCH" | "DELETE",
    address: string,
    nextRole?: Role,
  ) {
    if (busy) return;
    if (
      method === "DELETE" &&
      !window.confirm(
        "Remove drive access for " +
          address +
          "? Any copies they downloaded will remain with them.",
      )
    )
      return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await apiFetch("/drives", {
        method,
        body: JSON.stringify({ email: address, role: nextRole }),
      });
      if (method === "POST") {
        setEmail("");
        setRole("viewer");
        setNotice("Invitation sent to " + address + ".");
      } else {
        setNotice(
          method === "PATCH" ? "Role changed." : "Drive access removed.",
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update access.");
    } finally {
      setRefresh((value) => value + 1);
      setBusy(false);
    }
  }

  const retry = loadError && (
    <div role="alert" className="text-sm text-notator-amber">
      {loadError}{" "}
      <button
        className="underline"
        type="button"
        onClick={() => setRefresh((value) => value + 1)}
      >
        Retry
      </button>
    </div>
  );

  return (
    <section
      aria-label="Drive access"
      className="flex min-w-0 max-w-full flex-wrap items-center gap-2 font-sans"
    >
      <label className="relative flex min-w-0 max-w-full items-center text-sm font-medium max-sm:flex-1">
        <span className="sr-only">Drive</span>
        <HardDrive
          className="pointer-events-none absolute left-3 text-notator-text-dim"
          size={16}
        />
        <select
          className={
            field +
            " h-10 max-w-[min(26rem,82vw)] bg-notator-panel pl-9 max-sm:w-full max-sm:max-w-full"
          }
          value={currentId}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value={user.id}>My drive</option>
          {!own && !shared && (
            <option value={currentId} disabled>
              {data ? "Drive unavailable" : "Shared drive"}
            </option>
          )}
          {!!data?.drives.length && (
            <optgroup label="Shared with me">
              {data.drives.map((drive) => (
                <option value={drive.owner_id} key={drive.owner_id}>
                  {driveName(drive)}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      {allowSharing && own && (
        <button
          type="button"
          className={button + " inline-flex h-10 items-center gap-2"}
          onClick={() => {
            setError("");
            setNotice("");
            setEmail("");
            setRole("viewer");
            setOpen(true);
            setRefresh((value) => value + 1);
          }}
        >
          <UserPlus size={16} />
          Share drive{data?.members.length ? " · " + data.members.length : ""}
        </button>
      )}
      {!open && retry}
      {allowSharing && own && open && (
        <NativeDialog
          open
          id="drive-sharing"
          title="Share drive"
          onClose={() => setOpen(false)}
          widthClass="w-[550px]"
          bodyClassName="p-5"
        >
          <div className="space-y-5 font-sans text-sm">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                Invite a collaborator
              </h2>
              <p className="mt-1 leading-relaxed text-notator-text-muted">
                Invited people can access every file in your library, including
                previous versions and new uploads. Your drive stays private.
                Only you can manage access.
              </p>
            </div>
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                void change("POST", email.trim().toLowerCase(), role);
              }}
            >
              <div className="flex flex-wrap gap-3">
                <label className="flex min-w-0 flex-1 basis-48 flex-col gap-1.5 font-medium">
                  Email address
                  <input
                    className={field}
                    type="email"
                    required
                    data-dialog-focus=""
                    disabled={busy}
                    value={email}
                    maxLength={254}
                    placeholder="musician@example.com"
                    onChange={(event) => setEmail(event.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1.5 font-medium">
                  Access
                  <select
                    className={field}
                    disabled={busy}
                    value={role}
                    onChange={(event) => setRole(event.target.value as Role)}
                  >
                    {roles}
                  </select>
                </label>
              </div>
              <p className="text-xs leading-relaxed text-notator-text-muted">
                Viewers can play and download songs. Editors can also save
                changes. The invitation includes your name and email.
              </p>
              <button
                className="rounded-md bg-notator-green px-4 py-2.5 font-semibold text-notator-bg-deep hover:brightness-110 disabled:opacity-50"
                disabled={busy || !email.trim()}
              >
                Send invitation
              </button>
            </form>
            {notice && (
              <p className="wrap-anywhere text-notator-green" role="status">
                {notice}
              </p>
            )}
            {error && (
              <p className="text-notator-red" role="alert">
                {error}
              </p>
            )}
            {retry}
            <section className="border-t border-notator-border pt-4">
              <h3 className="font-semibold">People with access</h3>
              <p className="mt-3 flex flex-wrap justify-between gap-2 text-notator-text-muted">
                <span className="min-w-0 wrap-anywhere">{user.email}</span>
                Owner
              </p>
              <ul>
                {data?.members.map((member) => (
                  <li
                    className="mt-3 flex flex-wrap items-center gap-3"
                    key={member.email}
                  >
                    <span className="min-w-0 flex-1 basis-40 wrap-anywhere">
                      {member.email}
                    </span>
                    <select
                      className={field}
                      disabled={busy}
                      value={member.role}
                      aria-label={"Access for " + member.email}
                      onChange={(event) =>
                        void change(
                          "PATCH",
                          member.email,
                          event.target.value as Role,
                        )
                      }
                    >
                      {roles}
                    </select>
                    <button
                      type="button"
                      className="py-2 text-notator-red hover:underline disabled:opacity-60"
                      aria-label={"Remove " + member.email}
                      disabled={busy}
                      onClick={() => void change("DELETE", member.email)}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </NativeDialog>
      )}
    </section>
  );
}
