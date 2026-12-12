const test = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { createEnv } = require("./worker-fixture.cjs");
const { onRequest } = require("../functions/_middleware.ts");
const { onRequestPost: requestOtp } = require("../functions/api/auth/request-otp.ts");
const { onRequestPost: verifyOtp } = require("../functions/api/auth/verify-otp.ts");
const { onRequestGet: session } = require("../functions/api/auth/session.ts");

const email = "musician+private@example.test";

function setup(t) {
  const env = createEnv();
  t.after(() => env.DB.close());
  const mail = [];
  const delivery = t.mock.method(globalThis, "fetch", async (url, { body }) => {
    assert.equal(url, "https://api.mailgun.net/v3/example.test/messages");
    const code = body.get("text").match(/\b\d{6}\b/)[0];
    assert.ok(body.get("html").includes(code));
    assert.ok(!body.get("subject").includes(code));
    mail.push({ to: body.get("to"), code });
    return new Response("queued");
  });
  function call(handler, body, headers = {}, method = body ? "POST" : "GET") {
    const path = handler === session ? "session" : handler === requestOtp ? "request-otp" : "verify-otp";
    const request = new Request(`https://notator.online/api/auth/${path}`, {
      method, body: body && JSON.stringify(body),
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "192.0.2.10", ...headers },
    });
    const context = { request, env, data: {}, next: () => handler(context) };
    return onRequest(context);
  }
  return {
    env, call, mail, delivery,
    send: (to = email, headers) => call(requestOtp, { email: to }, headers),
    verify: (code, to = email) => call(verifyOtp, { email: to, code }),
    who: token => call(session, null, { Authorization: `Bearer ${token}` }),
    age: () => env.DB.exec("UPDATE otp_codes SET created_at = datetime(created_at, '-61 seconds')"),
  };
}

