import { generateId } from "../../lib/auth";
import { driveRole } from "../../lib/drives";
import {
  collectStorage,
  getStorage,
  readUpload,
  uploadSon,
} from "../../lib/storage";
import {
  errorResponse,
  jsonResponse,
  type Env,
  type UserRecord,
} from "../../lib/types";

const FILE_SELECT = `SELECT id, user_id, filename, folder, file_size, revision, is_shared,
  share_token, created_at, source_modified_at FROM user_files WHERE user_id = ?`;

export const onRequestGet: PagesFunction<Env> = async ({
  env,
  request,
  data,
}) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);
  const params = new URL(request.url).searchParams;
  const folder = params.get("all") === "1" ? null : params.get("folder") || "/";
  const owner = params.get("drive") || user.id;
  const role = await driveRole(env, owner, user);
  if (!role)
    return errorResponse(
      "Drive unavailable. Sign in with the invited email address.",
      404,
    );
  const own = role === "owner";
  // Never grant a collaborator the owner's revocable links or R2 keys.
  const access = `(?2=?1 OR EXISTS (SELECT 1 FROM drive_members WHERE owner_id=?1 AND email=?3))`;
  const args = [owner, user.id, user.email?.trim().toLowerCase() || ""];
  const [files, folders, storage] = await Promise.all([
    env.DB.prepare(
      `SELECT f.id,f.user_id,f.filename,f.folder,f.file_size,f.revision,
      f.created_at, f.source_modified_at, ${own ? "f.is_shared,f.share_token," : ""} c.metadata
      FROM user_files f LEFT JOIN file_catalog c ON c.file_id=f.id
      WHERE f.user_id=?1 AND ${access} AND (?4 IS NULL OR f.folder=?4)
      ORDER BY f.filename,c.source_path,f.id`,
    )
      .bind(...args, folder)
      .all<{ metadata: string | null }>(),
    env.DB.prepare(
      `SELECT DISTINCT folder FROM user_files WHERE user_id=?1 AND ${access} ORDER BY folder`,
    )
      .bind(...args)
      .all<{ folder: string }>(),
    own ? getStorage(env, user.id) : undefined,
    own ? collectStorage(env, user.id) : undefined,
  ]);
  return jsonResponse({
    role,
    files: files.results.map(({ metadata, ...file }) =>
      metadata ? { ...file, catalog: JSON.parse(metadata) } : file,
    ),
    folders: folders.results.map((f) => f.folder),
    storage,
  });
};

export const onRequestPost: PagesFunction<Env> = async ({
  env,
  request,
  data,
}) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);
  const form = await readUpload(request);
  if (form instanceof Response) return form;
  const file = form.get("file") as File | string | null;
  if (!file || typeof file === "string")
    return errorResponse("A .SON file is required");
  const modified = form.get("sourceModifiedAt");
  if (
    modified !== null &&
    (typeof modified !== "string" ||
      modified.length !== 24 ||
      new Date(modified).toJSON() !== modified ||
      form.getAll("sourceModifiedAt").length > 1)
  ) {
    return errorResponse("Invalid original modification date");
  }
  const folder = form.get("folder") || "/";
  if (
    typeof folder !== "string" ||
    folder.length > 256 ||
    /[\\\p{Cc}]/u.test(folder) ||
    folder.split("/").some((part) => part === "." || part === "..")
  ) {
    return errorResponse("Invalid folder");
  }
  const id = generateId();
  const error = await uploadSon(
    env,
    user.id,
    file,
    `files/${user.id}/${id}.son`,
    (source) =>
      env.DB.prepare(
        `INSERT INTO user_files (id, user_id, filename, folder, source_modified_at, r2_key, file_size)
      SELECT ?, user_id, ?, ?, ?, r2_key, file_size FROM (${source.sql})`,
      ).bind(id, file.name, folder, modified, ...source.values),
  );
  if (error) return error;
  const record = await env.DB.prepare(`${FILE_SELECT} AND id = ?`)
    .bind(user.id, id)
    .first();
  return jsonResponse({ file: record }, 201);
};

export const onRequestDelete: PagesFunction<Env> = async ({
  env,
  request,
  data,
}) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return errorResponse("File ID is required");
  const result = await env.DB.prepare(
    "DELETE FROM user_files WHERE id = ? AND user_id = ?",
  )
    .bind(id, user.id)
    .run();
  if (!result.meta.changes) return errorResponse("File not found", 404);
  await collectStorage(env, user.id);
  return jsonResponse({ success: true });
};
