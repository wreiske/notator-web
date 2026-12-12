import { generateId } from "../../../lib/auth";
import { readJson } from "../../../lib/storage";
import { errorResponse, jsonResponse, type Env, type UserRecord } from "../../../lib/types";

export const onRequestPost: PagesFunction<Env> = async ({ env, params, request, data }) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Authentication required", 401);
  // Older clients send an empty POST to toggle. Current clients specify a
  // desired state so retrying a revocation can never create another link.
  let shared: number | null = null;
  if (request.body) {
    const body = await readJson(request);
    if (body instanceof Response) return body;
    if (typeof body.shared !== "boolean") return errorResponse("Expected a sharing preference");
    shared = Number(body.shared);
  }
  const file = await env.DB.prepare(`
    UPDATE user_files SET
      is_shared = COALESCE(?1, 1 - is_shared),
      share_token = CASE
        WHEN COALESCE(?1, 1 - is_shared) = 0 THEN NULL
        WHEN is_shared = 1 AND share_token IS NOT NULL THEN share_token
        ELSE ?2 END
    WHERE id = ?3 AND user_id = ?4 RETURNING share_token
  `).bind(shared, generateId(), params.id, user.id).first<{ share_token: string | null }>();
  if (!file) return errorResponse("File not found", 404);
  if (!file.share_token) return jsonResponse({ shared: false });

  const url = new URL("/shared", env.APP_ORIGIN || request.url);
  url.searchParams.set("token", file.share_token);
  return jsonResponse({ shared: true, shareUrl: url.href, token: file.share_token });
};
