import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { relay, type Peer } from "./protocol";

interface Bindings {
  DB: D1Database;
  EMAIL: SendEmail;
}

// Accessible only from the Pages service binding. No public mail relay.
export default class NotatorService extends WorkerEntrypoint<Bindings> {
  async send(message: {
    from: string;
    to: string;
    subject: string;
    html: string;
    text: string;
  }) {
    const { from, to, subject, html, text } = message;
    if (
      from !== "welcome@notator.online" ||
      typeof to !== "string" ||
      /[\r\n,;]/.test(to)
    )
      throw Error("Invalid recipient");
    return this.env.EMAIL.send({
      from: { email: from, name: "Notator Online" },
      to,
      subject,
      html,
      text,
    });
  }
  async fetch() {
    return new Response("Not found", { status: 404 });
  }
}

type Identity = Pick<Peer, "name" | "revision" | "role"> & { user: string };
const REFRESH = 15000;
const MAX_USERS = 30;

// One room per immutable file ID. Only presence and transport are ephemeral.
// Snapshots always go through the versioned, quota-checked file API.
export class SongRoom extends DurableObject<Bindings> {
  private rates = new WeakMap<WebSocket, { at: number; count: number }>();
  private sockets() {
    return this.ctx.getWebSockets().filter((s) => s.readyState === 1);
  }

  private async identities(file: string, users: string[]) {
    const result = await this.env.DB.prepare(
      `
      SELECT u.id AS user, f.revision, u.display_name, u.email,
        CASE WHEN u.id=f.user_id THEN 'owner' ELSE m.role END AS role
      FROM user_files f JOIN users u ON u.id IN (SELECT value FROM json_each(?))
      LEFT JOIN drive_members m ON m.owner_id=f.user_id AND m.email=lower(u.email)
      WHERE f.id=? AND (u.id=f.user_id OR m.role IS NOT NULL)
    `,
    )
      .bind(JSON.stringify(users), file)
      .all<Identity & { email: string; display_name: string | null }>();
    return new Map(
      result.results.map((r) => [
        r.user,
        {
          name:
            r.display_name?.trim() &&
            !/^Member [a-f0-9]{8}$/i.test(r.display_name)
              ? r.display_name.trim()
              : r.email,
          role: r.role,
          revision: r.revision,
        },
      ]),
    );
  }
  private send(s: WebSocket, data: unknown) {
    try {
      s.send(JSON.stringify(data));
    } catch {
      s.close(1011, "Disconnected");
    }
  }
  private presence() {
    const clients = this.sockets();
    const members = clients.map((s) => {
      const { id, name } = s.deserializeAttachment() as Peer;
      return { id, name };
    });
    for (const s of clients) this.send(s, { type: "presence", members });
  }

  private async refresh() {
    const sockets = this.sockets();
    if (!sockets.length) return;
    const peers = sockets.map((s) => s.deserializeAttachment() as Peer);
    const users = await this.identities(
      peers[0].file,
      peers.map((p) => p.user),
    );
    let changed = false;
    for (const [i, s] of sockets.entries()) {
      const p = peers[i],
        current = users.get(p.user);
      if (
        !current ||
        p.expires <= Date.now() / 1000 ||
        p.role !== current.role
      ) {
        s.close(4403, "Session or permissions changed");
        changed = true;
        continue;
      }
      if (p.name !== current.name) changed = true;
      if (p.revision !== current.revision)
        this.send(s, { type: "revision", revision: current.revision });
      if (p.revision !== current.revision || p.name !== current.name)
        s.serializeAttachment({ ...p, ...current });
    }
    if (changed) this.presence();
  }
  async fetch(request: Request) {
    const path = new URL(request.url).pathname;
    if (request.method === "POST" && path === "/revision") {
      await this.refresh();
      return new Response(null, { status: 204 });
    }
    if (
      path !== "/join" ||
      request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
    )
      return new Response("Not found", { status: 404 });
    const user = request.headers.get("X-User"),
      file = request.headers.get("X-File"),
      expires = Number(request.headers.get("X-Expires"));
    if (!file || !user || !(expires > Date.now() / 1000))
      return new Response(null, { status: 403 });
    await this.refresh();
    const member = (await this.identities(file, [user])).get(user);
    if (!member) return new Response(null, { status: 403 });
    if (this.sockets().length >= MAX_USERS)
      return new Response("Session full", { status: 429 });
    const [client, socket] = Object.values(new WebSocketPair());
    const p: Peer = { id: crypto.randomUUID(), user, file, expires, ...member };
    this.ctx.acceptWebSocket(socket);
    socket.serializeAttachment(p);
    this.send(socket, {
      type: "welcome",
      id: p.id,
      role: p.role,
      revision: p.revision,
    });
    this.presence();
    if ((await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + REFRESH);
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "Sec-WebSocket-Protocol": "notator" },
    });
  }
  async alarm() {
    try {
      await this.refresh();
    } finally {
      if (this.sockets().length)
        await this.ctx.storage.setAlarm(Date.now() + REFRESH);
    }
  }
  async webSocketMessage(s: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== "string" || raw.length > 512) {
      s.close(1009, "Message too large");
      return;
    }
    const p = s.deserializeAttachment() as Peer;
    const now = Date.now();
    if (p.expires <= now / 1000) {
      s.close(4401, "Session expired");
      return;
    }
    let r = this.rates.get(s);
    if (!r || now - r.at >= 1000) {
      r = { at: now, count: 0 };
      this.rates.set(s, r);
    }
    if (++r.count > 32) return;
    const message = relay(p, raw);
    if (!message) return;
    if (message.type === "transport") {
      await this.refresh();
      if (s.readyState !== 1) return;
    }
    for (const other of this.sockets())
      if (other !== s) this.send(other, message);
  }
  webSocketClose() {
    this.presence();
  }
  webSocketError(s: WebSocket) {
    s.close(1011, "Disconnected");
    this.presence();
  }
}
