import {
  createToken,
  generateId,
  hasSigningSecret,
  readAuthBody,
  sessionUser,
  throttleKey,
  verifyOtp,
} from "../../lib/auth";
import {
  errorResponse,
  jsonResponse,
  type Env,
  type OtpRecord,
  type UserRecord,
} from "../../lib/types";

const MAX_ATTEMPTS = 5;
const invalidCode = () =>
  errorResponse(
    "That code is invalid or expired. Check your latest email or request a new code.",
  );

export const onRequestPost: PagesFunction<Env> = async ({ env, request }) => {
  if (!hasSigningSecret(env.JWT_SECRET)) {
    return errorResponse("Email sign-in is temporarily unavailable.", 503);
  }
  const body = await readAuthBody(request);
  if (body instanceof Response) return body;
  const { email, code } = body;
  if (!/^[0-9]{6}$/.test(code))
    return errorResponse("Enter the six-digit code.");

  const emailKey = await throttleKey(env.JWT_SECRET, "email", email);
  const otp = await env.DB.prepare(
    `
    SELECT id, code FROM otp_codes
    WHERE email = ? AND used = 0 AND datetime(expires_at) > datetime('now')
    ORDER BY created_at DESC LIMIT 1
  `,
  )
    .bind(emailKey)
    .first<Pick<OtpRecord, "id" | "code">>();
  if (!otp) return invalidCode();
  const matches = await verifyOtp(
    env.JWT_SECRET,
    otp.id,
    emailKey,
    code,
    otp.code,
  );

  // Only the request that atomically claims an active, unexpired challenge
  // can issue a token. A concurrent resend or last failed attempt wins too.
  const claim = await env.DB.prepare(
    `
    UPDATE otp_codes SET attempts = attempts + 1,
      used = CASE WHEN ?1 = 1 OR attempts + 1 >= ?2 THEN 1 ELSE 0 END
    WHERE id = ?3 AND used = 0 AND attempts < ?2 AND datetime(expires_at) > datetime('now')
    RETURNING attempts
  `,
  )
    .bind(matches ? 1 : 0, MAX_ATTEMPTS, otp.id)
    .first<{ attempts: number }>();
  if (!claim) return invalidCode();
  if (!matches) {
    if (claim.attempts >= MAX_ATTEMPTS) {
      return errorResponse(
        "Too many incorrect attempts. Request a new code.",
        429,
      );
    }
    return invalidCode();
  }

  const id = generateId();
  const [, result] = await env.DB.batch<UserRecord>([
    env.DB.prepare(
      `
      INSERT INTO users (id, email, display_name) VALUES (?, ?, ?)
      ON CONFLICT(email) DO NOTHING
    `,
    ).bind(id, email, `Member ${id.slice(0, 8)}`),
    env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(email),
  ]);
  const user = result.results[0];
  if (!user) return errorResponse("Sign-in is temporarily unavailable.", 503);
  const token = await createToken(user, env.JWT_SECRET);
  return jsonResponse({ token, user: sessionUser(user) });
};
