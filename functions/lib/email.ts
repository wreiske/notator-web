import type { Env } from "./types";
import { OTP_MINUTES } from "./auth";

export function mailConfigured(env: Env) {
  return (
    !!env.EMAIL ||
    (!!env.MAILGUN_API_KEY?.trim() &&
      /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(env.MAILGUN_DOMAIN ?? ""))
  );
}

export async function sendEmail(
  email: string,
  message: { subject: string; text: string; html: string },
  env: Env,
): Promise<void> {
  if (!mailConfigured(env)) throw new Error("Email service unavailable");
  if (env.EMAIL) {
    // A timeout may mean the provider already queued the message. Never retry
    // it through another provider and risk delivering two different codes.
    const result = await env.EMAIL.send({
      from: "welcome@notator.online",
      to: email,
      ...message,
    });
    if (!result?.messageId) throw new Error("Email delivery failed");
    return;
  }
  const domain = env.MAILGUN_DOMAIN;
  const form = new FormData();
  form.set("from", `Notator Online <noreply@${domain}>`);
  form.set("to", email);
  form.set("subject", message.subject);
  form.set("text", message.text);
  form.set("html", message.html);
  const response = await fetch(
    `https://api.mailgun.net/v3/${domain}/messages`,
    {
      method: "POST",
      headers: { Authorization: `Basic ${btoa(`api:${env.MAILGUN_API_KEY}`)}` },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      body: form,
    },
  );
  await response.body?.cancel();
  if (!response.ok) throw new Error("Email delivery failed");
}

export function sendOtpEmail(email: string, code: string, env: Env) {
  return sendEmail(
    email,
    {
      subject: "Your Notator sign-in code",
      text: `Your Notator sign-in code is ${code}. It expires in ${OTP_MINUTES} minutes. Do not share this code. If you didn't request it, ignore this email.`,
      html: `
    <div style="font:16px/1.5 system-ui,sans-serif;max-width:440px;margin:auto;color:#13213a;padding:24px">
      <h1 style="font-size:20px;margin:0">Notator Online</h1>
      <p>Use this code to sign in to Notator.</p>
      <p style="background:#edf3ff;color:#183e92;padding:18px;font:700 32px monospace;letter-spacing:6px;text-align:center">${code}</p>
      <p>Your code expires in ${OTP_MINUTES} minutes. Do not share it with anyone.</p>
      <p style="color:#52637b;font-size:14px">If you didn't request this code, you can ignore this email.</p>
    </div>`,
    },
    env,
  );
}
