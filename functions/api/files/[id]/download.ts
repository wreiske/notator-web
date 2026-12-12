import { downloadSon } from "../../../lib/storage";
import {
  errorResponse,
  type Env,
  type UserRecord,
  type UserFileRecord,
} from "../../../lib/types";

export const onRequestGet: PagesFunction<Env> = async ({
  env,
  params,
  data,
}) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);
  const file = await env.DB.prepare(
    `SELECT f.filename, f.r2_key, f.revision,
    CASE WHEN f.user_id=?1 THEN 'owner' ELSE m.role END AS role
    FROM user_files f LEFT JOIN drive_members m ON m.owner_id=f.user_id AND m.email=?2
    WHERE f.id=?3 AND (f.user_id=?1 OR m.role IS NOT NULL)`,
  )
    .bind(user.id, user.email?.trim().toLowerCase() || "", params.id)
    .first<UserFileRecord & { role: string }>();
  if (!file) return errorResponse("File not found", 404);
  const result = await downloadSon(env, file.r2_key, file.filename);
  if (result.ok) {
    result.headers.set("X-File-Revision", String(file.revision));
    result.headers.set("X-Drive-Role", file.role);
  }
  return result;
};
