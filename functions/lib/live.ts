import type { Env } from "./types";

export function room(env: Env, id: string) {
  const ns = env.LIVE;
  return ns?.get(ns.idFromName(id));
}

// The D1 commit is definitive. A reconnect or a room's next access check
// also reconciles versions if an individual notification is lost.
export async function notifyRevision(env: Env, id: string, revision: number) {
  const target = room(env, id);
  if (!target) return;
  try {
    const res = await target.fetch("https://room/revision", {
      method: "POST",
      body: String(revision),
    });
    if (!res.ok) throw Error("Room busy");
  } catch {
    console.error("Deferred revision notification");
  }
}
