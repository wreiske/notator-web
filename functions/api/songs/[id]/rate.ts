import { readJson } from "../../../lib/storage";
import { errorResponse, jsonResponse, type Env, type UserRecord } from "../../../lib/types";

export const onRequestPost: PagesFunction<Env> = async ({ env, params, request, data }) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const score = body.score;
  if (typeof score !== "number" || !Number.isInteger(score) || score < 1 || score > 5) {
    return errorResponse("Score must be an integer between 1 and 5");
  }
  const [update, summary] = await env.DB.batch<{ avgRating: number; ratingCount: number }>([
    env.DB.prepare(`INSERT INTO ratings (song_id, user_id, score)
      SELECT id, ?, ? FROM songs WHERE id = ? AND is_public = 1
      ON CONFLICT(song_id, user_id) DO UPDATE SET score = excluded.score`)
      .bind(user.id, score, params.id),
    env.DB.prepare(`SELECT ROUND(AVG(score), 1) AS avgRating, COUNT(*) AS ratingCount
      FROM ratings WHERE song_id = ?`).bind(params.id),
  ]);
  if (!update.meta.changes) return errorResponse("Song not found", 404);
  return jsonResponse({ userRating: score, ...summary.results[0] });
};
