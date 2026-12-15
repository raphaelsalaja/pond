# Pond Sync

Pond's hosted sync, the paid tier next to iCloud Drive and bring-your-own-bucket. You sign in with a code sent by email, and the service keeps your Library's encrypted objects. The format is the one a bucket uses (`packages/sync/PROTOCOL.md`), so the server never sees a file name, a title or a key.

- **On Cloudflare:** a Worker (`src/worker.ts`), accounts in D1 and objects in R2.
- **On your own computer or server:** `src/node.ts`, with accounts in SQLite and objects in a folder. There's no billing, and sign-in codes print to the terminal.

Both run the same app (`src/app.ts`) against the small interfaces in `src/ports.ts`.

## API

Every route but sign-in and the Stripe webhook needs `Authorization: Bearer <device token>`.

| Route | What it does |
|---|---|
| `POST /v1/auth/code` | Emails a 6-digit code. It lasts 10 minutes, allows 5 tries, and can be resent after 30 seconds. |
| `POST /v1/auth/token` | Trades the code for a device token, making the account on first sign-in. |
| `GET`, `DELETE /v1/account` | The plan, the trial and storage used; or delete the account, its Libraries and its subscription. |
| `GET`, `POST /v1/devices`, `DELETE /v1/devices/:id` | The signed-in devices. `POST` makes a token for another device, such as a phone paired by QR code. |
| `DELETE /v1/session` | Signs this device out. |
| `POST /v1/billing/checkout`, `POST /v1/billing/portal` | Stripe pages to subscribe on, or to change or cancel the plan. |
| `POST /v1/billing/webhook` | Stripe's events. Signatures are checked, and repeated or out-of-order events are skipped. |
| `GET /v1/libraries`, `DELETE /v1/libraries/:id` | The account's Libraries and their sizes. |
| `GET`, `HEAD`, `PUT /v1/libraries/:id/objects/<key>` | One encrypted object. |
| `GET /v1/libraries/:id/folders?prefix=` | The folders under a prefix, which is what the sync engine lists. |

Reading always works. Writing needs a trial or a subscription that's `active`, `trialing` or `past_due`, and it stops at the quota. Each write reserves its change in size in one SQL statement, so two devices writing at once can't go over the quota.

## Run it on your own computer

```bash
pnpm --filter @pond/sync-service serve ~/pond-sync 8787
```

It prints sign-in codes to the terminal. Start Pond with `POND_SYNC_URL=http://127.0.0.1:8787`, and Settings → Sync offers Pond Sync. Without that variable, Pond hides it. To reach it from a phone, pass `0.0.0.0` as the host and set `POND_SYNC_PUBLIC_URL` to the address the phone uses. `POND_SYNC_QUOTA_GB`, `POND_SYNC_TRIAL_DAYS` and `POND_SYNC_CODE_PEPPER` change the defaults: 1000 GB, a trial that doesn't end, and a fixed pepper.

## Deploy to Cloudflare

You only do this once, with a Cloudflare account on the Workers Paid plan. Use an address on a domain you own in place of `sync.example.com`, here and in `wrangler.jsonc`.

1. Create the database and the bucket, and put the database id it prints into `wrangler.jsonc`:

   ```bash
   npx wrangler d1 create pond-sync
   ```

   ```bash
   npx wrangler r2 bucket create pond-sync
   ```

2. Create the tables:

   ```bash
   npx wrangler d1 migrations apply pond-sync --remote
   ```

3. In Stripe:
   - Make a product with a monthly price.
   - Turn on the customer portal.
   - Add a webhook endpoint at `https://sync.example.com/v1/billing/webhook` for `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated` and `customer.subscription.deleted`.
4. In Resend, verify the domain that `EMAIL_FROM` sends from.
5. Add the secrets. `CODE_PEPPER` is any long random string, for example from `openssl rand -base64 32`:

   ```bash
   npx wrangler secret put CODE_PEPPER
   ```

   Do the same for `RESEND_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `STRIPE_PRICE_ID`. Set `STRIPE_AUTOMATIC_TAX` to `true` to turn on Stripe Tax.
6. Point `sync.example.com` at the Worker under Workers → Settings → Domains, then deploy:

   ```bash
   npx wrangler deploy
   ```

Without `RESEND_API_KEY` the Worker logs codes instead of emailing them, and without the three Stripe values it has no billing, so trials never turn into plans.

## What it costs

These are Cloudflare's and Stripe's list prices as of December 2026. Check them before you set a price.

| | Price | Included |
|---|---|---|
| Workers Paid | $5 a month | 10 million requests, and D1's reads, writes and 5 GB |
| R2 storage | $0.015 per GB-month | The first 10 GB |
| R2 writes (Class A) | $4.50 per million | The first million |
| R2 reads (Class B) | $0.36 per million | The first 10 million |
| R2 downloads | Free | |
| Stripe | 2.9% + $0.30 per payment, plus 0.7% for Billing | |
| Resend | Free | 3,000 emails a month |

**One subscriber at $8 a month, as an example:**

| | Light use, 5 GB | Heavy use, 100 GB |
|---|---|---|
| Storage | $0.08 | $1.50 |
| Writes and reads | About $0.05 | About $0.25 |
| Stripe | $0.59 | $0.59 |
| **Left over** | **About $7.28** | **About $5.66** |

The $5 base covers the Worker and D1 for every user, so 1 subscriber pays for it. A device that syncs every few minutes mostly lists folders and reads heads, which are Class B reads at $0.36 per million. Chunks are 4 MiB, so storage, not requests, is what grows with a Library.

## Test

```bash
pnpm --filter @pond/sync-service test
```

The tests run the app in memory with a fake Stripe. Two devices also sync a Library through it with the real sync engine, and a test checks that the stored objects never contain a file name or a title.
