import { verifyToken } from "../../../lib/auth";
import { room } from "../../../lib/live";
import { errorResponse, type Env } from "../../../lib/types";

// WebSocket clients cannot set Authorization. Use a subprotocol for the
// short handshake only. The credential never reaches logs, URLs or the room.
export const onRequestGet: PagesFunction<Env> = async ({
  env,
  params,
  request,
}) => {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket")
    return errorResponse("WebSocket required", 426);
  const protocols =
    request.headers
      .get("Sec-WebSocket-Protocol")
      ?.split(",")
      .map((v) => v.trim()) ?? [];
  const token = protocols.find((v) => v.startsWith("bearer."))?.slice(7);
  const claims = token && (await verifyToken(token, env.JWT_SECRET));
  if (!claims || !protocols.includes("notator"))
    return errorResponse("Sign in first", 401);
  const id = String(params.id);
  if (!/^[\w-]{1,128}$/.test(id)) return errorResponse("File not found", 404);
  const allowed = await env.DB.prepare(
    `SELECT 1 FROM user_files f JOIN users u ON u.id=?
    WHERE f.id=? AND (f.user_id=u.id OR EXISTS(SELECT 1 FROM drive_members m WHERE m.owner_id=f.user_id AND m.email=lower(u.email)))`,
  )
    .bind(claims.sub, id)
    .first();
  if (!allowed) return errorResponse("File not found", 404);
  const target = room(env, id);
  if (!target) return errorResponse("Live editing is unavailable", 503);
  return target.fetch("https://room/join", {
    headers: {
      Upgrade: "websocket",
      "Sec-WebSocket-Protocol": "notator",
      "X-User": claims.sub,
      "X-Expires": String(claims.exp),
      "X-File": id,
    },
  });
};
