import { generateId } from "../../lib/auth";
import { collectStorage, getStorage, readUpload, uploadSon } from "../../lib/storage";
import { errorResponse, jsonResponse, type Env, type UserRecord } from "../../lib/types";

const FILE_SELECT = `SELECT id, user_id, filename, folder, file_size, is_shared,
  share_token, created_at FROM user_files WHERE user_id = ?`;

export const onRequestGet: PagesFunction<Env> = async ({ env, request, data }) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);
  const folder = new URL(request.url).searchParams.get("folder") || "/";
  const [files, folders, storage] = await Promise.all([
    env.DB.prepare(`${FILE_SELECT} AND folder = ? ORDER BY filename, id`).bind(user.id, folder).all(),
    env.DB.prepare("SELECT DISTINCT folder FROM user_files WHERE user_id = ? ORDER BY folder")
      .bind(user.id).all<{ folder: string }>(),
    getStorage(env, user.id),
    collectStorage(env, user.id),
  ]);
  return jsonResponse({
    files: files.results,
    folders: folders.results.map((f) => f.folder),
    storage,
  });
};

export const onRequestPost: PagesFunction<Env> = async ({ env, request, data }) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);
  const form = await readUpload(request);
  if (form instanceof Response) return form;
  const file = form.get("file") as File | string | null;
  if (!file || typeof file === "string") return errorResponse("A .SON file is required");
  const folder = form.get("folder") || "/";
  if (typeof folder !== "string" || folder.length > 256 || /[\\\p{Cc}]/u.test(folder) ||
      folder.split("/").some((part) => part === "." || part === "..")) {
    return errorResponse("Invalid folder");
  }
  const id = generateId();
  const error = await uploadSon(env, user.id, file, `files/${user.id}/${id}.son`, (source) =>
    env.DB.prepare(`INSERT INTO user_files (id, user_id, filename, folder, r2_key, file_size)
      SELECT ?, user_id, ?, ?, r2_key, file_size FROM (${source.sql})`)
      .bind(id, file.name, folder, ...source.values),
  );
  if (error) return error;
  const record = await env.DB.prepare(`${FILE_SELECT} AND id = ?`).bind(user.id, id).first();
  return jsonResponse({ file: record }, 201);
};

export const onRequestDelete: PagesFunction<Env> = async ({ env, request, data }) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return errorResponse("File ID is required");
  const result = await env.DB.prepare("DELETE FROM user_files WHERE id = ? AND user_id = ?")
    .bind(id, user.id).run();
  if (!result.meta.changes) return errorResponse("File not found", 404);
  await collectStorage(env, user.id);
  return jsonResponse({ success: true });
};
