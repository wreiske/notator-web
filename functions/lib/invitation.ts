import type { MemberRole } from "./drives";
import type { UserRecord } from "./types";

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function renderDriveInvitation(
  owner: Pick<UserRecord, "display_name" | "email" | "id">,
  email: string,
  role: MemberRole,
  origin = "https://notator.online",
) {
  // Only deployment configuration chooses the destination. A forwarded link
  // still requires sign-in as the exact address the owner invited.
  const url = new URL("/files", origin);
  if (
    url.protocol !== "https:" &&
    !(
      url.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    )
  ) {
    throw new Error("Invalid invitation URL");
  }
  url.searchParams.set("drive", owner.id);
  const name = owner.display_name?.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  // Free-form profile text could otherwise become clickable in email clients.
  const named =
    name && !/[:/.@\\]/.test(name) && !/^Member [a-f0-9]{8}$/i.test(name);
  const inviter = named ? `${name} (${owner.email})` : owner.email;
  const invitation = `${inviter} invited you to collaborate on songs in a private drive on Notator Online.`;
  const access =
    role === "editor"
      ? "As an editor, you can listen, download songs and save edits to the shared drive."
      : "As a viewer, you can listen to songs and download your own copies.";
  const instructions = `Sign in with ${email}. We’ll email you a one-time code. If you’re new to Notator, signing in creates your free account.`;
  const privacy =
    "People editing a song together see each other’s profile names, or email addresses if no name is set. If you don’t recognize this invitation, you can ignore it.";
  return {
    subject: "Notator Online · You’re invited to collaborate on songs",
    text: `${invitation}\n\n${access}\n\n${instructions}\n\nOpen the shared drive\n${url.href}\n\n${privacy}`,
    html: `<!doctype html>
<html lang="en"><body style="margin:0;background:#edf1f9;color:#17203a;font:16px/1.55 Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#edf1f9"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:540px;background:#fff;border:1px solid #d9dfec;border-radius:12px;overflow:hidden;text-align:left">
  <tr><td style="padding:20px 28px;background:#14203c;color:#fff;font-size:18px;font-weight:bold"><span style="color:#89e9c3;margin-right:8px">&#9835;</span> Notator Online</td></tr>
  <tr><td style="padding:28px">
    <p style="margin:0 0 10px;color:#405fae;font:700 12px/1.4 monospace;letter-spacing:1.3px">PRIVATE DRIVE &nbsp;·&nbsp; ${role === "editor" ? "EDITOR" : "VIEWER"}</p>
    <h1 style="margin:0 0 16px;font-size:26px;line-height:1.2;color:#14203c">You’re invited to collaborate</h1>
    <p style="margin:0 0 16px;overflow-wrap:anywhere">${escapeHtml(invitation)}</p>
    <p style="margin:0 0 20px">${escapeHtml(access)}</p>
    <a href="${escapeHtml(url.href)}" style="display:inline-block;padding:13px 20px;background:#85e4bc;border-radius:6px;color:#11243c;text-decoration:none;font-weight:bold">Open shared drive &rarr;</a>
    <p style="margin:20px 0 0;color:#465779;font-size:14px;overflow-wrap:anywhere">${escapeHtml(instructions)}</p>
  </td></tr>
  <tr><td style="border-top:1px solid #e6eaf3;padding:18px 28px;color:#54627b;font-size:13px">${escapeHtml(privacy)}</td></tr>
</table></td></tr></table></body></html>`,
  };
}
