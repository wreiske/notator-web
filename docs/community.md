# Community and storage

The exported Next.js site and Cloudflare Pages Functions share one origin. `functions/api` handles accounts, songs, storage and Stripe. `DB` holds D1 metadata. `R2` holds the original song bytes in a private bucket. The player can open local songs without either service.

## Sharing a song

1. Go to **My Files → Continue with email**. The first successful code creates an account. Choose a public display name on your profile.
2. Drop one or more `.SON` files into the library. Each upload starts private.
3. **Create link** lets anyone with the URL download that file. **Revoke** disables future access through that URL. A new link gets a new token.
4. **Publish** opens a separate song page. Enter a title, description, original production year, hardware and tags. Click any detected hardware suggestions you want to include. You can also publish directly from the player.
5. In **My Files → My songs**, edit the listing or turn off **Publish to Community**. A private song disappears from public pages and search. Revoke any file link separately. Previous downloads stay with their recipients.

Public songs include the complete file, including its Notepad and setup data. Inspect it before publishing. The player reads [device settings](device-setup.md) locally and suppresses automatic transmission of song SysEx to MIDI devices when opening community songs and shared links.

## Collaborating privately

Use **My Files → Share drive** to invite a person by email. They sign in with that address and select the drive under **Shared with me**. The URL identifies a drive and contains no access token. Access includes previous versions and future uploads.

- Viewers can open and download files. Editors can also save changes and restore versions. The owner controls membership, uploads into the drive, deletion, publishing and file links.
- Library files autosave after a short pause. Choose **Save to My Files** for a local document. **History** restores a version by creating another revision. The original and the ten most recent versions, including the current one, are retained. Stored bytes count against the owner's quota. An existing file link follows the latest revision. A public song stays pinned to the published bytes.
- Open the same file in two browsers. Collaborators see each other's display names or email addresses if no custom name is set. Enable **Share cursors** and **Sync playback** in both browsers to exchange positions and playback controls. Each browser renders audio locally.
- Competing edits to one revision cause a conflict. Save a private copy or download your changes before reloading. Removing access blocks downloads and saves immediately. An idle presence connection can take up to 15 seconds to close.

## Floppy catalogs

To recover original dates, read the directory entries from the `.ST` images before cataloging the extracted songs. Run both commands from the repository root. Keep the output private and outside Git and the website.

```sh
mkdir -p tmp
python3 scripts/disk-timestamps.py /path/to/floppy_archive > tmp/disk-records.json
node scripts/catalog-archive.cjs /path/to/floppy_archive tmp/disk-records.json > tmp/inventory.json
```

The second argument to the catalog scanner is optional. It checks each disk entry against the extracted file's SHA-256 and keeps copies from different disks separate. The inventory flags empty and filler-only files for recovery. Neither command uploads data. The private import associates the metadata with the file ID in `file_catalog`.

**Created** and **Modified** describe the original file. Disk clocks have no time zone and may have been set incorrectly. Many Atari disks omit creation dates entirely. Browser uploads preserve the filesystem modification time supplied by the device. **Date added** records the cloud upload. Subsequent edits have their own timestamps in **History**. Search for a year with `modified:1987` or a day with `modified:1987-04-22`.

## Review findings and changes

