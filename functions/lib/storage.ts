import { storageLimit } from "./billing";
import { errorResponse, jsonResponse, type Env, type UserFileRecord } from "./types";

const MAX_SIZE = 20 * 1024 * 1024;
const MAX_METADATA = 32 * 1024;
const HEAP_START = 0x1d40;

// Apply the bound while reading, even for chunked requests. formData() buffers
// the multipart body, so checking the resulting File alone is too late.
export async function readBody<T>(
  request: Request,
  limit: number,
  parse: (body: Response) => Promise<T>,
): Promise<T | Response> {
  const tooLarge = () => errorResponse("Request exceeds the size limit", 413);
  if (Number(request.headers.get("Content-Length")) > limit) return tooLarge();
  if (!request.body) return errorResponse("Request body is required");
  const reader = request.body.getReader();
  let remaining = limit;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) return controller.close();
      remaining -= value.byteLength;
      if (remaining < 0) {
        controller.error(new Error("Request too large"));
        await reader.cancel();
      } else {
        controller.enqueue(value);
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
  try {
    return await parse(new Response(stream, { headers: request.headers }));
  } catch {
    return remaining < 0 ? tooLarge() : errorResponse("Invalid request body");
  }
}

export async function readUpload(request: Request): Promise<FormData | Response> {
  if (!/^multipart\/form-data\s*;/i.test(request.headers.get("Content-Type") ?? "")) {
    return errorResponse("Expected multipart/form-data", 415);
  }
  const form = await readBody(request, MAX_SIZE + 2 * MAX_METADATA, (body) => body.formData());
  if (form instanceof Response) return form;
  for (const key of ["file", "fileId", "metadata", "folder", "revision", "restore"]) {
    if (form.getAll(key).length > 1) return errorResponse(`Duplicate ${key} field`);
  }
  return form;
}

export async function readJson(request: Request): Promise<Record<string, unknown> | Response> {
  const body = await readBody(request, MAX_METADATA, (res) => res.json<unknown>());
  if (body instanceof Response) return body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return errorResponse("Expected a JSON object");
  }
  return body as Record<string, unknown>;
}

// Match the Rust SonImage parser's file magic, minimum size, first heap
// block and big-endian slot bounds without buffering or decoding MIDI events.
function validSonHeader(bytes: ArrayBuffer, size: number): boolean {
  if (size < HEAP_START + 100 || bytes.byteLength < HEAP_START) return false;
  const header = new DataView(bytes);
  if (header.getUint16(0) !== 0x3b9e || header.getUint32(0x400) !== HEAP_START) return false;
  for (let i = 0x404; i < HEAP_START; i += 4) {
    const offset = header.getUint32(i);
    if (offset < HEAP_START || offset >= size) return false;
  }
  return true;
}

function validName(name: string) {
  return name.length <= 255 && /^.+\.son$/i.test(name) && !/[\\/\p{Cc}]/u.test(name);
}

// Legacy library uploads accepted arbitrary content. Verify the stored
// object too, then re-check its live ownership in the publishing INSERT.
export async function librarySource(env: Env, userId: string, fileId: string) {
  const file = await env.DB.prepare(
    "SELECT filename, r2_key, file_size FROM user_files WHERE id = ? AND user_id = ?",
  ).bind(fileId, userId).first<UserFileRecord>();
  if (!file) return errorResponse("File not found", 404);
  if (!validName(file.filename) || !file.file_size || file.file_size > MAX_SIZE) {
    return errorResponse("Choose a valid .SON file up to 20 MB");
  }
  const object = await env.R2.get(file.r2_key, { range: { offset: 0, length: HEAP_START } });
  if (!object) return errorResponse("File not found in storage", 404);
  const header = await object.arrayBuffer();
  if (object.size !== file.file_size || !validSonHeader(header, object.size)) {
    return errorResponse("Invalid .SON file");
  }
  return {
    sql: "SELECT * FROM user_files WHERE id = ? AND user_id = ? AND r2_key = ? AND file_size = ?",
    values: [fileId, userId, file.r2_key, object.size],
  };
}

// Group by object identity, never by file size. This includes pre-migration
// rows and counts a file only once no matter how many versions refer to it.
const USAGE = `
  SELECT COALESCE(SUM(bytes), 0) AS usedBytes FROM (
    SELECT MAX(file_size) AS bytes FROM storage_references
    WHERE user_id = ? GROUP BY r2_key
    UNION ALL
    SELECT file_size FROM storage_pending WHERE user_id = ? AND expires_at > unixepoch()
  )`;

// At capacity a file can still replace the oldest rolling snapshot. Credit
// only a key the next edit is guaranteed to prune and no other row uses.
// Simultaneous saves reserve their full sizes. Only one can advance a given
// revision, and restoring the candidate in between also advances it.
const ROTATION_CREDIT = `COALESCE((
  SELECT h.file_size FROM file_revisions h JOIN user_files f ON f.id = h.file_id
  WHERE f.id = ? AND f.user_id = ? AND f.revision = ?
    AND h.revision > 1 AND h.revision = f.revision - 9
    AND (SELECT COUNT(*) FROM storage_references r
      WHERE r.user_id = f.user_id AND r.r2_key = h.r2_key) = 1
), 0)`;

