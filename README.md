# ProjectPilot 🚀

> AI-powered project idea generator for Indian CS students targeting campus placements.

**Live → [projectpilot.devbyaryan.me](https://projectpilot.devbyaryan.me)**

Enter your skills + target role → get 5 tailored, recruiter-relevant project ideas →
pick one → get a full deep dive (build plan, folder structure, API routes, DB schema,
interview questions).

---

## Why I built this

Every CS student Googling "projects for placement" gets the same 5 generic CRUD apps.
Recruiters have seen them 500 times. ProjectPilot gives you ideas calibrated to *your*
skill level, *your* target role, and what actually gets you hired.

---

## Features

- 🎯 **Tailored ideas** — role, company, skill level, and time budget aware
- 📄 **Resume import** — upload PDF to auto-extract your skills
- 🤖 **AI deep dive** — prerequisites, folder structure, step-by-step build order, API routes, DB schema, common mistakes, interview questions
- 🔐 **Google and email sign-in** — JWT in httpOnly cookie (no localStorage)
- 💳 **One-time ₹49 unlock** — Razorpay with HMAC signature verification + webhook reconciliation
- ⚡ **Smart caching** — deep dives stored per user, never regenerated

---

## Tech Stack

| Layer | Tech |
|---|---|
| Frontend | React 19, Vite, Tailwind CSS |
| Backend | Node.js, Express 5 |
| Database | PostgreSQL (Neon serverless) |
| AI | Google Gemini (`gemini-2.5-flash-lite`) |
| Auth | Google OAuth or email/password → JWT (httpOnly cookie) |
| Payments | Razorpay (order + HMAC verify + webhook) |
| Security | helmet, CORS allowlist, rate limiting, Origin-based CSRF guard |
| Deployment | Railway (backend) + Cloudflare Workers (frontend) |

---

## Architecture decisions worth noting

- **JWT in httpOnly cookies** (not localStorage) — prevents XSS token theft
- **Origin-based CSRF guard** instead of csurf — cleaner for SPA + REST API setup
- **PostgreSQL caching layer** — generation responses are cached to reduce repeated Gemini calls
- **Payment settlement** — checkout payments are fetched from Razorpay; signed raw-body webhooks and browser verification use the same locked, transactional settlement service

---

## Project Structure

```text
.
├── server.js
├── scripts/migrate-payment-orders.js  # transactional payment migration
├── src/
│   ├── app.js                          # middleware and routes
│   ├── db.js                           # PostgreSQL pool
│   ├── controllers/
│   ├── routes/
│   ├── services/                      # AI and payment settlement
│   ├── middleware/                    # JWT auth and CSRF
│   └── utils/
├── test/                               # mocked security and payment tests
├── testing/
│   ├── postgres/                       # isolated PostgreSQL tests
│   └── postman/                        # local API testing artifacts
└── client/                             # React and Vite
```

---

## Running locally

### Prerequisites

- Node.js 18+
- PostgreSQL 18 for the supplied local schema snapshot
- Razorpay test-mode keys for local payment testing
- Google OAuth client ID for Google sign-in; a usable Gemini key for AI requests

```bash
# Backend: use a dedicated local database, never production credentials.
npm install
cp .env.example .env
# Set DATABASE_URI in .env to projectpilot_payment_test on localhost.
# Create that local database, then restore testing/postman/schema.local.sql
# with psql --single-transaction -v ON_ERROR_STOP=1.
node scripts/migrate-payment-orders.js
npm start                    # http://localhost:3000

# Frontend
cd client
npm install
cp .env.example .env
npm run dev                  # http://localhost:5173
```

Follow [the local database guide](testing/postman/README.md#dedicated-local-database-setup-instructions-only)
for exact `createdb` and `psql` commands before running the migration. The
schema snapshot already includes `users`, `payments`, auth columns, and indexes.
Do not run `scripts/init-db.js` or `scripts/migrate-auth.js` on an existing
database. They are legacy setup scripts, not the production migration plan.

Backend configuration: `DATABASE_URI`, `JWT_SECRET`, `CLIENT_URL`,
`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` are needed
for the payment flow. `GOOGLE_CLIENT_ID` enables Google sign-in; at least one of
`GEMINI_API_KEY`, `GEMINI_API_KEY2`, or `GEMINI_API_KEY3` is needed for AI
requests. `NODE_ENV` controls secure cookie settings, and `PORT` is optional.
The frontend needs `VITE_API_URL` and `VITE_GOOGLE_CLIENT_ID` at build time.
Use the example files for names and placeholders, not deployed secrets.

Run `node --test` for the mocked security and payment suite. Run
`node --test testing/postgres/payment-settlement.integration.js` only after
setting up the dedicated localhost `projectpilot_payment_test` database; that
test refuses other database targets and cleans up its fixtures.

---

## Deployment

- **Backend** → Railway (`NODE_ENV=production`)
- **Frontend** → Cloudflare Workers (SPA routing via `not_found_handling: single-page-application`)
- **Database** → Configure `DATABASE_URI` for the intended Neon database with
  `sslmode=verify-full`. Review schema changes before applying them through a
  direct connection; do not run legacy initialization scripts on production.
- **Origins and cookies** → Set `CLIENT_URL` to the exact HTTPS frontend origin
  and build `VITE_API_URL` with the HTTPS backend origin. Production cookies
  use the `.devbyaryan.me` domain, so both deployed origins must be on that site.
- **Payments** → Configure a matching Razorpay Live Mode key pair and webhook
  secret, then register `payment.captured` at `POST /api/payment/webhook` on the
  production API. Test-mode keys and synthetic webhook fixtures stay local.
- **Google and AI** → Match backend `GOOGLE_CLIENT_ID` with frontend
  `VITE_GOOGLE_CLIENT_ID` and the authorized Google origin. Exhausted Gemini
  keys limit AI features but do not prevent backend startup or payment routes.

Before launching against the reset Neon database, rotate the production
`JWT_SECRET` in the deployment environment. The reset restarted user IDs, so
tokens signed before the reset must be invalidated. Do not reuse the old secret
or commit the new one. Users will need to sign in again.

---

## License

ISC
