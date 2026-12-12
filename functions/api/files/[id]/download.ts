import { downloadSon } from "../../../lib/storage";
import { errorResponse, type Env, type UserRecord, type UserFileRecord } from "../../../lib/types";

export const onRequestGet: PagesFunction<Env> = async ({ env, params, data }) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);
  const file = await env.DB.prepare("SELECT filename, r2_key FROM user_files WHERE id = ? AND user_id = ?")
    .bind(params.id, user.id).first<UserFileRecord>();
  if (!file) return errorResponse("File not found", 404);
  return downloadSon(env, file.r2_key, file.filename);
};
