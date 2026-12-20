# ProjectPilot V2 payment API testing

Import `ProjectPilot V2 Payment Security Tests.postman_collection.json` and `ProjectPilot V2 Local.postman_environment.json` into Postman, then select the local environment. This collection targets the existing routes only. It does not create payments or bypass signature checks.

## Before running requests

1. Run the backend locally with `NODE_ENV=development`, `CLIENT_URL=http://localhost:5173`, `JWT_SECRET`, `DATABASE_URI` for the dedicated local test database, and **Razorpay test-mode** credentials. Set `RAZORPAY_WEBHOOK_SECRET` to a separate local test secret.
2. Set `base_url` to `http://localhost:3000` and `client_origin` to the exact `CLIENT_URL`. Use `localhost` consistently: the `token` cookie is host-scoped in development. Postman stores the `httpOnly` cookie in its cookie jar after register/login; there is no bearer token. The collection supplies `Origin: {{client_origin}}` on non-webhook POSTs.
3. Fill `user_a_email`/`user_a_password` and `user_b_email`/`user_b_password` with disposable local accounts. Passwords and secrets are blank in the imported environment; keep them in local environment values or Postman Vault, never shared exports. Register A and B only if they do not exist, then log in as A. `test_user_id` and `second_test_user_id` are optional DB inspection labels; API responses do not expose IDs.
4. Do **not** run the entire collection as an unattended runner. Run `05a Login user B` before the cross-account test, then `01c Login user A` again before A's later verification requests. Supply real test-mode payment tuples at the stages in the checklist. The payment router is limited to 20 requests per 15 minutes.

## Dedicated local database setup (instructions only)

`schema.local.sql` is a reviewed, schema-only PostgreSQL 18 snapshot for local testing. It contains `users`, `payments`, `generation_cache`, `generations`, and `deep_dives`, with their sequences, indexes, constraints, and foreign keys. Two Neon-specific default-privilege statements were removed from the original dump. It contains no production rows. The local snapshot does not include `payment_orders`; `scripts/migrate-payment-orders.js` creates it.

Do **not** run `scripts/init-db.js` or `scripts/migrate-auth.js` after restoring this snapshot. Their tables, auth columns, and indexes are already present. Use only the dedicated local database and never a production `DATABASE_URI` for these commands.

From the repository root in PowerShell, replace `LOCAL_ADMIN` with a local PostgreSQL role. The local server should be PostgreSQL 18 to match the dump (the installed `psql` client is 18.2). Use your local password prompt or a private credential store; do not put credentials in this repository.

```powershell
# 1. Create a database on the local server only.
createdb -h localhost -p 5432 -U LOCAL_ADMIN projectpilot_payment_test

# 2. Confirm the target before restoring anything. The database name must match.
psql -X -v ON_ERROR_STOP=1 -h localhost -p 5432 -U LOCAL_ADMIN -d projectpilot_payment_test -c "SELECT current_database(), inet_server_addr(), current_setting('server_version'), current_setting('ssl');"

# 3. Restore the local-only schema atomically; stop and roll back on any error.
psql -X -v ON_ERROR_STOP=1 --single-transaction -h localhost -p 5432 -U LOCAL_ADMIN -d projectpilot_payment_test -f testing/postman/schema.local.sql

# 4. Set this only in the current PowerShell session, with your actual local
#    URL-encoded credentials. Use sslmode=disable only if local PostgreSQL has SSL off.
$env:DATABASE_URI = 'postgresql://LOCAL_USER:URL_ENCODED_LOCAL_PASSWORD@localhost:5432/projectpilot_payment_test?sslmode=disable'

# 5. Run the one required migration against the verified local database.
node scripts/migrate-payment-orders.js

# 6. Verify the six required application tables exist.
psql -X -v ON_ERROR_STOP=1 -h localhost -p 5432 -U LOCAL_ADMIN -d projectpilot_payment_test -c "SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = 'public' ORDER BY tablename;"
```

