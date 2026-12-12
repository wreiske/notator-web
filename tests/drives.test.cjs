const test = require("node:test");
const assert = require("node:assert/strict");
const { createEnv } = require("./worker-fixture.cjs");
const routes = require("../functions/api/drives/index.ts");
const { driveRole } = require("../functions/lib/drives.ts");
const { renderDriveInvitation } = require("../functions/lib/invitation.ts");
const { onRequest } = require("../functions/_middleware.ts");
const {
  onRequestPost: requestOtp,
} = require("../functions/api/auth/request-otp.ts");
const {
  onRequestPost: verifyOtp,
} = require("../functions/api/auth/verify-otp.ts");

const owner = {
  id: "studio",
  email: "studio@example.test",
  display_name: "The Studio",
};
const guest = { id: "guest", email: "guest+studio@example.test" };
const outsider = { id: "someone", email: "someone@example.test" };
const invite = { email: guest.email, role: "editor" };

async function setup(t) {
  const env = createEnv();
  t.after(() => env.DB.close());
  await env.DB.prepare("INSERT INTO users(id,email,display_name) VALUES(?,?,?)")
    .bind(owner.id, owner.email, owner.display_name)
    .run();
  const mail = [];
  const fallback = t.mock.method(
    globalThis,
    "fetch",
    async (_url, { body }) => {
      mail.push(Object.fromEntries(body.entries()));
      return new Response("queued");
    },
  );
  env.EMAIL = {
    send: async (message) => {
      mail.push(message);
      return { messageId: "test-message" };
    },
  };
  const call = (method = "Get", body, user = owner) => {
    const request = new Request("https://notator.online/api/drives", {
      method: method.toUpperCase(),
      headers: { "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    return routes["onRequest" + method]({ env, data: { user }, request });
  };
  const list = async (user) => (await call("Get", undefined, user)).json();
  return { env, mail, call, list, fallback };
}

test("drive administration always uses the signed-in owner and validates one address", async (t) => {
  const { call, mail, env } = await setup(t);
  for (const method of ["Get", "Post", "Patch", "Delete"]) {
    assert.equal(
      (await call(method, method === "Get" ? undefined : invite, null)).status,
      401,
    );
  }
  for (const email of [
    owner.email.toUpperCase(),
    77,
    "",
    "a@example.test\r\nBcc: x@example.test",
    "a@b.test,c@d.test",
    "bad@",
    "name <a@b.test>",
  ]) {
    assert.equal((await call("Post", { ...invite, email })).status, 400);
  }
  for (const role of ["owner", "admin", false, {}, null, undefined]) {
    assert.equal((await call("Post", { ...invite, role })).status, 400);
  }
  for (const method of ["Post", "Patch", "Delete"]) {
    assert.equal(
      (await call(method, { ...invite, owner_id: owner.id }, outsider)).status,
      400,
    );
  }
  assert.equal(mail.length, 0);
  assert.equal(await driveRole(env, owner.id, owner), "owner");
  assert.equal(await driveRole(env, owner.id, guest), null);
});

test("drive access follows the verified recipient across first sign-in, never the URL alone", async (t) => {
  const { call, mail, env, fallback, list } = await setup(t);
  env.MAILGUN_API_KEY = "";
  env.MAILGUN_DOMAIN = "";
  const result = await call("Post", {
    ...invite,
    email: " " + guest.email.toUpperCase() + " ",
  });
  assert.equal(result.status, 201);
  assert.equal(
    await env.DB.prepare("SELECT count(*) n FROM users").first("n"),
    1,
  );
  assert.equal(mail[0].from, "welcome@notator.online");
  assert.equal(mail[0].to, guest.email);
  assert.match(mail[0].text, /As an editor/);
  assert.ok(mail[0].html.includes("https://notator.online/files?drive=studio"));
  assert.ok(mail[0].html.includes(owner.display_name));
  assert.ok(mail[0].text.includes(owner.email));
  assert.ok(!mail[0].subject.includes(owner.email));
  const auth = async (handler, path, body, token) => {
    const request = new Request("https://notator.online/api/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        ...(token && { Authorization: "Bearer " + token }),
      },
      body: body && JSON.stringify(body),
    });
    const ctx = { request, env, data: {}, next: () => handler(ctx) };
    return onRequest(ctx);
  };
  assert.equal(
    (await auth(routes.onRequestGet, "drives?drive=studio")).status,
    401,
  );
  assert.equal(
    (await auth(requestOtp, "auth/request-otp", { email: guest.email })).status,
    200,
  );
  const code = mail[1].text.match(/\b\d{6}\b/)[0];
  const { token, user } = await (
    await auth(verifyOtp, "auth/verify-otp", { email: guest.email, code })
  ).json();
  const incoming = await auth(routes.onRequestGet, "drives", undefined, token);
  assert.match(incoming.headers.get("Cache-Control"), /no-store/);
  assert.deepEqual(await incoming.json(), {
    drives: [
      {
        owner_id: owner.id,
        email: owner.email,
        display_name: owner.display_name,
        role: "editor",
      },
    ],
    members: [],
  });
  assert.equal((await list(owner)).members[0].email, guest.email);
  assert.deepEqual(await list(outsider), { drives: [], members: [] });
  assert.equal(await driveRole(env, owner.id, user), "editor");
  assert.equal(await driveRole(env, owner.id, outsider), null);
  assert.equal(fallback.mock.callCount(), 0);
});

test("only the owner may change role or revoke access, with no accidental second invitation", async (t) => {
  const { call, env, mail, list } = await setup(t);
  assert.equal((await call("Post", { ...invite, role: "viewer" })).status, 201);
  assert.equal((await call("Post", invite)).status, 409);
  assert.equal((await call("Patch", invite, outsider)).status, 404);
  assert.equal((await call("Patch", { ...invite, role: "owner" })).status, 400);
  assert.equal(
    (await call("Delete", { email: guest.email }, outsider)).status,
    200,
  );
  assert.equal(await driveRole(env, owner.id, guest), "viewer");
  assert.equal((await call("Patch", invite)).status, 200);
  assert.equal(await driveRole(env, owner.id, guest), "editor");
  for (let i = 0; i < 2; i++)
    assert.equal((await call("Delete", { email: guest.email })).status, 200);
  assert.equal(await driveRole(env, owner.id, guest), null);
  assert.equal((await list(guest)).drives.length, 0);
  assert.equal((await call("Patch", invite)).status, 404);
  assert.equal((await call("Post", invite)).status, 429);
  assert.equal(mail.length, 1);
});

test("failed delivery leaves no access and never sends a duplicate via fallback", async (t) => {
  const { call, env, mail } = await setup(t);
  env.EMAIL.send = async () => {
    throw Error("SMTP failure at " + guest.email);
  };
  const response = await call("Post", invite);
  assert.equal(response.status, 502);
  assert.ok(!(await response.text()).includes(guest.email));
  assert.equal(mail.length, 0);
  assert.equal(await driveRole(env, owner.id, guest), null);
  assert.equal((await call("Post", invite)).status, 429);
  delete env.EMAIL;
  env.MAILGUN_API_KEY = "";
  assert.equal(
    (await call("Post", { ...invite, email: outsider.email })).status,
    503,
  );
  assert.equal(await driveRole(env, owner.id, outsider), null);
});

test("an invitation revoked while the provider is responding can never restore access", async (t) => {
  const { call, env } = await setup(t);
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  env.EMAIL.send = async () => {
    started.resolve();
    return finish.promise;
  };
  const sending = call("Post", invite);
  await started.promise;
  assert.equal(await driveRole(env, owner.id, guest), null);
  assert.equal((await call("Post", invite)).status, 429);
  await call("Delete", { email: guest.email });
  finish.resolve({ messageId: "ok" });
  assert.equal((await sending).status, 409);
  assert.equal(await driveRole(env, owner.id, guest), null);
});

test("the hourly owner cap survives revocation and overlapping sends", async (t) => {
  const { call, env, mail } = await setup(t);
  const responses = await Promise.all(
    Array.from({ length: 21 }, (_, n) =>
      call("Post", { ...invite, email: "artist" + n + "@example.test" }),
    ),
  );
  assert.equal(responses.filter((r) => r.status === 201).length, 20);
  assert.equal(responses.filter((r) => r.status === 429).length, 1);
  assert.equal(mail.length, 20);
  await env.DB.exec(
    "UPDATE drive_invite_attempts SET created_at=created_at-3601",
  );
  assert.equal((await call("Post", invite)).status, 201);
});

test("the single-address delivery cap applies across multiple drive owners", async (t) => {
  const { call, env, mail } = await setup(t);
  for (let n = 0; n < 6; n++) {
    const user = { id: "owner" + n, email: "owner" + n + "@example.test" };
    await env.DB.prepare("INSERT INTO users(id,email) VALUES(?,?)")
      .bind(user.id, user.email)
      .run();
    assert.equal(
      (await call("Post", invite, user)).status,
      n === 5 ? 429 : 201,
    );
  }
  assert.equal(mail.length, 5);
});

test("Mailgun-only environments send private, escaped invitations", async (t) => {
  const { call, env, mail } = await setup(t);
  delete env.EMAIL;
  env.APP_ORIGIN = "https://stage.example.test";
  assert.equal(
    (
      await call(
        "Post",
        { ...invite, role: "viewer" },
        { ...owner, display_name: "<img src=x> & Friends" },
      )
    ).status,
    201,
  );
  assert.equal(mail.length, 1);
  assert.ok(mail[0].html.includes("&lt;img src=x&gt; &amp; Friends"));
  assert.match(mail[0].text, /As a viewer/);
  assert.ok(
    mail[0].text.includes("https://stage.example.test/files?drive=studio"),
  );
  assert.ok(!mail[0].html.includes("<img"));
  const msg = renderDriveInvitation(
    { ...owner, display_name: "https://outside.test" },
    guest.email,
    "editor",
  );
  assert.ok(!msg.text.includes("outside.test"));
  assert.throws(() =>
    renderDriveInvitation(owner, guest.email, "viewer", "javascript:alert(1)"),
  );
});
