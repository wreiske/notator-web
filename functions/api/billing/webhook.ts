import Stripe from "stripe";
import { plan, stripeClient, syncCustomer } from "../../lib/billing";
import { readBody } from "../../lib/storage";
import { errorResponse, jsonResponse, type Env } from "../../lib/types";

export const onRequestPost: PagesFunction<Env> = async ({ env, request }) => {
  if (!plan(env).available || !env.STRIPE_WEBHOOK_SECRET)
    return errorResponse("Billing unavailable", 503);
  const signature = request.headers.get("Stripe-Signature");
  if (!signature) return errorResponse("Missing signature");
  // Preserve the signed payload and bound streamed requests without a length.
  const raw = await readBody(request, 1024 * 1024, (body) => body.text());
  if (raw instanceof Response) return raw;
  const stripe = stripeClient(env);
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      raw,
      signature,
      env.STRIPE_WEBHOOK_SECRET,
      300,
      Stripe.createSubtleCryptoProvider(),
    );
  } catch {
    return errorResponse("Invalid Stripe event");
  }
  switch (event.type) {
    case "checkout.session.expired": {
      const session = event.data.object;
      if (
        typeof session.customer === "string" &&
        session.metadata?.notator_checkout
      ) {
        await env.DB.prepare(
          "UPDATE billing_customers SET checkout_key = NULL WHERE customer_id = ? AND checkout_key = ?",
        )
          .bind(session.customer, session.metadata.notator_checkout)
          .run();
      }
      break;
    }
    case "checkout.session.completed":
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
    case "customer.subscription.paused":
    case "customer.subscription.resumed": {
      const customer = event.data.object.customer;
      if (customer)
        await syncCustomer(
          env,
          stripe,
          typeof customer === "string" ? customer : customer.id,
        );
      break;
    }
  }
  return jsonResponse({ received: true });
};
