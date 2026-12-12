import {
  generateId,
  generateOtp,
  hasSigningSecret,
  OTP_MINUTES,
  readAuthBody,
  signOtp,
  throttleKey,
} from "../../lib/auth";
import { mailConfigured, sendOtpEmail } from "../../lib/email";
import { errorResponse, jsonResponse, type Env } from "../../lib/types";

const COOLDOWN = 60;
const EMAIL_LIMIT = 5;
const SOURCE_LIMIT = 20;

// Only a rejected request needs a second query to tell the client when all
// limits clear. The reservation below is always authoritative.
async function retrySeconds(env: Env, email: string, source: string) {
  const row = await env.DB.prepare(
    `
    SELECT max(resume_at) - unixepoch('now') AS seconds FROM (
      SELECT unixepoch(max(created_at)) + ${COOLDOWN} AS resume_at
      FROM otp_codes WHERE email = ?1
      UNION ALL
      SELECT unixepoch(min(created_at)) + 3600 FROM otp_codes
      WHERE email = ?1 AND created_at > datetime('now', '-1 hour')
      HAVING count(*) >= ${EMAIL_LIMIT}
      UNION ALL
      SELECT unixepoch(min(created_at)) + 3600 FROM otp_codes
      WHERE source_hash = ?2 AND created_at > datetime('now', '-1 hour')
      HAVING count(*) >= ${SOURCE_LIMIT}
    )
  `,
  )
    .bind(email, source)
    .first<{ seconds: number | null }>();
  return Math.max(1, row?.seconds ?? COOLDOWN);
}

export const onRequestPost: PagesFunction<Env> = async ({ env, request }) => {
  if (!hasSigningSecret(env.JWT_SECRET) || !mailConfigured(env)) {
    return errorResponse("Email sign-in is temporarily unavailable.", 503);
  }
  const body = await readAuthBody(request);
  if (body instanceof Response) return body;
  const { email } = body;
  const id = generateId();
  const code = generateOtp();
  const emailKey = await throttleKey(env.JWT_SECRET, "email", email);
  const source = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const ipKey = await throttleKey(env.JWT_SECRET, "ip", source);
  const digest = await signOtp(env.JWT_SECRET, id, emailKey, code);

  // A single conditional write prevents concurrent sends from passing the
  // same cooldown. Count failed and redeemed requests for both hourly caps.
  // Reserve as used until delivery succeeds, keeping any earlier code valid.
  const [reserved] = await env.DB.batch([
    env.DB.prepare(
      `
      INSERT INTO otp_codes (id, email, source_hash, code, expires_at, used)
      SELECT ?1, ?2, ?3, ?4, datetime('now', ?5), 1
      WHERE NOT EXISTS (
        SELECT 1 FROM otp_codes WHERE email = ?2 AND created_at > datetime('now', '-${COOLDOWN} seconds')
      ) AND (
        SELECT count(*) FROM otp_codes WHERE email = ?2 AND created_at > datetime('now', '-1 hour')
      ) < ${EMAIL_LIMIT} AND (
        SELECT count(*) FROM otp_codes WHERE source_hash = ?3 AND created_at > datetime('now', '-1 hour')
      ) < ${SOURCE_LIMIT}
    `,
    ).bind(id, emailKey, ipKey, digest, `+${OTP_MINUTES} minutes`),
    env.DB.prepare(`
      DELETE FROM otp_codes WHERE id IN (
        SELECT id FROM otp_codes WHERE created_at <= datetime('now', '-1 hour') LIMIT 100
      )
    `),
  ]);
  if (reserved.meta.changes !== 1) {
    const response = errorResponse(
      "Use the latest code sent to you or wait before requesting another.",
      429,
    );
    response.headers.set(
      "Retry-After",
      String(await retrySeconds(env, emailKey, ipKey)),
    );
    return response;
  }
  try {
    await sendOtpEmail(email, code, env);
  } catch {
    // Never include recipient addresses or Mailgun's response body in logs.
    console.error(JSON.stringify({ event: "otp_delivery_failed" }));
    return errorResponse(
      "We couldn't send a code. Try again in a minute.",
      502,
    );
  }
  await env.DB.prepare(
    `
    UPDATE otp_codes SET used = CASE WHEN id = ?1 THEN 0 ELSE 1 END
    WHERE email = ?2 AND (id = ?1 OR used = 0)
  `,
  )
    .bind(id, emailKey)
    .run();
  return jsonResponse({
    success: true,
    message: "Check your email for a six-digit code.",
  });
};
