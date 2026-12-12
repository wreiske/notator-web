import { generateId } from "./auth";
import type { DriveRole } from "./drives";
import { collectStorage, uploadSon, type StorageSource } from "./storage";
import { errorResponse, jsonResponse, type Env, type UserRecord } from "./types";

interface Head {
  user_id: string;
  filename: string;
  revision: number;
  role: DriveRole;
}

interface HistoryEntry {
  revision: number;
  created_at: string;
  file_size: number | null;
  restored_from: number | null;
  author_name: string;
  role: DriveRole;
}

// Check membership in the same read as the file, including for historical
// downloads. Share links and public song IDs never grant revision access.
const ACCESS = `
  WITH access AS (
    SELECT f.*, CASE WHEN f.user_id = ?1 THEN 'owner' ELSE m.role END AS role
    FROM user_files f
    LEFT JOIN drive_members m ON m.owner_id = f.user_id AND m.email = ?2
    WHERE f.id = ?3 AND (f.user_id = ?1 OR m.role IS NOT NULL)
  )`;

function identity(user: UserRecord, fileId: string) {
  return [user.id, user.email?.trim().toLowerCase() ?? "", fileId];
}

export function revisionNumber(value: unknown) {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

export async function listRevisions(env: Env, user: UserRecord, fileId: string) {
  const { results } = await env.DB.prepare(`
    ${ACCESS}, versions AS (
      SELECT revision, file_size, COALESCE(revised_at, created_at) AS created_at,
        CASE WHEN revision = 1 THEN user_id ELSE revised_by END AS author_id,
        restored_from, role FROM access
      UNION ALL
      SELECT h.revision, h.file_size, h.created_at, h.author_id, h.restored_from, a.role
      FROM file_revisions h JOIN access a ON a.id = h.file_id
    )
    SELECT v.revision, v.created_at, v.file_size, v.restored_from, v.role,
      COALESCE(NULLIF(trim(u.display_name), ''), u.email, 'Former member') AS author_name
    FROM versions v LEFT JOIN users u ON u.id = v.author_id
    ORDER BY v.revision DESC
  `).bind(...identity(user, fileId)).all<HistoryEntry>();
  if (!results.length) return errorResponse("File not found", 404);
  const { revision, role } = results[0];
  const revisions = results.map(({ revision, created_at, file_size, restored_from, author_name }) =>
    ({ revision, created_at, file_size, restored_from, author_name }));
  return jsonResponse({ revision, role, revisions });
}

export function snapshot(env: Env, user: UserRecord, fileId: string, revision: number) {
  return env.DB.prepare(`
    ${ACCESS}
    SELECT filename, r2_key, file_size FROM access WHERE revision = ?4
    UNION ALL
    SELECT a.filename, h.r2_key, h.file_size FROM file_revisions h
      JOIN access a ON a.id = h.file_id WHERE h.revision = ?4
  `).bind(...identity(user, fileId), revision)
    .first<{ filename: string; r2_key: string; file_size: number }>();
}

export async function editableHead(env: Env, user: UserRecord, fileId: string) {
  const file = await env.DB.prepare(`${ACCESS} SELECT user_id, filename, revision, role FROM access`)
    .bind(...identity(user, fileId)).first<Head>();
  if (!file) return errorResponse("File not found", 404);
  if (file.role === "viewer") return errorResponse("You have read-only access to this drive.", 403);
  return file;
}

export function revisionConflict(revision: number) {
  return jsonResponse({
    error: "This file has newer changes. Save a local copy before loading the latest revision.",
    code: "REVISION_CONFLICT",
    revision,
  }, 409);
}

export async function saveRevision(
  env: Env,
  user: UserRecord,
  fileId: string,
  head: Head,
  file: File | null,
  restore: number | null,
): Promise<Response | null> {
  // Uploading can take time. Compare the base revision and re-check edit access
  // *inside* the UPDATE. The archive trigger only fires for a successful edit.
  const advance = (source: StorageSource) => env.DB.prepare(`
    UPDATE user_files SET
      r2_key = src.r2_key, file_size = src.file_size, revision = revision + 1,
      revised_at = datetime('now'), revised_by = ?, restored_from = ?
    FROM (${source.sql}) src
    WHERE user_files.id = ? AND user_files.user_id = ? AND user_files.revision = ?
      AND (user_files.user_id = ? OR EXISTS (
        SELECT 1 FROM drive_members WHERE owner_id = user_files.user_id
        AND email = ? AND role = 'editor'
      ))
  `).bind(
    user.id, restore, ...source.values, fileId, head.user_id, head.revision,
    user.id, user.email?.trim().toLowerCase() ?? "",
  );

  if (restore !== null) {
    if (restore >= head.revision) return errorResponse("Choose an earlier revision.");
    const version = await snapshot(env, user, fileId, restore);
    if (!version) return errorResponse("Revision not found", 404);
    const object = await env.R2.head(version.r2_key);
    if (!object || object.size !== version.file_size) {
      return errorResponse("That revision is unavailable in storage.", 404);
    }
    // A restore reuses the immutable object, even when the drive is full.
    const result = await advance({
      sql: `SELECT r2_key, file_size FROM file_revisions
        WHERE file_id = ? AND user_id = ? AND revision = ? AND r2_key = ?`,
      values: [fileId, head.user_id, restore, version.r2_key],
    }).run();
    if (!result.meta.changes) return changed();
  } else {
    const key = `versions/${head.user_id}/${fileId}/${generateId()}.son`;
    const error = await uploadSon(env, head.user_id, file, key, advance, {
      fileId, revision: head.revision,
    });
    if (error?.status === 409) return changed();
    if (error?.status === 413 && head.role !== "owner") {
      return errorResponse("This revision does not fit in the shared drive. Contact the owner.", 413);
    }
    if (error) return error;
  }

  await collectStorage(env, head.user_id);
  return null;

  async function changed() {
    const latest = await editableHead(env, user, fileId);
    if (latest instanceof Response) return latest;
    if (latest.revision !== head.revision) return revisionConflict(latest.revision);
    return errorResponse("The save expired. Please retry.", 409);
  }
}
