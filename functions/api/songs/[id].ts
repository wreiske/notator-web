import { SONG_SELECT, songMetadata } from "../../lib/songs";
import { collectStorage, readJson } from "../../lib/storage";
import { errorResponse, jsonResponse, type Env, type UserRecord } from "../../lib/types";

export const onRequestGet: PagesFunction<Env> = async ({ env, params, data }) => {
  const userId = (data.user as UserRecord | null)?.id ?? null;
  const [details, likes, ratings] = await env.DB.batch<Record<string, unknown>>([
    env.DB.prepare(`${SONG_SELECT} WHERE s.id = ? AND (s.is_public = 1 OR s.user_id = ?)`)
      .bind(params.id, userId),
    env.DB.prepare("SELECT 1 FROM likes WHERE song_id = ? AND user_id = ?")
      .bind(params.id, userId),
    env.DB.prepare("SELECT score FROM ratings WHERE song_id = ? AND user_id = ?")
      .bind(params.id, userId),
  ]);
  const song = details.results[0];
  if (!song) return errorResponse("Song not found", 404);
  return jsonResponse({
    song,
    userLiked: !!likes.results.length,
    userRating: ratings.results[0]?.score ?? 0,
  });
};

export const onRequestPatch: PagesFunction<Env> = async ({ env, params, request, data }) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const fields = songMetadata(body, true);
  if (fields instanceof Response) return fields;

  const sets = Object.keys(fields).map((key) => `${key} = ?`);
  const [update, details] = await env.DB.batch([
    env.DB.prepare(`UPDATE songs SET ${sets.join(", ")}, updated_at = datetime('now')
      WHERE id = ? AND user_id = ?`).bind(...Object.values(fields), params.id, user.id),
    env.DB.prepare(`${SONG_SELECT} WHERE s.id = ? AND s.user_id = ?`).bind(params.id, user.id),
  ]);
  if (!update.meta.changes) return errorResponse("Song not found", 404);
  return jsonResponse({ song: details.results[0] });
};

export const onRequestDelete: PagesFunction<Env> = async ({ env, params, data }) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);
  const result = await env.DB.prepare("DELETE FROM songs WHERE id = ? AND user_id = ?")
    .bind(params.id, user.id).run();
  if (!result.meta.changes) return errorResponse("Song not found", 404);
  await collectStorage(env, user.id);
  return jsonResponse({ success: true });
};
