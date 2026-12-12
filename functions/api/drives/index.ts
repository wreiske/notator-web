import { generateId, throttleKey, validAddress } from "../../lib/auth";
import { mailConfigured, sendEmail } from "../../lib/email";
import { renderDriveInvitation } from "../../lib/invitation";
import { readJson } from "../../lib/storage";
import {
  errorResponse,
  jsonResponse,
  type Env,
  type UserRecord,
} from "../../lib/types";

type Context = EventContext<Env, string, Record<string, unknown>>;

export const onRequestGet: PagesFunction<Env> = async ({ data, env }) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Sign in to view your drives.", 401);
  // Only the owner sees their guest list. Do not reveal whether invited
  // recipients have already signed up.
  const [incoming, outgoing] = await env.DB.batch([
    env.DB.prepare(
      `
      SELECT m.owner_id, u.display_name, u.email, m.role
      FROM drive_members m JOIN users u ON u.id = m.owner_id
      WHERE m.email = ? ORDER BY m.created_at DESC, m.owner_id
    `,
    ).bind(user.email.trim().toLowerCase()),
    env.DB.prepare(
      `
      SELECT email, role, created_at FROM drive_members
      WHERE owner_id = ? ORDER BY created_at DESC, email
    `,
    ).bind(user.id),
  ]);
  return jsonResponse({ drives: incoming.results, members: outgoing.results });
};

async function memberInput({ data, request }: Context) {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Sign in to manage your drive.", 401);
  const body = await readJson(request);
  if (body instanceof Response) return body;
  // Derive ownership from the session. No drive selected by URL or body can
  // be used to manage a different user's invitations.
  if (Object.keys(body).some((field) => !["email", "role"].includes(field)))
    return errorResponse("Unexpected invitation details.");
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!validAddress(email))
    return errorResponse("Enter one valid email address.");
  if (email === user.email.trim().toLowerCase())
    return errorResponse("You already own this drive.");
  return { user, email, role: body.role };
}

function recipientKey(env: Env, email: string) {
  return throttleKey(env.JWT_SECRET, "email", "drive:" + email);
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const input = await memberInput(context);
  if (input instanceof Response) return input;
  const { user, email, role } = input;
  if (role !== "viewer" && role !== "editor")
    return errorResponse("Choose Viewer or Editor.");
  const { env } = context;
  if (!mailConfigured(env))
    return errorResponse("Invitations are temporarily unavailable.", 503);

  const id = generateId();
  const recipient = await recipientKey(env, email);
  // Reserve one send per owner/address pair per minute, up to 20 per
  // owner and five per recipient in a rolling hour. Count failures too.
  const [reserved] = await env.DB.batch([
    env.DB.prepare(
      `
      INSERT INTO drive_invite_attempts(id, owner_id, recipient_hash)
      SELECT ?1, ?2, ?3
      WHERE NOT EXISTS (
        SELECT 1 FROM drive_members WHERE owner_id = ?2 AND email = ?4
      ) AND NOT EXISTS (
        SELECT 1 FROM drive_invite_attempts
        WHERE owner_id = ?2 AND recipient_hash = ?3 AND created_at > unixepoch() - 60
      ) AND (
        SELECT count(*) FROM drive_invite_attempts
        WHERE owner_id = ?2 AND created_at > unixepoch() - 3600
      ) < 20 AND (
        SELECT count(*) FROM drive_invite_attempts
        WHERE recipient_hash = ?3 AND created_at > unixepoch() - 3600
      ) < 5
    `,
    ).bind(id, user.id, recipient, email),
    env.DB.prepare(`
      DELETE FROM drive_invite_attempts WHERE id IN (
        SELECT id FROM drive_invite_attempts WHERE created_at <= unixepoch() - 3600 LIMIT 100
      )
    `),
  ]);
  if (!reserved.meta.changes) {
    const exists = await env.DB.prepare(
      "SELECT 1 FROM drive_members WHERE owner_id = ? AND email = ?",
    )
      .bind(user.id, email)
      .first();
    return exists
      ? errorResponse(
          "This address already has access. Change their role in the list below.",
          409,
        )
      : errorResponse(
          "Too many invitations. Please wait before trying again.",
          429,
        );
  }
  try {
    const message = renderDriveInvitation(user, email, role, env.APP_ORIGIN);
    await sendEmail(email, message, env);
  } catch {
    return errorResponse(
      "We couldn't send the invitation. No access granted. Please try again later.",
      502,
    );
  }

  // No access is granted if mail fails or the owner cancels during delivery.
  // A very late provider response must not override a subsequent invitation.
  const result = await env.DB.prepare(
    `
    INSERT INTO drive_members(owner_id, email, role)
    SELECT owner_id, ?, ? FROM drive_invite_attempts
    WHERE id = ? AND cancelled = 0 AND created_at > unixepoch() - 60
    ON CONFLICT(owner_id, email) DO NOTHING
  `,
  )
    .bind(email, role, id)
    .run();
  if (!result.meta.changes)
    return errorResponse("The invitation was cancelled or expired.", 409);
  return jsonResponse({ email, role }, 201);
};

export const onRequestPatch: PagesFunction<Env> = async (context) => {
  const input = await memberInput(context);
  if (input instanceof Response) return input;
  const { user, email, role } = input;
  if (role !== "viewer" && role !== "editor")
    return errorResponse("Choose Viewer or Editor.");
  const update = await context.env.DB.prepare(
    "UPDATE drive_members SET role = ? WHERE owner_id = ? AND email = ?",
  )
    .bind(role, user.id, email)
    .run();
  if (!update.meta.changes)
    return errorResponse("This person no longer has access.", 404);
  return jsonResponse({ email, role });
};

export const onRequestDelete: PagesFunction<Env> = async (context) => {
  const input = await memberInput(context);
  if (input instanceof Response) return input;
  const { user, email } = input;
  const { env } = context;
  await env.DB.batch([
    env.DB.prepare(
      `
      UPDATE drive_invite_attempts SET cancelled = 1
      WHERE owner_id = ? AND recipient_hash = ?
    `,
    ).bind(user.id, await recipientKey(env, email)),
    env.DB.prepare(
      "DELETE FROM drive_members WHERE owner_id = ? AND email = ?",
    ).bind(user.id, email),
  ]);
  return jsonResponse({ success: true });
};
