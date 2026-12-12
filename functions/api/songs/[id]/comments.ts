import { generateId } from "../../../lib/auth";
import { readJson } from "../../../lib/storage";
import { errorResponse, jsonResponse, type Env, type UserRecord } from "../../../lib/types";

const COMMENT_SELECT = `SELECT c.id, c.song_id, c.user_id, c.body, c.created_at,
  u.display_name AS author_name, u.avatar_url AS author_avatar
  FROM comments c LEFT JOIN users u ON c.user_id = u.id`;

export const onRequestGet: PagesFunction<Env> = async ({ env, params, data }) => {
  const user = data.user as UserRecord | null;
  const [song, comments] = await env.DB.batch([
    env.DB.prepare("SELECT 1 FROM songs WHERE id = ? AND (is_public = 1 OR user_id = ?)")
      .bind(params.id, user?.id ?? null),
    env.DB.prepare(`${COMMENT_SELECT} WHERE c.song_id = ? ORDER BY c.created_at DESC, c.id DESC`)
      .bind(params.id),
  ]);
  if (!song.results.length) return errorResponse("Song not found", 404);
  return jsonResponse({ comments: comments.results });
};

export const onRequestPost: PagesFunction<Env> = async ({ env, params, request, data }) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const text = typeof body.body === "string" ? body.body.trim() : "";
  if (!text || text.length > 2000) return errorResponse("Comment must be 1–2000 characters");

  const id = generateId();
  const [insert, comments] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO comments (id, song_id, user_id, body)
      SELECT ?, id, ?, ? FROM songs WHERE id = ? AND is_public = 1`)
      .bind(id, user.id, text, params.id),
    env.DB.prepare(`${COMMENT_SELECT} WHERE c.id = ?`).bind(id),
  ]);
  if (!insert.meta.changes) return errorResponse("Song not found", 404);
  return jsonResponse({ comment: comments.results[0] }, 201);
};
