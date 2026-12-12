import { errorResponse, jsonResponse, type Env, type UserRecord } from "../../../lib/types";

export const onRequestPost: PagesFunction<Env> = async ({ env, params, data }) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);

  // Toggle and compute the count in one transaction. changes() is the
  // number of likes removed by the immediately preceding DELETE.
  const [, insert, summary] = await env.DB.batch<{ likeCount: number }>([
    env.DB.prepare(`DELETE FROM likes WHERE song_id = ? AND user_id = ?
      AND EXISTS (SELECT 1 FROM songs WHERE id = ? AND is_public = 1)`)
      .bind(params.id, user.id, params.id),
    env.DB.prepare(`INSERT INTO likes (song_id, user_id)
      SELECT id, ? FROM songs WHERE id = ? AND is_public = 1 AND changes() = 0`)
      .bind(user.id, params.id),
    env.DB.prepare(`SELECT (SELECT COUNT(*) FROM likes WHERE song_id = s.id) AS likeCount
      FROM songs s WHERE s.id = ? AND s.is_public = 1`).bind(params.id),
  ]);
  if (!summary.results.length) return errorResponse("Song not found", 404);
  return jsonResponse({ liked: !!insert.meta.changes, likeCount: summary.results[0].likeCount });
};
