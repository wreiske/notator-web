import { apiFetch, ApiError, downloadUserFile, getToken } from "@/lib/auth/api";

export type DriveRole = "owner" | "editor" | "viewer";
export interface History {
  revision: number;
  role: DriveRole;
  revisions: {
    revision: number;
    created_at: string;
    file_size: number;
    author_name: string;
    restored_from: number | null;
  }[];
}

export interface CloudState {
  revision: number;
  role: DriveRole;
  pending: boolean;
  incoming: number;
  phase:
    | "ready"
    | "saving"
    | "loading"
    | "restoring"
    | "conflict"
    | "error"
    | "revoked";
  message?: string;
}

interface CloudCallbacks {
  onSaved(): void;
  apply(buffer: ArrayBuffer, stillCurrent: () => boolean): Promise<boolean>;
  onRevoked(): void;
}

/**
 * One session per open file. Only one write runs at a time. A later edit
 * replaces the queued snapshot, never the one already being saved.
 * The socket can announce our own new revision before the POST returns.
 */
export class CloudSession {
  private listeners = new Set<() => void>();
  private state: CloudState;
  private timer?: ReturnType<typeof setTimeout>;
  private local?: ArrayBuffer;
  private disposed = false;
  private blocked = false;
  private busy = false;
  readonly path: string;
  private sender?: (action: "play" | "pause" | "stop" | "seek") => void;

  setTransportSender(send?: CloudSession["sender"]) {
    this.sender = send;
  }

  transport(action: "play" | "pause" | "stop" | "seek") {
    if (this.active) this.sender?.(action);
  }

  constructor(
    readonly id: string,
    readonly filename: string,
    revision: number,
    role: DriveRole,
    readonly token: string,
    private callbacks: CloudCallbacks,
  ) {
    this.path = "/files/" + encodeURIComponent(id) + "/revisions";
    this.state = {
      revision,
      role,
      incoming: revision,
      pending: false,
      phase: "ready",
    };
  }

  snapshot = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private update(patch: Partial<CloudState>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch, pending: !!this.local };
    for (const notify of this.listeners) notify();
  }

  get active() {
    return (
      !this.disposed &&
      this.state.phase !== "revoked" &&
      getToken() === this.token
    );
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
    this.listeners.clear();
  }

  revoke() {
    if (this.disposed || this.state.phase === "revoked") return;
    clearTimeout(this.timer);
    this.update({
      phase: "revoked",
      message: "Access ended. No further changes will be sent.",
    });
    this.callbacks.onRevoked();
  }

  // Defer new snapshots while an editor holds a draft or MIDI recording.
  block(value: boolean) {
    this.blocked = value;
    if (!value) this.reconcile();
  }

  edit(bytes: ArrayBuffer) {
    if (!this.active) return;
    this.local = bytes;
    this.update({});
    this.reconcile();
  }

  notice(revision: number, role?: DriveRole) {
    if (!this.active || !Number.isSafeInteger(revision) || revision < 1) return;
    if (revision <= this.state.incoming && (!role || role === this.state.role))
      return;
    this.update({
      incoming: Math.max(this.state.incoming, revision),
      role: role ?? this.state.role,
    });
    this.reconcile();
  }

  private reconcile() {
    if (this.busy || !this.active || this.state.phase !== "ready") return;
    clearTimeout(this.timer);
    if (this.state.incoming > this.state.revision) {
      if (this.local) this.conflict();
      else if (!this.blocked) void this.reload();
    } else if (this.local && this.state.role !== "viewer") {
      this.timer = setTimeout(() => void this.save(), 850);
    }
  }

  private conflict() {
    this.update({
      phase: "conflict",
      message:
        "A newer revision is available. Your edits are still open here. Save a private copy before reloading to keep both versions.",
    });
  }

  private fail(error: unknown) {
    if (this.disposed) return;
    if (error instanceof ApiError) {
      if (error.status === 409) return this.conflict();
      if ([401, 403, 404].includes(error.status)) return this.revoke();
    }
    if (this.active)
      this.update({
        phase: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not reach your drive.",
      });
  }

  async history() {
    if (!this.active) throw Error("Sign in again to view the file.");
    const data = await apiFetch<History>(this.path);
    if (!this.active) throw Error("The account changed.");
    this.notice(data.revision, data.role);
    return data;
  }

  async save(restore?: number) {
    const bytes = this.local;
    const { role, phase, revision, incoming } = this.state;
    if (!this.active || this.busy || role === "viewer" || phase === "conflict")
      return;
    if (restore === undefined ? !bytes : bytes || this.blocked) return;
    if (incoming > revision) {
      if (bytes) this.conflict();
      else await this.reload();
      return;
    }
    clearTimeout(this.timer);
    this.busy = true;
    this.update({
      phase: restore ? "restoring" : "saving",
      message: undefined,
    });
    try {
      const form = new FormData();
      form.set("revision", String(revision));
      if (bytes) form.set("file", new File([bytes], this.filename));
      else form.set("restore", String(restore));
      const saved = await apiFetch<{ revision: number }>(this.path, {
        method: "POST",
        body: form,
      });
      if (!this.active) return;
      if (!Number.isSafeInteger(saved.revision) || saved.revision <= revision) {
        throw Error("The server did not confirm a new revision.");
      }
      if (bytes && this.local === bytes) {
        this.local = undefined;
        this.callbacks.onSaved();
      }
      // A restore still needs to load the selected bytes into the editor.
      this.update({
        phase: "ready",
        revision: bytes ? saved.revision : revision,
        incoming: Math.max(this.state.incoming, saved.revision),
      });
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy = false;
      this.reconcile();
    }
  }

  async reload(discard = false) {
    if (!this.active || this.busy || this.blocked || (this.local && !discard))
      return;
    const opening = this.local;
    const current = () =>
      this.active && !this.blocked && opening === this.local;
    this.busy = true;
    this.update({ phase: "loading", message: undefined });
    try {
      const next = await downloadUserFile(this.id);
      if (!next.revision || !next.role || next.revision < this.state.incoming) {
        throw Error("The latest revision is not available yet. Please retry.");
      }
      if (!current() || !(await this.callbacks.apply(next.buffer, current))) {
        if (this.active) this.update({ phase: "ready" });
        return;
      }
      this.local = undefined;
      this.update({
        phase: "ready",
        revision: next.revision,
        incoming: Math.max(next.revision, this.state.incoming),
        role: next.role,
      });
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy = false;
      this.reconcile();
    }
  }
}
