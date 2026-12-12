import {
  account,
  billingLink,
  entitled,
  plan,
  stripeClient,
  syncCustomer,
} from "../../lib/billing";
import {
  errorResponse,
  jsonResponse,
  type Env,
  type UserRecord,
} from "../../lib/types";

export const onRequestGet: PagesFunction<Env> = async ({ env, data }) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Sign in first.", 401);
  const { available, limit } = plan(env);
  const record = await account(env, user.id);
  return jsonResponse({
    available,
    upgradedBytes: limit,
    upgraded: entitled(record),
    manage: !!record && record.status !== "none",
  });
};

export const onRequestPost: PagesFunction<Env> = async ({
  env,
  data,
  request,
}) => {
  const user = data.user as UserRecord | null;
  if (!user) return errorResponse("Sign in first.", 401);
  if (!plan(env).available)
    return errorResponse("Storage upgrades are not configured yet.", 503);
  try {
    if (new URL(request.url).searchParams.has("refresh")) {
      const record = await account(env, user.id);
      if (record)
        await syncCustomer(env, stripeClient(env), record.customer_id);
      return jsonResponse({ success: true });
    }
    return jsonResponse({ url: await billingLink(env, user) });
  } catch {
    return errorResponse(
      "Stripe is unavailable. Please try again shortly.",
      502,
    );
  }
};
