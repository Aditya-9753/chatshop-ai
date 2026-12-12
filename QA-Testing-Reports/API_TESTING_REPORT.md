# API Testing Report

## Discovery inventory

Route declarations were scanned from `backend/src`; **235 static endpoint signatures** are listed in `API_ENDPOINT_INVENTORY.csv`, including nested EMI/Guardian mounts and the two direct handlers. API roots mounted in `backend/src/app.js` are `/api/auth`, `/api/users`, `/api/subscriptions`, `/api/webhooks`, `/api/admin`, `/api/whatsapp`, `/api/instagram`, `/api/facebook`, `/api/customers`, `/api/conversations`, `/api/messages`, `/api/products`, `/api/orders`, `/api/analytics`, `/api/emi`, `/api/assistant`, and `/api/admin/guardian`; `/api/settings/public` and `/` are direct handlers. Treat the source inventory as route discovery, not proof every route was invoked.

### Route families and methods

| API family | Methods and coverage themes | Runtime evidence |
|---|---|---|
| Auth and users | `GET`, `POST`, `PUT`, `DELETE`: register/login/2FA/reset/verify, profile, phone/email verification, channel and AI configuration, 2FA | 120-test suite includes auth, reset, verification, session, 2FA, token and profile-secret cases |
| Customers / products / orders | `GET`, `POST`, `PUT`, `DELETE`: list/detail/create/update/delete, tags/notes/block, order status/stats; product upload | regression and domain/integration tests cover selected CRUD, uploads, order validation and tenant behavior |
| Conversations / messages | `GET`, `POST`, `PUT`, `DELETE`: inbox, send/upload/retry/read/edit/delete, assign/status/tags | messaging tests cover webhook lifecycle, send failure/retry/read, tenant denial and token redaction |
| Channels | `GET`, `POST`: WhatsApp, Instagram, Facebook connect/send/disconnect/webhook and WhatsApp embedded signup | signed WhatsApp webhook, failed signature, setup and disabled embedded signup tests; live Meta calls not made |
| Analytics / admin | `GET`, `POST`, `PUT`, `DELETE`: reports, dashboards, shops/users/admins, settings, export/backup, audit, impersonation | reports/admin/role scoping tests cover selected routes and exports |
| SaaS billing | `GET`, `POST`, `PUT`, `PATCH`: plans, current subscription, checkout, invoice/payment, Razorpay webhook, refunds, reconciliation | platformBilling API suite includes mock gateway, webhook signature, duplicate event and billing flows |
| Store EMI | `GET`, `POST`, `PUT`, `PATCH`, `DELETE`: sales, invoice, inventory, EMI, installments, payments, approvals, reports, settings, staff and super-admin | EMI API and credit suites exercise critical sale, approval, collections, tenant, stock, roles and gateway signature paths |
| AI / Guardian | `GET`, `POST`, `PATCH`, `DELETE`: chat/stream/request lifecycle/admin status; health/incidents/notifications/recovery/audit | assistant, task executor and Guardian tests cover selected route paths and error paths |

## Execution result

- Full backend command: `npm.cmd test` from `backend/`.
- Final run: **123 tests, 123 passed, 0 failed, 0 skipped** (Node test runner reported about 104 seconds).
- Tests execute HTTP requests through Supertest for many business-critical endpoints, with assertions on responses and selected MongoDB changes.
- The complete suite is not a one-request-per-route sweep; query parameter and error permutations remain incomplete. The API surface includes more route behaviors than the test names prove.
- The first run stopped early after the initial unique-database suffix exceeded MongoDB's 63-character database-name limit. The harness was corrected to use a 12-character run suffix; the successful complete rerun is the final result.

## Not tested / blocked

- Live third-party API routes and provider response-time behavior (Meta, Razorpay, SMTP, MSG91, Cloudinary, AI providers) were stubbed or not invoked.
- No production API host, deployed TLS/CORS behavior, external DNS, or real database was tested.
- API fuzzing and automated OpenAPI conformance tooling are absent; request schema validation was exercised selectively through the suite.
