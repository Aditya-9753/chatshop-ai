# Complete Feature Inventory and Testing Checklist

## Status key

- **Implemented (inspection):** routes/components/business logic are present; runtime behavior remains unproven until a test result is recorded.
- **Tested:** reserved for a reproduced runtime result with evidence in the relevant report.
- **Blocked / Not tested:** external dependency, missing environment, unsafe test target, or no suitable harness.

## Feature inventory

| Feature | Module / frontend | Backend entry points | Data | Roles / expected behavior | Inspection status / dependencies |
|---|---|---|---|---|---|
| Public landing and assistant | `LandingPage`, assistant UI | `/api/assistant/*`, `/api/settings/public` | assistant requests, plans/settings | Public visitor; product/support answers and graceful AI fallback | Implemented (inspection); LLM key/provider optional |
| Registration and onboarding | Register, VerifyEmail | `/api/auth/*`, `/api/users/*verification*` | User, ReservedEmail | Anonymous registration; verify email/phone before verified workflows | Implemented; SMTP/MSG91 delivery requires sandbox config |
| Login, logout, 2FA | Login, AdminLogin, AuthContext | auth routes, `/api/users/2fa/*` | User | Shop owner, staff, limited admin, super admin; valid session and privilege scoping | Implemented; JWT secret/runtime config required |
| Password reset/change | ForgotPassword, ResetPassword, Settings | auth reset routes, `/api/users/password` | User | Anonymous reset by single-use expiring token; authenticated password change | Implemented; SMTP required to observe delivery |
| Shop profile/settings | Settings, ProfileSettings, ChannelSettings | `/api/users/*` | User | Owner updates business/channel/AI configuration; tokens must remain private | Implemented; Meta/Cloudinary credentials optional |
| Dashboard and analytics | Dashboard, Analytics, widgets | `/api/analytics/*` | Customer, Order, Message, Product | Tenant users see tenant-scoped metrics and reports | Implemented; runtime/db evidence pending |
| Customer CRM | Customers, CustomerDrawer/FormModal | `/api/customers/*` | Customer, InternalNote, Order | Tenant CRUD, search/filter, block, tags and notes | Implemented; authorization and ownership tests |
| Product catalog/inventory | Products, ProductFormModal, Stock | `/api/products/*`, EMI stock routes | Product, inventory/IMEI | Tenant CRUD, filtering, image handling; stock reconciles with sales | Implemented; file and DB checks |
| Orders and invoices | Orders, OrderDrawer, NewSale, Invoices | `/api/orders/*`, `/api/emi/*` | Order, Invoice, Payment, ledger | Tenant users manage orders; billing roles are permission scoped | Implemented; concurrent and transaction checks |
| Inbox/conversations/messages | Messages and `features/inbox/*` | `/api/conversations/*`, `/api/messages/*` | Conversation, Message, Customer, InternalNote | Tenant owner/staff; send/read/status/assign/tags; no cross-tenant access | Implemented; Meta sandbox needed for live delivery |
| WhatsApp integration | Channel settings/inbox | `/api/whatsapp/*`, webhooks | User config, message/jobs/locks/bill drafts | Connected owner sends; signed webhook accepted idempotently and queued | Implemented; Meta sandbox/test app required |
| Instagram/Facebook integration | Channel settings/inbox | `/api/instagram/*`, `/api/facebook/*` | User config, messages/conversations | Connected tenant; signed inbound events and outbound API calls | Implemented; Meta test app/account required |
| Real-time events | Inbox, Guardian pages | Socket.IO server | Message and Guardian records | Valid JWT joins authorized tenant rooms; event updates are scoped | Implemented; socket tests exist |
| SaaS subscription/billing | PlanBilling, checkout helpers | `/api/subscriptions/*`, `/api/webhooks/*`, billing admin | plans, subscriptions, payments, invoices, events/refunds | Merchant owns checkout; super admin manages plans/revenue | Implemented; mock/test gateway available outside production; Razorpay sandbox needed |
| Store EMI and billing | billing pages and `features/billing/*` | `/api/emi/*` | sales, invoices, contracts, installments, payments, journal, inventory | Owner, Store Admin, Cashier, Accountant, Agent, Custom Role; tenant and permission scoped | Implemented; extensive API/domain tests; transaction-capable Mongo needed |
| Platform admin | AdminDashboard | `/api/admin/*` | User, settings, audit, announcements, billing records | Super Admin global; limited Admin scoped; shop admin own shop | Implemented; role matrix tests exist |
| AI assistant / product search | Landing assistant, product services | `/api/assistant/*`, WhatsApp assistant services | requests, usage, product embeddings | Public assistant guarded by rate limits; merchant data tenant-filtered | Implemented; deterministic fallbacks; live model/index integration pending |
| Background jobs | No direct page; service/worker | worker queues and cron jobs | webhook jobs, bill jobs, embeddings, subscriptions/EMI | Operational process; retries/idempotency and graceful shutdown | Implemented; process/Redis integration pending |
| System Guardian | systemGuardian feature pages | `/api/admin/guardian/*` | incidents, events, health, notifications, audit | Super Admin only; observe/recover allowed actions | Implemented; route and UI runtime checks pending |
| Exports, uploads, recovery | Admin/settings/billing pages | `/api/admin/export/*`, backup, uploads, invoice PDF/recovery | relevant collections/files | Admin export; upload type/size constrained; recovery privileged | Implemented; security and file behavior pending |

## Feature-wise execution checklist

For every applicable module, test valid, invalid, empty, missing, duplicate, boundary, unauthorized, expired-session, repeat-submit, concurrent update, and upstream/DB failure behavior. Confirm HTTP response and persisted state, and retest tenant boundaries. The specific case ledger is `COMPLETE_TEST_CASES.csv`.

### Critical journeys

- [ ] Register shop → verify → login → use dashboard → create customer/product/order → report shows the correct tenant data.
- [ ] Forgot password → receive sandbox email → reset once → old session invalidated → login with new password.
- [ ] Connect Meta test channel → signed inbound webhook → durable enqueue → inbox thread → reply → delivery/read status.
- [ ] Create sale → inventory movement → invoice/payment/EMI ledger → collect installment → reconcile balances → cancel/approval flow.
- [ ] Merchant checkout → verified gateway event → single paid invoice and active plan → refund/credit note path.
- [ ] Each built-in/custom staff role accesses only granted billing actions and its own tenant.
- [ ] Super Admin and limited Admin flows, scoped shop admin, cross-tenant denial, and audited impersonation.
- [ ] Incident detection → alert/notification → authorized resolution/recovery → history preserved.

## Testability gaps found during discovery

- Frontend `package.json` has no test/lint script or browser E2E dependency.
- Backend integration tests use MongoDB and call `dropDatabase()` on explicit `chatshop-test-*` databases. They must run only against an isolated local test server or explicit test URI.
- Browser-level UI, accessibility, responsive layout, and real external service delivery are not established by backend tests.