| Area | Finding | Current behavior |
| --- | --- | --- |
| Account access | Previous codes were stored in plaintext. Repeated requests and verification needed limits. | A six-digit code expires after five minutes or five failed attempts. D1 atomically claims a successful code once. Delivery is limited to one per minute and five per hour per address, plus 20 per hour per source IP. Challenges store keyed digests. Account emails remain in the private users table. |
| Public identity | An email-derived display name could identify a new member. | New profiles start with a neutral name. Existing names stay unchanged. Public responses omit emails and storage keys. |
| Storage | Per-file limits allowed unlimited cumulative uploads. Publishing could store another copy. | Free accounts share 20 × 1,048,576 bytes across files and songs. A single upload is capped at 20 MB on every plan. Each distinct R2 key counts once. Publishing from the library reuses the existing object. Uploading separate copies counts each copy. |
| Concurrent uploads and deletion | Checking space before saving and deleting shared data independently could miscount storage or break a listing. | A conditional insert reserves space for 15 minutes. [D1 batches](https://developers.cloudflare.com/d1/worker-api/d1-database/) commit metadata and release the reservation together. The last reference queues [R2 deletion](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/). Failed cleanup retries on subsequent library activity. |
| Visibility | A private file link and a public song have distinct audiences. | Owner checks protect changes. Community access checks visibility on details, downloads, search, profiles and interactions. Repeated requests to create or revoke a file link preserve the requested state. API responses use `private, no-store`. |
| Playback counts | Visiting a detail page gave a misleading signal. | The counter records successful public song fetches by visitors other than the authenticated owner. It cannot establish how long anyone listened. |
| Subscription changes | A checkout redirect alone cannot establish payment. | A signed event or authenticated refresh retrieves current subscriptions from Stripe. Customer, user metadata, accepted price, status and current period determine access. A downgrade preserves existing data and restricts new uploads to available space. |

## Run locally

Use a recent Node release with `node:sqlite` and Wrangler 4. From the repository root, run the following commands. Keep local data isolated from remote bindings. The static Next.js preview alone has no API.

```sh
npm ci
npm run build
npx wrangler d1 migrations apply notator-db --local
npx wrangler pages dev out --ip 127.0.0.1 --port 8788
```

Open [the local library](http://127.0.0.1:8788/files) or [the local community](http://127.0.0.1:8788/community). Use an ignored `.dev.vars` file for local settings. A configured Mailgun sender delivers real mail. The automated suite substitutes local provider responses and requires no secrets. See [Pages local development](https://developers.cloudflare.com/pages/functions/local-development/).

```sh
npm test
npm run lint
npx tsc --noEmit
npx tsc -p tsconfig.functions.json
cargo test --manifest-path crates/son-parser/Cargo.toml --features wasm
```

For local collaboration run `npx wrangler dev --config live/wrangler.toml --local` alongside Pages. Run `node scripts/test-live.cjs` with Wrangler 4, Miniflare, esbuild and ws installed, or set `WRANGLER_MODULES` to the directory containing those packages. This two-client test uses temporary storage and blocks outgoing requests.

## Release checklist

1. Use the **Clarity Bytes, LLC** account specified in [wrangler.toml](../wrangler.toml). Set `CLOUDFLARE_ACCOUNT_ID` accordingly. Verify the environment, Pages project and binding targets. Use a separate preview database, private bucket and provider credentials for staging.
2. Back up the database and verify recovery before migrating. Check existing file sizes against R2 if any rows have missing or inaccurate `file_size`. Existing data counts immediately. No automatic purge runs for accounts above the limit.
3. Review `npx wrangler d1 migrations list notator-db --remote` against the intended target. Rehearse on a copy first. Apply [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/) in order with `npx wrangler d1 migrations apply notator-db --remote` before switching traffic to the matching code. The initial schema uses `IF NOT EXISTS`. Migration 0002 adds storage tracking and hardware, 0003 invalidates outstanding login codes, and 0004 adds billing. Never replay the ALTER statements against an already migrated schema.
4. Migrations 0005–0007 add drive membership, revision history and private catalogs. Check the sending domain with `npx wrangler email sending list notator.online`. Deploy `npx wrangler deploy --config live/wrangler.toml` before Pages. This creates the private service for mail and the [Durable Object](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) for each song. Use separate services for staging. Publish the exported `out` directory with the matching `functions` directory. Verify login, uploads, sharing, private downloads and revocation with two accounts.
5. Test a full subscription lifecycle in Stripe test mode, including a renewal and cancellation. Confirm that a refresh after checkout updates the storage meter and an expired plan still permits downloads and deletion. Enable live billing only after these checks pass.

| Setting | Purpose |
| --- | --- |
| `JWT_SECRET` | Pages secret with at least 32 random bytes. Rotating it invalidates existing sessions and challenges. |
| `EMAIL` | Pages service binding to the private Worker. The Worker uses Cloudflare Email Sending from `welcome@notator.online` for invitations and codes. |
| `MAILGUN_API_KEY`, `MAILGUN_DOMAIN` | Optional Mailgun credentials for environments without the service binding. Provider errors are surfaced without resending through a second service. |
| `APP_ORIGIN` | Canonical HTTPS site origin for Stripe returns and generated links. Defaults to `https://notator.online`. Set this explicitly in staging. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Separate Pages secrets for the Stripe API and this environment's webhook. |
| `STRIPE_PRICE_ID` | Recurring Stripe Price ID. Configure the amount, currency and interval in Stripe. Checkout displays them before confirmation. |
| `UPGRADED_STORAGE_MB` | Total storage for the paid plan. Defaults to 200 MB. Use a whole number greater than 20. Changes affect all entitled accounts. |
| `STRIPE_LEGACY_PRICE_IDS` | Optional comma-separated list of previous recurring prices that should retain the paid allowance when switching prices. |

### Stripe

Enable the [customer portal](https://docs.stripe.com/api/customer_portal/sessions/create) for payment details and cancellation. Configure a [subscription webhook](https://docs.stripe.com/billing/subscriptions/webhooks) at `https://<site>/api/billing/webhook` for these events.

- `checkout.session.completed` and `checkout.session.expired`
- `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused` and `customer.subscription.resumed`

The handler checks the [Stripe signature](https://docs.stripe.com/webhooks/signature) on the original request body. Retried or delayed events read the current subscription again. An active or trialing subscription grants access through its recorded period end. Monitor delivery failures and replay missed events. When changing the price, keep still-supported price IDs in the legacy list. Existing customers with an unrecognized price can manage their subscription but receive no upgraded allowance on refresh.

## Operational limits

- Upload checks cover filename, size, magic and slot bounds. A structurally valid header cannot guarantee that every event will parse or play.
- The web client retains its bearer token in local storage for up to 30 days. Keep third-party scripts restricted. Treat bearer tokens, share URLs and OTPs as sensitive and exclude them from logs.
- Monitor D1 query volume, pending cleanup rows, storage growth and email delivery. A dormant account can retain unreferenced objects after a failed deletion until its next library visit.
- Public posts and comments have no moderation queue. Establish an abuse reporting and removal process before broad promotion.
- After enabling shared R2 references, avoid rolling back to old deletion code. Keep the new ownership and reference checks in any rollback build.
