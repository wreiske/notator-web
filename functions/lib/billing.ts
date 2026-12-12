import Stripe from "stripe";
import type { Env, UserRecord } from "./types";

const MB = 1024 * 1024;
const FREE = 20 * MB;

export function plan(env: Env) {
  const amount = Number(env.UPGRADED_STORAGE_MB ?? 200);
  const limit =
    Number.isSafeInteger(amount * MB) && Number.isInteger(amount) && amount > 20
      ? amount * MB
      : 0;
  const available = !!(
    limit &&
    env.STRIPE_SECRET_KEY &&
    env.STRIPE_WEBHOOK_SECRET &&
    env.STRIPE_PRICE_ID?.startsWith("price_")
  );
  return { available, limit, price: env.STRIPE_PRICE_ID };
}

export function stripeClient(env: Env) {
  return new Stripe(env.STRIPE_SECRET_KEY!, {
    httpClient: Stripe.createFetchHttpClient(),
    maxNetworkRetries: 1,
    timeout: 8000,
    telemetry: false,
  });
}

interface Account {
  user_id: string;
  customer_id: string;
  status: string;
  valid_until: number;
  revision: number;
  checkout_key: string | null;
}

export async function account(env: Env, userId: string) {
  return env.DB.prepare("SELECT * FROM billing_customers WHERE user_id = ?")
    .bind(userId)
    .first<Account>();
}

export function entitled(record: Account | null) {
  return (
    !!record &&
    ["active", "trialing"].includes(record.status) &&
    record.valid_until > Date.now() / 1000
  );
}

export async function storageLimit(env: Env, userId: string) {
  return entitled(await account(env, userId)) ? plan(env).limit || FREE : FREE;
}

// Renewals, delayed delivery and duplicate notifications all use Stripe's
// current state. A slower read cannot overwrite a newer local revision.
export async function syncCustomer(
  env: Env,
  stripe: Stripe,
  customer: string,
): Promise<Account | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const record = await env.DB.prepare(
      "SELECT * FROM billing_customers WHERE customer_id = ?",
    )
      .bind(customer)
      .first<Account>();
    if (!record) return null;
    const subscriptions = await stripe.subscriptions.list({
      customer,
      status: "all",
      limit: 100,
    });
    let status = "none";
    let end = 0;
    const prices = new Set([
      env.STRIPE_PRICE_ID,
      ...(env.STRIPE_LEGACY_PRICE_IDS ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    ]);
    for (const sub of subscriptions.data) {
      if (sub.metadata.notator_user_id !== record.user_id) continue;
      if (["canceled", "incomplete_expired"].includes(sub.status)) continue;
      // Keep the portal available for an existing subscriber even if the
      // operator retired their price. Never start a second subscription.
      if (status === "none") status = sub.status;
      const item = sub.items.data.find((i) => prices.has(i.price.id));
      if (!item) continue;
      if (
        ["active", "trialing"].includes(sub.status) &&
        item.current_period_end > end
      ) {
        end = item.current_period_end;
        status = sub.status;
      }
    }
    const updated = await env.DB.prepare(
      `UPDATE billing_customers SET status = ?, valid_until = ?, revision = revision + 1,
      checkout_key = CASE WHEN ? = 'none' THEN checkout_key ELSE NULL END
      WHERE customer_id = ? AND revision = ? RETURNING *`,
    )
      .bind(status, end, status, customer, record.revision)
      .first<Account>();
    if (updated) return updated;
  }
  throw new Error("Concurrent subscription changes");
}

export async function billingLink(env: Env, user: UserRecord) {
  const stripe = stripeClient(env);
  const origin = new URL(env.APP_ORIGIN || "https://notator.online").origin;
  const back = origin + "/files";
  let record = await account(env, user.id);
  if (!record) {
    const customer = await stripe.customers.create(
      { email: user.email, metadata: { notator_user_id: user.id } },
      { idempotencyKey: "notator-customer-" + user.id },
    );
    await env.DB.prepare(
      "INSERT INTO billing_customers(user_id, customer_id) VALUES (?, ?) ON CONFLICT(user_id) DO NOTHING",
    )
      .bind(user.id, customer.id)
      .run();
    record = await account(env, user.id);
  }
  if (!record) throw new Error("Missing customer");
  const customer = record.customer_id;
  record = await syncCustomer(env, stripe, customer);
  if (!record) throw new Error("Missing customer");
  if (record.status !== "none") {
    const portal = await stripe.billingPortal.sessions.create({
      customer,
      return_url: back + "?billing=return",
    });
    return portal.url;
  }

  // Share one Checkout Session across retries, tabs and back navigation.
  const lock = await env.DB.prepare(
    `UPDATE billing_customers SET checkout_key = COALESCE(checkout_key, ?)
      WHERE user_id = ? AND status = 'none' RETURNING checkout_key`,
  )
    .bind(crypto.randomUUID(), user.id)
    .first<{ checkout_key: string }>();
  if (!lock) throw new Error("Subscription changed");
  const session = await stripe.checkout.sessions.create(
    {
      customer,
      mode: "subscription",
      line_items: [{ price: env.STRIPE_PRICE_ID!, quantity: 1 }],
      subscription_data: { metadata: { notator_user_id: user.id } },
      metadata: { notator_checkout: lock.checkout_key },
      success_url: back + "?billing=success",
      cancel_url: back,
    },
    { idempotencyKey: "notator-checkout-" + lock.checkout_key },
  );
  if (!session.url) throw new Error("Missing checkout link");
  return session.url;
}
