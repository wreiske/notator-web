-- One Stripe customer per account. No card data, checkout URLs or API keys.
CREATE TABLE IF NOT EXISTS billing_customers (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'none',
  valid_until INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0,
  checkout_key TEXT
);
