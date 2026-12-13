import { extractToken, verifyToken } from "./lib/auth";
import { errorResponse, type Env, type UserRecord } from "./lib/types";

function allowedOrigin(origin: string, url: URL): boolean {
  if (origin === url.origin) return true;
  if (
    origin === "https://notator.online" ||
    origin === "https://www.notator.online" ||
    origin === "notator://app"
  )
    return true;
  return (
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
    /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):(3000|8788)$/.test(origin)
  );
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) return context.next();

  const origin = request.headers.get("Origin");
  const preflight = request.method === "OPTIONS";
  let response: Response;
  const allowed = !origin || allowedOrigin(origin, url);

  try {
    if (!allowed) {
      response = errorResponse("Origin not allowed.", 403);
    } else if (preflight) {
      response = new Response(null, { status: 204 });
    } else {
      const token = extractToken(request);
      const payload = token && (await verifyToken(token, env.JWT_SECRET));
      context.data.user = payload
        ? await env.DB.prepare("SELECT * FROM users WHERE id = ?")
            .bind(payload.sub)
            .first<UserRecord>()
        : null;
      response = await context.next();
    }
  } catch {
    // Do not log tokens, private file/share URLs, request bodies or D1 errors.
    console.error(
      JSON.stringify({ event: "api_error", method: request.method }),
    );
    response = errorResponse(
      "This request could not be completed. Please try again.",
      500,
    );
  }

  // An upgraded response owns its WebSocket and must pass through unchanged.
  if (response.status === 101) return response;
  // Some Pages responses have immutable headers. Keep the response streaming.
  const result = new Response(response.body, response);
  const headers = result.headers;
  headers.set("Cache-Control", "private, no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  headers.append("Vary", "Origin");
  if (origin && allowed) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set(
      "Access-Control-Expose-Headers",
      "Content-Disposition, Retry-After, X-File-Revision, X-Drive-Role",
    );
    if (preflight) {
      headers.set(
        "Access-Control-Allow-Methods",
        "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
      );
      headers.set(
        "Access-Control-Allow-Headers",
        "Content-Type, Authorization",
      );
      headers.set("Access-Control-Max-Age", "600");
    }
  }
  return result;
};