test("concurrent OTP requests and verification yield one delivery and one private account", async t => {
  const { env, mail, send, verify, who, age } = setup(t);
  const requests = await Promise.all([send(), send(`  ${email.toUpperCase()}  `)]);
  assert.deepEqual(requests.map(r => r.status).sort(), [200, 429]);
  const cooldown = Number(requests.find(r => r.status === 429).headers.get("Retry-After"));
  assert.ok(cooldown > 0 && cooldown <= 60);
  assert.equal(mail.length, 1);
  assert.equal(mail[0].to, email);
  assert.equal(await env.DB.prepare("SELECT count(*) AS n FROM users").first("n"), 0);
  const stored = await env.DB.prepare("SELECT * FROM otp_codes").first();
  assert.notEqual(stored.email, email);
  assert.notEqual(stored.source_hash, "192.0.2.10");
  assert.notEqual(stored.code, mail[0].code);
  assert.ok(!JSON.stringify(await requests.find(r => r.ok).json()).includes(mail[0].code));

  const results = await Promise.all([verify(mail[0].code), verify(mail[0].code)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
  const success = results.find(r => r.ok);
  assert.match(success.headers.get("Cache-Control"), /no-store/);
  const { user, token } = await success.json();
  assert.equal(user.email, email);
  assert.ok(!user.display_name.includes("musician"));
  assert.ok(!Buffer.from(token.split(".")[1], "base64url").toString().includes(email));
  assert.deepEqual(await (await who(token)).json(), { user });
  assert.equal((await verify(mail[0].code)).status, 400);
  assert.equal((await send()).status, 429, "redemption must not bypass the cooldown");

  await age();
  await env.DB.exec("UPDATE users SET display_name = 'Aria'");
  assert.equal((await send()).status, 200);
  const repeat = await (await verify(mail[1].code, email.toUpperCase())).json();
  assert.equal(repeat.user.id, user.id);
  assert.equal(repeat.user.display_name, "Aria");
  assert.equal(await env.DB.prepare("SELECT count(*) AS n FROM users").first("n"), 1);
  await env.DB.exec("DELETE FROM users");
  assert.equal((await who(token)).status, 401);
});

test("a resend supersedes the earlier challenge and expiry uses UTC seconds", async t => {
  const { env, mail, send, verify, age } = setup(t);
  await send();
  await age();
  await send();
  assert.equal(mail.length, 2);
  assert.equal(await env.DB.prepare("SELECT count(*) n FROM otp_codes WHERE used = 0").first("n"), 1);
  if (mail[0].code !== mail[1].code) assert.equal((await verify(mail[0].code)).status, 400);
  await env.DB.exec("UPDATE otp_codes SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 second')");
  assert.equal((await verify(mail[1].code)).status, 400);
});

test("the attempt cap holds under concurrent submissions, including the correct code afterward", async t => {
  const { env, mail, send, verify } = setup(t);
  await send();
  const code = mail[0].code;
  const wrong = code === "000000" ? "000001" : "000000";
  const replies = await Promise.all(Array.from({ length: 8 }, () => verify(wrong)));
  assert.ok(replies.every(reply => !reply.ok));
  assert.ok(replies.some(reply => reply.status === 429));
  assert.deepEqual(await env.DB.prepare("SELECT attempts, used FROM otp_codes").first(), { attempts: 5, used: 1 });
  assert.equal((await verify(code)).status, 400);
});

test("rolling limits throttle email and source independently", async t => {
  const { send, age, mail } = setup(t);
  for (let i = 0; i < 5; i++) {
    assert.equal((await send()).status, 200);
    await age();
  }
  const perEmail = await send(email, { "CF-Connecting-IP": "192.0.2.12" });
  assert.equal(perEmail.status, 429);
  assert.ok(Number(perEmail.headers.get("Retry-After")) > 3000);
  for (let i = 0; i < 15; i++) assert.equal((await send(`unique${i}@example.test`)).status, 200);
  const perSource = await send("more@example.test");
  assert.equal(perSource.status, 429);
  assert.ok(Number(perSource.headers.get("Retry-After")) > 3000);
  assert.equal(mail.length, 20);
  assert.equal((await send("more@example.test", { "CF-Connecting-IP": "192.0.2.12" })).status, 200);
});

test("invalid input and missing secrets never trigger a delivery", async t => {
  const { env, call, send, verify, delivery } = setup(t);
  for (const address of [23, {}, "invalid", "a@b.test,x@y.test", "a\r\n@b.test", "a..b@c.test"]) {
    assert.equal((await send(address)).status, 400);
  }
  assert.equal((await call(requestOtp, { email }, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await send("x".repeat(4096))).status, 413);
  for (const code of [null, 123456, "12abc3", "12345"]) assert.equal((await verify(code)).status, 400);
  env.JWT_SECRET = "";
  assert.equal((await send()).status, 503);
  assert.equal((await verify("123456")).status, 503);
  env.JWT_SECRET = crypto.randomUUID();
  env.MAILGUN_API_KEY = "";
  assert.equal((await send()).status, 503);
  assert.equal(delivery.mock.callCount(), 0);
});

test("a failed resend never activates its code or revokes the last delivered one", async t => {
  const { send, verify, mail, age, delivery } = setup(t);
  await send();
  await age();
  const logger = t.mock.method(console, "error", () => {});
  delivery.mock.mockImplementation(() => new Response(email, { status: 400 }));
  const result = await send();
  assert.equal(result.status, 502);
  assert.ok(!(await result.text()).includes(email));
  assert.ok(!JSON.stringify(logger.mock.calls.map(call => call.arguments)).includes(email));
  assert.equal((await verify(mail[0].code)).status, 200);
});

test("existing HS256 sessions remain valid, expired, invalid and unsigned sessions do not", async t => {
  const { env, who } = setup(t);
  await env.DB.prepare("INSERT INTO users (id,email) VALUES ('existing', ?)").bind(email).run();
  const now = Math.floor(Date.now() / 1000);
  function token(exp, alg = "HS256") {
    const b64 = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
    const input = b64({ alg, typ: "JWT" }) + "." + b64({ sub: "existing", email, iat: now - 60, exp });
    return input + "." + createHmac("sha256", env.JWT_SECRET).update(input).digest("base64url");
  }
  assert.equal((await who(token(now + 60))).status, 200);
  for (const invalid of [token(now), token(undefined), token(now + 60, "none"), "a.b.", "invalid"]) {
    assert.equal((await who(invalid)).status, 401);
  }
});

test("middleware permits trusted origins and protects errors and private responses", async t => {
  const { call, delivery } = setup(t);
  for (const origin of ["notator://app", "https://notator.online"]) {
    const response = await call(session, null, { Origin: origin }, "OPTIONS");
    assert.equal(response.status, 204);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), origin);
    assert.match(response.headers.get("Access-Control-Expose-Headers"), /Content-Disposition/);
    assert.match(response.headers.get("Vary"), /Origin/);
  }
  const blocked = await call(requestOtp, { email }, { Origin: "https://outside.test" });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal(delivery.mock.callCount(), 0);
  t.mock.method(console, "error", () => {});
  const failure = await call(() => { throw new Error(email); }, null);
  assert.equal(failure.status, 500);
  assert.ok(!(await failure.text()).includes(email));
  assert.match(failure.headers.get("Cache-Control"), /no-store/);
});
