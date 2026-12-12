const test = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { createEnv } = require("./worker-fixture.cjs");
const billing = require("../functions/api/billing/index.ts");
const webhook = require("../functions/api/billing/webhook.ts").onRequestPost;
const { storageLimit } = require("../functions/lib/billing.ts");
const MB = 1024 * 1024;
const user = { id: "first", email: "first@example.test" };
async function setup(t) {
  const env = createEnv();
  t.after(() => env.DB.close());
  await env.DB.prepare("INSERT INTO users(id,email) VALUES(?, ?)")
    .bind(user.id, user.email)
    .run();
  const ctx = {
    env,
    data: { user },
    request: new Request("https://notator.online/api/billing", {
      method: "POST",
    }),
  };
  return ctx;
}
test("storage defaults to 20 MB and requires server configuration to upgrade", async (t) => {
  const ctx = await setup(t);
  assert.equal(await storageLimit(ctx.env, user.id), 20 * MB);
  assert.equal((await billing.onRequestPost(ctx)).status, 503);
  assert.equal((await billing.onRequestPost({ ...ctx, data: {} })).status, 401);
  assert.equal(
    (await (await billing.onRequestGet(ctx)).json()).available,
    false,
  );
});

test("Checkout, verified renewal and cancellation use current Stripe state, never redirect parameters", async (t) => {
  const ctx = await setup(t);
  const { env } = ctx;
  Object.assign(env, {
    STRIPE_SECRET_KEY: "sk_test_local",
    STRIPE_PRICE_ID: "price_library",
    STRIPE_WEBHOOK_SECRET: "whsec_local",
    UPGRADED_STORAGE_MB: "512",
  });
  const calls = [];
  let data = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    calls.push({
      pathname,
      searchParams,
      body: new URLSearchParams(init.body),
      headers: new Headers(init.headers),
    });
    if (pathname === "/v1/customers") return Response.json({ id: "cus_local" });
    if (pathname === "/v1/checkout/sessions")
      return Response.json({ url: "https://checkout.stripe.com/test" });
    if (pathname === "/v1/billing_portal/sessions")
      return Response.json({ url: "https://billing.stripe.com/test" });
    if (pathname === "/v1/subscriptions")
      return Response.json({ object: "list", data, has_more: false });
    throw Error("Unexpected path " + pathname);
  });
  const checkout = await billing.onRequestPost(ctx);
  assert.equal(
    checkout.status,
    200,
    JSON.stringify(calls.map((c) => c.pathname)),
  );
  assert.equal((await checkout.json()).url, "https://checkout.stripe.com/test");
  const item = calls.at(-1);
  assert.equal(item.body.get("line_items[0][price]"), "price_library");
  assert.equal(
    item.body.get("subscription_data[metadata][notator_user_id]"),
    "first",
  );
  await billing.onRequestPost(ctx);
  assert.equal(
    calls.at(-1).headers.get("idempotency-key"),
    item.headers.get("idempotency-key"),
  );
  assert.equal(await storageLimit(env, user.id), 20 * MB);
  const notify = async (
    invalid = false,
    type = "customer.subscription.updated",
  ) => {
    const body = JSON.stringify({
      id: "evt_local",
      object: "event",
      type,
      data: { object: { customer: "cus_local", status: "active" } },
    });
    const now = Math.floor(Date.now() / 1000);
    const v1 = createHmac(
      "sha256",
      invalid ? "wrong" : env.STRIPE_WEBHOOK_SECRET,
    )
      .update(now + "." + body)
      .digest("hex");
    return webhook({
      env,
      request: new Request("https://notator.online/api/billing/webhook", {
        method: "POST",
        body,
        headers: {
          "Stripe-Signature": "t=" + now + ",v1=" + v1,
        },
      }),
    });
  };
  data = [
    {
      metadata: { notator_user_id: user.id },
      status: "active",
      items: {
        data: [
          {
            price: { id: "price_wrong" },
            current_period_end: Math.floor(Date.now() / 1000) + 86400,
          },
        ],
      },
    },
  ];
  assert.equal((await notify(true)).status, 400);
  assert.equal((await notify()).status, 200);
  assert.equal(await storageLimit(env, user.id), 20 * MB);
  assert.equal(
    (await (await billing.onRequestPost(ctx)).json()).url,
    "https://billing.stripe.com/test",
  );
  data[0].items.data[0].price.id = "price_library";
  assert.equal((await notify()).status, 200);
  assert.equal(await storageLimit(env, user.id), 512 * MB);
  env.STRIPE_PRICE_ID = "price_next";
  env.STRIPE_LEGACY_PRICE_IDS = "price_first, price_library";
  assert.equal((await notify()).status, 200);
  assert.equal(await storageLimit(env, user.id), 512 * MB);
  assert.equal(await storageLimit(env, "other"), 20 * MB);
  assert.equal(
    (await (await billing.onRequestPost(ctx)).json()).url,
    "https://billing.stripe.com/test",
  );
  data[0].status = "canceled";
  await notify(false, "customer.subscription.deleted");
  await notify(); // Delayed duplicate of an older event
  assert.equal(await storageLimit(env, user.id), 20 * MB);
});
