import { errorResponse } from "./types";

// Keep the public fields identical across listings, profiles and detail views.
// Separate aggregates avoid a ratings × likes join for popular songs.
export const SONG_SELECT = `
  SELECT s.id, s.user_id, s.title, s.description, s.year, s.tags, s.hardware,
    s.file_size, s.is_public, s.version, s.parent_song_id, s.play_count,
    s.created_at, s.updated_at, u.display_name AS author_name,
    u.avatar_url AS author_avatar,
    COALESCE((SELECT AVG(score) FROM ratings WHERE song_id = s.id), 0) AS avg_rating,
    (SELECT COUNT(*) FROM ratings WHERE song_id = s.id) AS rating_count,
    (SELECT COUNT(*) FROM likes WHERE song_id = s.id) AS like_count
  FROM songs s LEFT JOIN users u ON u.id = s.user_id
`;

// Produce a whitelist of column/value pairs shared by multipart POST and JSON PATCH.
export function songMetadata(input: unknown, editing = false) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return errorResponse("Expected song metadata");
  }
  const data = input as Record<string, unknown>;
  const fields: Record<string, string | number | null> = {};
  if (!editing || data.title !== undefined) {
    const title = typeof data.title === "string" ? data.title.trim() : "";
    if (!title || title.length > 100 || /\p{Cc}/u.test(title)) {
      return errorResponse("Title must be 1–100 characters on one line");
    }
    fields.title = title;
  }
  if (data.description !== undefined) {
    const value = data.description ?? "";
    if (typeof value !== "string" || value.length > 1000) {
      return errorResponse("Description must be up to 1000 characters");
    }
    fields.description = value.trim() || null;
  }
  if (data.year !== undefined) {
    const year = data.year ?? "";
    if (typeof year !== "string" || (year && !/^\d{4}$/.test(year))) {
      return errorResponse("Year must be a four-digit number");
    }
    fields.year = year || null;
  }
  for (const [key, count, length] of [["tags", 10, 30], ["hardware", 20, 60]] as const) {
    const list = data[key];
    if (list === undefined) continue;
    if (list === null) {
      fields[key] = null;
      continue;
    }
    if (!Array.isArray(list) || list.length > count ||
        list.some((item) => typeof item !== "string" || !item.trim() ||
          item.trim().length > length || /\p{Cc}/u.test(item.trim()))) {
      return errorResponse(`Choose up to ${count} ${key} entries of 1–${length} characters each`);
    }
    fields[key] = JSON.stringify([...new Set(list.map((item) => item.trim()))]);
  }
  if (data.isPublic !== undefined) {
    if (typeof data.isPublic !== "boolean") return errorResponse("isPublic must be a boolean");
    fields.is_public = data.isPublic ? 1 : 0;
  }
  if (!editing && data.parentSongId != null) {
    if (typeof data.parentSongId !== "string" || !data.parentSongId || data.parentSongId.length > 128) {
      return errorResponse("Invalid parent song ID");
    }
    fields.parent_song_id = data.parentSongId;
  }
  if (!Object.keys(fields).length) return errorResponse("No fields to update");
  return fields;
}
