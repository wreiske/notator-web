import { downloadSon } from "../../../lib/storage";
import { errorResponse, type Env, type UserFileRecord } from "../../../lib/types";

export const onRequestGet: PagesFunction<Env> = async ({ env, params }) => {
  const file = await env.DB.prepare(
    "SELECT filename, r2_key FROM user_files WHERE share_token = ? AND is_shared = 1",
  ).bind(params.token).first<UserFileRecord>();
  if (!file) return errorResponse("Shared file not found or no longer shared", 404);
  return downloadSon(env, file.r2_key, file.filename);
};
