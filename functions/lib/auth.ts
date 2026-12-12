import type { UserRecord, VerifyOtpBody } from "./types";
import { errorResponse } from "./types";

const encoder = new TextEncoder();
const TOKEN_EXPIRY = 30 * 24 * 60 * 60;
const MAX_AUTH_BYTES = 2048;
export const OTP_MINUTES = 5;

interface JwtPayload {
  sub: string;
  iat: number;
  exp: number;
}

function encode(data: Uint8Array): string {
  return btoa(String.fromCharCode(...data))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function decode(str: string): Uint8Array {
  const binary = atob(str.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export function hasSigningSecret(secret: string): boolean {
  return (
    typeof secret === "string" && encoder.encode(secret.trim()).byteLength >= 32
  );
}

async function signingKey(secret: string): Promise<CryptoKey> {
  if (!hasSigningSecret(secret)) throw new Error("Signing secret unavailable");
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function sign(secret: string, text: string): Promise<string> {
  const bytes = await crypto.subtle.sign(
    "HMAC",
    await signingKey(secret),
    encoder.encode(text),
  );
  return encode(new Uint8Array(bytes));
}

async function verify(
  secret: string,
  text: string,
  signature: string,
): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(signature)) return false;
  const bytes = decode(signature);
  if (encode(bytes) !== signature) return false;
  return crypto.subtle.verify(
    "HMAC",
    await signingKey(secret),
    bytes,
    encoder.encode(text),
  );
}

// Old HS256 tokens included the address. Only the user ID is needed to
// resolve the current account, so new tokens omit private profile data.
export async function createToken(
  user: UserRecord,
  secret: string,
): Promise<string> {
  const iat = Math.floor(Date.now() / 1000);
  const header = encode(
    encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })),
  );
  const claims = encode(
    encoder.encode(
      JSON.stringify({ sub: user.id, iat, exp: iat + TOKEN_EXPIRY }),
    ),
  );
  const input = `${header}.${claims}`;
  return `${input}.${await sign(secret, input)}`;
}

export async function verifyToken(
  token: string,
  secret: string,
): Promise<JwtPayload | null> {
  try {
    if (token.length > 2048 || !hasSigningSecret(secret)) return null;
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, claims, signature] = parts;
    if (!(await verify(secret, `${header}.${claims}`, signature))) return null;
    const decoder = new TextDecoder();
    const { alg, typ } = JSON.parse(decoder.decode(decode(header)));
    if (alg !== "HS256" || typ !== "JWT") return null;
    const payload: JwtPayload = JSON.parse(decoder.decode(decode(claims)));
    const { sub, iat, exp } = payload;
    const now = Math.floor(Date.now() / 1000);
    if (
      typeof sub !== "string" ||
      !sub ||
      !Number.isSafeInteger(iat) ||
      !Number.isSafeInteger(exp) ||
      iat > now + 60 ||
      exp <= now ||
      exp <= iat ||
      exp - iat > TOKEN_EXPIRY
    )
      return null;
    return payload;
  } catch {
    return null;
  }
}

export function extractToken(request: Request): string | null {
  return (
    /^Bearer +([^\s]+)$/i.exec(
      request.headers.get("Authorization") ?? "",
    )?.[1] ?? null
  );
}

export function generateId(): string {
  return crypto.randomUUID();
}

export function generateOtp(): string {
  const random = new Uint32Array(1);
  // Reject the partial final million to give each code the same probability.
  do {
    crypto.getRandomValues(random);
  } while (random[0] >= 4_294_000_000);
  return String(random[0] % 1_000_000).padStart(6, "0");
}

// Separate the HMAC inputs for sessions, rate-limit keys and individual codes.
export function throttleKey(
  secret: string,
  kind: "email" | "ip",
  value: string,
) {
  return sign(secret, `login:${kind}:${value}`);
}

export function signOtp(
  secret: string,
  id: string,
  emailKey: string,
  code: string,
) {
  return sign(secret, `login:code:${id}:${emailKey}:${code}`);
}

export function verifyOtp(
  secret: string,
  id: string,
  emailKey: string,
  code: string,
  digest: string,
) {
  return verify(secret, `login:code:${id}:${emailKey}:${code}`, digest);
}

// Accept one address only. Mailgun also accepts lists and formatted "To"
// headers, neither of which belongs in a sign-in request.
export function validAddress(email: string): boolean {
  if (email.length > 254) return false;
  const [local, domain, extra] = email.split("@");
  if (
    extra !== undefined ||
    !domain ||
    !domain.includes(".") ||
    local.length > 64 ||
    !/^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local) ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..")
  )
    return false;
  return domain
    .split(".")
    .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

/** Bound reads even when a streaming request has no Content-Length. */
export async function readAuthBody(
  request: Request,
): Promise<VerifyOtpBody | Response> {
  if (
    request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  ) {
    return errorResponse("Use a JSON request.", 415);
  }
  const reader = request.body?.getReader();
  if (!reader) return errorResponse("Enter your email address.");
  try {
    let size = 0;
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_AUTH_BYTES) {
        await reader.cancel();
        return errorResponse("Sign-in request is too large.", 413);
      }
      text += decoder.decode(value, { stream: true });
    }
    const body = JSON.parse(text + decoder.decode());
    const email =
      typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!validAddress(email))
      return errorResponse("Enter a valid email address.");
    return {
      email,
      code: typeof body.code === "string" ? body.code.trim() : "",
    };
  } catch {
    return errorResponse("Invalid sign-in request.");
  }
}

export function sessionUser(user: UserRecord) {
  const { id, email, display_name, bio, avatar_url, created_at } = user;
  return { id, email, display_name, bio, avatar_url, created_at };
}
