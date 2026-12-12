import { generateId } from "../../lib/auth";
import { SONG_SELECT, songMetadata } from "../../lib/songs";
import { librarySource, readUpload, uploadSon, type StorageSource } from "../../lib/storage";
import { errorResponse, jsonResponse, type Env, type UserRecord } from "../../lib/types";

function positiveInteger(value: string | null, fallback: number, max: number) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : fallback;
}

export const onRequestGet: PagesFunction<Env> = async ({ env, request, data }) => {
  const query = new URL(request.url).searchParams;
  const page = positiveInteger(query.get("page"), 1, 1_000_000);
  const limit = positiveInteger(query.get("limit"), 20, 50);
  const tag = query.get("tag")?.trim();
  const search = query.get("q")?.trim();
  const params: string[] = [];
  let where = "WHERE s.is_public = 1";
  if (query.get("mine") === "1") {
    const user = data.user as UserRecord | null;
    if (!user) return errorResponse("Authentication required", 401);
    where = "WHERE s.user_id = ?";
    params.push(user.id);
  }
  if (tag) {
    where += ` AND EXISTS (SELECT 1 FROM json_each(
      CASE WHEN json_valid(s.tags) THEN s.tags ELSE '[]' END
    ) WHERE lower(value) = lower(?))`;
    params.push(tag);
  }
  if (search) {
    if (search.length > 256) return errorResponse("Search must be up to 256 characters");
    // Literal substring match, including '%' and '_' in artist or hardware names.
    where += ` AND instr(lower(s.title || ' ' || COALESCE(s.description, '') || ' ' ||
      COALESCE(s.year, '') || ' ' || COALESCE(s.hardware, '') || ' ' ||
      COALESCE(s.tags, '') || ' ' || COALESCE(u.display_name, '')), lower(?)) > 0`;
    params.push(search);
  }

  let order = "s.created_at DESC, s.id DESC";
  switch (query.get("sort")) {
    case "top-rated": order = "avg_rating DESC, " + order; break;
    case "most-liked": order = "like_count DESC, " + order; break;
    case "most-played": order = "s.play_count DESC, " + order; break;
  }
  const [list, count] = await env.DB.batch<Record<string, unknown>>([
    env.DB.prepare(`${SONG_SELECT} ${where} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .bind(...params, limit, (page - 1) * limit),
    env.DB.prepare(`SELECT COUNT(*) AS total FROM songs s
      LEFT JOIN users u ON u.id = s.user_id ${where}`).bind(...params),
  ]);
  const total = Number(count.results[0].total);
  return jsonResponse({
    songs: list.results,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
};

export const onRequestPost: PagesFunction<Env> = async ({ env, request, data }) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);
  const form = await readUpload(request);
  if (form instanceof Response) return form;
  const file = form.get("file");
  const fileId = form.get("fileId");
  if ((file === null) === (fileId === null)) {
    return errorResponse("Provide either a .SON file or a library file ID");
  }
  const json = form.get("metadata");
  if (typeof json !== "string" || json.length > 32 * 1024) {
    return errorResponse("Missing or oversized song metadata");
  }
  let input: unknown;
  try {
    input = JSON.parse(json);
  } catch {
    return errorResponse("Invalid metadata JSON");
  }
  const fields = songMetadata(input);
  if (fields instanceof Response) return fields;

  const id = generateId();
  const parent = fields.parent_song_id ?? null;
  if (parent && !await env.DB.prepare("SELECT 1 FROM songs WHERE id = ? AND user_id = ?")
    .bind(parent, user.id).first()) {
    return errorResponse("Parent song not found", 404);
  }
  // Re-check both references in the INSERT. Concurrent deletion of either
  // source must fail cleanly, without reattaching an unreferenced R2 key.
  const create = (source: StorageSource) => env.DB.prepare(`
    INSERT INTO songs (id, user_id, title, description, year, tags, hardware,
      r2_key, file_size, is_public, version, parent_song_id)
    SELECT ?, src.user_id, ?, ?, ?, ?, ?, src.r2_key, src.file_size, ?,
      COALESCE(parent.version + 1, 1), parent.id
    FROM (${source.sql}) src
    LEFT JOIN songs parent ON parent.id = ? AND parent.user_id = src.user_id
    WHERE ? IS NULL OR parent.id IS NOT NULL
  `).bind(
    id, fields.title, fields.description ?? null, fields.year ?? null,
    fields.tags ?? null, fields.hardware ?? null, fields.is_public ?? 1,
    ...source.values, parent, parent,
  );

  if (fileId !== null) {
    if (typeof fileId !== "string" || !fileId || fileId.length > 128) {
      return errorResponse("Invalid library file ID");
    }
    const source = await librarySource(env, user.id, fileId);
    if (source instanceof Response) return source;
    const result = await create(source).run();
    if (!result.meta.changes) return errorResponse("Source no longer available", 404);
  } else {
    const error = await uploadSon(env, user.id, file, `songs/${user.id}/${id}.son`, create);
    if (error) return error;
  }

  const song = await env.DB.prepare(`${SONG_SELECT} WHERE s.id = ?`).bind(id).first();
  return jsonResponse({ song }, 201);
};
