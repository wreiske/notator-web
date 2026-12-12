export interface Peer {
  id: string;
  user: string;
  file: string;
  name: string;
  expires: number;
  revision: number;
  role: "viewer" | "editor" | "owner";
}

// Only relay validated fields. In particular a client cannot send identity,
// "revision", an arbitrary MIDI message or bytes to play on remote hardware.
export function relay(peer: Peer, raw: string) {
  if (raw.length > 512) return;
  let m;
  try {
    m = JSON.parse(raw);
  } catch {
    return;
  }
  if (!m || typeof m !== "object") return;
  const { id, name } = peer;
  if (
    m.type === "cursor" &&
    [m.x, m.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)
  )
    return { type: "cursor", id, name, x: m.x, y: m.y };
  if (peer.role === "viewer") return;
  if (
    m.type === "transport" &&
    ["play", "pause", "stop", "seek"].includes(m.action) &&
    Number.isSafeInteger(m.tick) &&
    m.tick >= 0 &&
    m.tick <= 2147483647 &&
    Number.isFinite(m.tempo) &&
    m.tempo >= 1 &&
    m.tempo <= 999
  ) {
    const now = Date.now();
    return {
      type: "transport",
      id,
      name,
      action: m.action,
      tick: m.tick,
      tempo: m.tempo,
      sentAt:
        Number.isFinite(m.sentAt) && Math.abs(m.sentAt - now) < 2000
          ? m.sentAt
          : now,
    };
  }
}
