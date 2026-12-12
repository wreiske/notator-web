import { downloadSon } from "../../../lib/storage";
import { errorResponse, type Env, type SongRecord, type UserRecord } from "../../../lib/types";

export const onRequestGet: PagesFunction<Env> = async ({ env, params, data, request }) => {
  const user = data.user as UserRecord | null;
  const song = await env.DB.prepare(`SELECT title, user_id, r2_key FROM songs
    WHERE id = ? AND (is_public = 1 OR user_id = ?)`)
    .bind(params.id, user?.id ?? null).first<SongRecord>();
  if (!song) return errorResponse("Song not found", 404);

  // Use the published title. The library filename can contain private information.
  const name = song.title.replace(/\.son$/i, "") + ".son";
  const response = await downloadSon(env, song.r2_key, name);
  if (response.ok && request.method === "GET" && song.user_id !== user?.id) {
    await env.DB.prepare("UPDATE songs SET play_count = play_count + 1 WHERE id = ? AND is_public = 1")
      .bind(params.id).run();
  }
  return response;
};
