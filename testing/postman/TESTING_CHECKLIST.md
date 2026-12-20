# Payment API testing checklist

Run against `projectpilot_payment_test` only. Read [README.md](README.md) first. Postman stores the development `token` cookie; `Origin: {{client_origin}}` is required on all non-webhook POST requests. Use fresh local accounts if asserting `isPaid: false`.

| # | Request | Expected HTTP / response | Prerequisite or evidence |
|---|---|---|---|
| 01 | Register A/B, login A, current user | Register 201; login/me 200; `user` object | Local DB initialized; disposable credentials. Existing account registration returns 400. Login sets cookie. |
| 02 | Create payment order | 200; `orderId`, `amount: 4900`, `currency: INR`, `keyId` | Razorpay test-mode keys; `payment_orders` gains pending row for A. No payment yet. |
| 03 | Verify valid payment | 200; `user.isPaid: true` | **Genuine captured test-mode payment** and signed checkout tuple for A's order; one captured ledger row and paid order. |
| 04 | Invalid checkout HMAC | 400; `Payment verification failed` | Existing owned order; altered signature. No entitlement change. |
| 05 | Cross-account replay | 403; ownership error | Login B via 05a first; submit A's order/payment tuple. B remains unpaid. |
| 06 | Unknown local order | 403; ownership error | Order ID absent from `payment_orders`. |
| 07 | Amount mismatch | 409; reconciliation error | **Synthetic signed webhook**, isolated local DB. Use local pending order, amount other than 4900. Does not test Razorpay Payments API. |
| 08 | Currency mismatch | 409; reconciliation error | **Synthetic signed webhook**, isolated local DB. Use local pending order, currency other than INR. Does not test Razorpay Payments API. |
| 09 | Authorized payment | 202; `status: pending`, nonempty `message`; no `user` | **Genuine authorized test-mode payment** and signed tuple. No unlock. Automatic capture may make this state unavailable for manual testing. |
| 10 | Captured payment | 200; `user.isPaid: true` | **Genuine captured test-mode payment**. Can repeat #03. |
| 11 | Failed payment | 400; `Payment has not been captured` | **Genuine fetchable failed test-mode payment** with valid signed tuple. This may be unavailable from normal Checkout; use mocked gateway tests then. |
| 12 | Duplicate verification | 200; `user.isPaid: true` | Repeat identical genuine captured tuple. DB: one ledger row, same `paid_at`. |
| 13 | Valid signed webhook | 200; `received: true` | **Synthetic signed webhook**, dedicated pending local order. DB: paid order, ledger record, entitlement. Synthetic payload can settle without gateway capture. |
| 14 | Invalid webhook signature | 400; `Invalid webhook signature` | Valid JSON, wrong signature. No settlement. |
| 15 | Duplicate webhook delivery | 200; `received: true` | Exact same raw body and signature as #13. DB: one ledger row, same `paid_at`. |
| 16 | Unknown webhook order | 503; `Payment reconciliation unavailable` | **Synthetic signed webhook** with order absent locally. No acknowledgement of settlement. |
| 17 | Malformed webhook payload | 400; `Malformed webhook body` | Sign malformed raw JSON exactly, so parsing rather than HMAC fails. |
| 18 | Incorrect payment/order relationship | 400; `Payment details do not match the unlock order` | **Genuine test-mode payment** from order A, different locally owned order B, test-secret HMAC for B/payment A. Gateway lookup exposes actual order A. |

The request list includes separate registration/login helpers, so Postman displays 22 requests for these 18 scenarios. Requests 07, 08, 13, 15, and 16 must use synthetic signed captured payloads and must remain restricted to the dedicated local DB. Request 17 uses a signed malformed raw body. Inspect `payments`, `payment_orders`, and `users` locally for ledger and entitlement checks. Manual Postman calls cannot establish PostgreSQL concurrency or rollback; use isolated PostgreSQL integration tests for those properties.