export async function getStorage(env: Env, userId: string) {
  const [usedBytes, limitBytes] = await Promise.all([
    env.DB.prepare(USAGE).bind(userId, userId).first<number>("usedBytes"),
    storageLimit(env, userId),
  ]);
  return { usedBytes: usedBytes ?? 0, limitBytes };
}

async function removeOrphans(env: Env, userId: string, keys: string[]) {
  await env.R2.delete(keys);
  await env.DB.prepare(`
    DELETE FROM storage_pending WHERE user_id = ? AND expires_at <= unixepoch()
    AND r2_key IN (${keys.map(() => "?").join(",")})
  `).bind(userId, ...keys).run();
}

// A failed R2 delete must not resurrect a revoked share. Keep the tombstone
// and retry on subsequent library activity, including abandoned uploads.
export async function collectStorage(env: Env, userId: string) {
  try {
    const { results } = await env.DB.prepare(`
      SELECT r2_key FROM storage_pending p
      WHERE user_id = ? AND expires_at <= unixepoch()
        AND NOT EXISTS (SELECT 1 FROM storage_references r
          WHERE r.user_id = p.user_id AND r.r2_key = p.r2_key)
      ORDER BY expires_at LIMIT 32
    `).bind(userId).all<{ r2_key: string }>();
    if (results.length) await removeOrphans(env, userId, results.map((row) => row.r2_key));
  } catch {
    console.error("Deferred cleanup of unreferenced song data");
  }
}

export interface StorageSource {
  sql: string;
  values: (string | number)[];
}

/** Reserve atomically in D1, put the object, then publish metadata and
 * release the reservation in one D1 transaction. Nothing can serve the
 * object before the upload completes or attach to an expired reservation. */
export async function uploadSon(
  env: Env,
  userId: string,
  file: File | string | null,
  key: string,
  create: (source: StorageSource) => D1PreparedStatement,
  replacing?: { fileId: string; revision: number },
): Promise<Response | null> {
  if (!file || typeof file === "string" || !validName(file.name)) {
    return errorResponse("A .SON file is required");
  }
  if (file.size > MAX_SIZE) return errorResponse("A song may be up to 20 MB", 413);
  if (!validSonHeader(await file.slice(0, HEAP_START).arrayBuffer(), file.size)) {
    return errorResponse("Invalid .SON file");
  }

  const limit = await storageLimit(env, userId);
  const reservation = await env.DB.prepare(`
    INSERT INTO storage_pending (r2_key, user_id, file_size, expires_at)
    SELECT ?, ?, ?, unixepoch() + 900 WHERE (${USAGE}) + ? <= ? + ${replacing ? ROTATION_CREDIT : "0"}
    RETURNING r2_key
  `).bind(key, userId, file.size, userId, userId, file.size, limit,
    ...(replacing ? [replacing.fileId, userId, replacing.revision] : []),
  ).first();
  if (!reservation) {
    return jsonResponse({
      error: "Storage limit reached. Free up space or upgrade your storage.",
      code: "STORAGE_LIMIT",
      storage: await getStorage(env, userId),
    }, 413);
  }

  let error: Response;
  try {
    await env.R2.put(key, file, { httpMetadata: { contentType: "application/octet-stream" } });
    const [insert] = await env.DB.batch([
      create({
        sql: "SELECT * FROM storage_pending WHERE r2_key = ? AND user_id = ? AND expires_at > unixepoch()",
        values: [key, userId],
      }),
      env.DB.prepare(`
        DELETE FROM storage_pending WHERE r2_key = ?
        AND EXISTS (SELECT 1 FROM storage_references WHERE user_id = ? AND r2_key = ?)
      `).bind(key, userId, key),
    ]);
    if (insert.meta.changes > 0) return null;
    error = errorResponse("Upload expired or the source song changed. Please retry.", 409);
  } catch {
    error = errorResponse("Could not save the song. Please retry.", 503);
  }
  // Recreate the tombstone if an expired reservation was collected before
  // the put completed. Never remove live data after a lost commit response.
  try {
    const stale = await env.DB.prepare(`
      INSERT INTO storage_pending (r2_key, user_id, file_size, expires_at)
      SELECT ?, ?, 0, 0 WHERE NOT EXISTS (
        SELECT 1 FROM storage_references WHERE user_id = ? AND r2_key = ?
      )
      ON CONFLICT(r2_key) DO UPDATE SET expires_at = 0
      RETURNING r2_key
    `).bind(key, userId, userId, key).first();
    // A live reference to our generated key proves the commit succeeded.
    // Report success so retrying the upload cannot create a second copy.
    if (!stale) return null;
    await removeOrphans(env, userId, [key]);
  } catch {
    console.error("Could not release upload reservation");
  }
  return error;
}

export async function downloadSon(env: Env, key: string, name: string) {
  const object = await env.R2.get(key);
  if (!object) return errorResponse("File not found in storage", 404);
  const clean = name.replace(/[\\/"\p{Cc}]/gu, "_");
  const fallback = clean.replace(/[^ -~]|;/g, "_");
  const encoded = encodeURIComponent(clean).replace(/['()*]/g, (c) =>
    "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
  return new Response(object.body, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`,
      "Content-Length": String(object.size),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