The final query should list `deep_dives`, `generation_cache`, `generations`, `payment_orders`, `payments`, and `users`. The schema file includes `SET transaction_timeout`, so an older PostgreSQL server may reject it; stop on a restore error rather than continuing with a partial schema. `src/db.js` lets the connection URI control SSL: loopback PostgreSQL may use `?sslmode=disable` if SSL is off, or omit it if SSL is not needed. A remote database such as Neon must specify `?sslmode=verify-full` to validate its certificate and hostname. The application rejects other remote SSL modes, including `require`; update only the environment-specific URI before a remote deployment. Keep `NODE_ENV=development`, `JWT_SECRET`, `CLIENT_URL=http://localhost:5173`, Razorpay test-mode keys, and the local webhook test secret in private local configuration. Do not overwrite production configuration.

## Real Razorpay test-mode tuples

`POST /api/payment/create-order` returns `orderId`, `amount`, `currency`, and `keyId`; it does not create a payment. Complete a **test-mode** Razorpay Checkout using that order to obtain the genuine `razorpay_payment_id` and `razorpay_signature`. Put those values in the local Postman environment. The order ID is saved automatically by the create-order request. A fabricated payment ID cannot demonstrate captured verification. The browser route fetches the actual payment from Razorpay after HMAC verification.

For the incorrect payment/order relationship test, use a genuine test-mode payment from order A and another locally owned test order B. The helper's `checkout` mode can sign `orderB|paymentA` with your local test key secret so HMAC passes; Razorpay's fetched `order_id` should then cause HTTP 400. Do not export the key secret. Invalid HMAC needs no signer: change one character in the signature.

## Signed synthetic webhook tests — isolated local database only

A validly signed synthetic `payment.captured` event can update `payments`, `payment_orders`, and `users` **without Razorpay confirming a capture**. Run these requests only after verifying the server uses the dedicated `projectpilot_payment_test` database and a local webhook secret. The collection requires `allow_synthetic_webhooks=true`, `local_database_name=projectpilot_payment_test`, and a loopback `base_url` for synthetic requests. These are safety checks, not proof of the server's database connection; verify `DATABASE_URI` yourself before enabling them. Never point the collection at a deployed API.

Create a one-line UTF-8 payload file with no final newline, for example:

`{"event":"payment.captured","payload":{"payment":{"entity":{"id":"pay_local_unique_1","order_id":"order_FROM_LOCAL_CREATE","amount":4900,"currency":"INR","status":"captured"}}}}`

Use a dedicated local order, separate from orders used for genuine checkout. In PowerShell, create a single-line file with `Set-Content -NoNewline -Encoding utf8` (or an equivalent byte-precise editor), set the local test secret for the helper process, then run `node testing/postman/sign-webhook.js webhook path/to/payload.json`. The helper reads the **exact file bytes** and prints JSON containing `rawBody` and `signature`. Paste them into local Postman variables `webhook_raw_body` and `webhook_signature`. The collection sends `{{webhook_raw_body}}` as the entire raw `application/json` body. Do not reformat, add a newline, or edit the body after signing. Re-run the helper after every body change. Duplicate webhook delivery reuses the identical body and signature.

For malformed JSON, sign a one-line malformed payload such as `{broken` and expect HTTP 400 after HMAC succeeds. For invalid signature, use a valid JSON body with a deliberately altered signature. Unknown-order tests use a fresh synthetic order ID absent from `payment_orders`. Amount and currency mismatch tests use an existing local order but change those fields in a newly signed synthetic event; they exercise webhook/service rejection, not Razorpay Payments API validation.

## What Postman cannot establish alone

The authorized and failed browser cases require genuine test-mode payments in those states with a usable signed tuple; automatic capture can make `authorized` transient, and failed Checkout may not yield a successful signed tuple. The normal order API fixes amount at 4900 and currency at INR, so browser-side mismatches cannot be produced through ordinary Postman input. Use controlled fixtures or automated mocked gateway tests for those branches. Inspect the local database to confirm one ledger row and unchanged `paid_at` after duplicates. PostgreSQL row-lock serialization and rollback need isolated integration tests, not manual HTTP responses.
