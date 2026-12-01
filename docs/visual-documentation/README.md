# MongoDB and Application Visual Documentation

**Evidence date:** 2026-11-25  
**Project:** ChatShop AI  
**Evidence basis:** Mongoose schema and source audit plus read-only MongoDB catalog inspection.

This is the current source of truth for diagrams. `DATABASE_ARCHITECTURE_DESIGN.md` remains the field-by-field reference for its original 37 modeled collections; this pack extends it with current runtime catalog evidence and the collections/modules added outside that inventory. Use the diagrams alongside the API map below. Mermaid source is in `diagrams/`.

## Evidence and limits

- The configured database `whatsapp-automation` was reachable on `127.0.0.1:27017` on the evidence date. Collection names were read from MongoDB; user records and live index metadata were not read.
- Runtime catalog contains **48 collections**, including GridFS bucket collections `whatsappInvoicePdfs.files` and `whatsappInvoicePdfs.chunks`. Actual collection names are authoritative; model collection names without explicit overrides follow Mongoose pluralization. Index definitions are documented from schema declarations; live index metadata was not captured in this evidence pass.
- Model fields, embedded paths, validation, refs, and API behavior below are based on checked-in code. MongoDB has no enforced foreign keys. An ObjectId path with a Mongoose `ref` is an application-level reference, not a database constraint.
- No `populate()` behavior is implied by a ref. Where the code associates documents by values without a schema ref, the edge is marked **APP ASSOCIATION** or **UNKNOWN**.
- Cardinality is inferred from the direction and uniqueness/index rules in the schema. It describes intended data shape, not an enforced cross-document constraint.
- A deployed frontend bundle/API consumer may differ from this checkout. Frontend modules are mapped from the checked-in React pages/features and service clients.

## Diagram index

| Deliverable | Mermaid file |
|---|---|
| Complete MongoDB logical ER and application links | `diagrams/01-complete-er.mmd` |
| Core CRM, commerce, messaging ER | `diagrams/02-crm-er.mmd` |
| Platform subscription billing ER | `diagrams/03-platform-billing-er.mmd` |
| EMI, retail billing, tenancy ER | `diagrams/04-emi-billing-er.mmd` |
| Assistant, queue, Guardian, configuration ER | `diagrams/05-operations-er.mmd` |
| MongoDB and deployment architecture | `diagrams/06-database-architecture.mmd` |
| API/backend/frontend architecture | `diagrams/07-application-architecture.mmd` |
| Authentication, authorization, data-access boundaries | `diagrams/08-security-data-access.mmd` |
| End-to-end request lifecycle and errors | `diagrams/09-request-lifecycle.mmd` |
| Registration, verification, login, JWT and profile | `diagrams/10-auth-flows.mmd` |
| CRM message ingestion, conversation, send | `diagrams/11-messaging-flow.mmd` |
| Product/order and retail invoice flow | `diagrams/12-commerce-flow.mmd` |
| EMI contract, installment, payment, approvals | `diagrams/13-emi-flow.mmd` |
| Platform plan/subscription/payment webhook | `diagrams/14-platform-billing-flow.mmd` |
| Admin, user and staff journeys | `diagrams/15-access-journeys.mmd` |
| Background queues, consistency and error recovery | `diagrams/16-jobs-consistency.mmd` |
| Representative API-to-database sequence | `diagrams/17-sequence-auth.mmd` |
| Webhook-to-database sequence | `diagrams/18-sequence-webhook.mmd` |
| User profile management | `diagrams/19-profile-management.mmd` |
| Generic CRUD and database read/write lifecycle | `diagrams/20-crud-database-operations.mmd` |
| Verified Mongoose populate and reference flow | `diagrams/21-reference-population.mmd` |
| EMI transaction and consistency behavior | `diagrams/22-transaction-consistency.mmd` |
| AI assistant request and stats flow | `diagrams/23-assistant-flow.mmd` |
| System Guardian incident, error, notification and recovery flow | `diagrams/24-guardian-flow.mmd` |
| Collection-to-collection business data flows | `diagrams/25-collection-data-flows.mmd` |
| Per-collection read/write lifecycle templates | `diagrams/collections/` |

## Runtime collection inventory

The catalog check found the following. Field summaries refer to model declarations, not a sampled production document. `PK` is MongoDB `_id`. `FK` means a Mongoose ObjectId `ref`; `APP` means the code associates by a non-ref key or ID.

### CRM and commerce

| Collection | Important fields / embedded data | References and cardinality | Backend/API and frontend evidence |
|---|---|---|---|
| `users` | `_id`, name, email, role, tenantId, emiRoles[], subscription{}, channel configs{}, businessInfo{}, stats{}, verification/2FA | `tenantId` -> User (staff to tenant owner); `adminShopId` -> User; nested `emiRoles[].customRoleId` -> CustomRole and `storeId` -> Store; subscription.lastInvoiceId -> PlatformInvoice. Self-links and role-specific links are optional. | `/api/auth`, `/api/users`, admin routes; Auth/User services; Login, Register, settings, admin, staff pages. |
| `customers` | `_id`, userId, name, phone, platform, platformId, tags[], kycDocs[] | `userId` -> User, many customers per user; `kycVerifiedBy` -> User; Orders/Conversations/Messages/EMI records reference customer. KYC docs embedded. | `/api/customers`; Customer service/controller; Customers and inbox customer panel, billing/EMI customer forms. |
| `conversations` | `_id`, userId, customerId, platform, lastMessage{}, unreadCount, status, assignedTo, tags[] | userId -> User; customerId -> Customer; assignedTo -> User. Unique `(userId, customerId, platform)` means at most one matching conversation; messages may use conversationId but schema has no `ref` (APP association). | `/api/conversations`; Conversation service/controller; Messages inbox. |
| `messages` | `_id`, userId, customerId, conversationId, direction, platform, content{}, replyTo, editHistory[], aiMetadata{}, seenBy[], reactions[], metadata{} | userId -> User; customerId -> Customer; replyTo -> Message; seenBy[].userId -> User. conversationId is ObjectId indexed, but no declared `ref`; mark APP association. Arrays are embedded. | `/api/messages`, channel webhooks; Message service/controller; inbox, composer, message bubble. |
| `products` | `_id`, userId, name, price, stock, images[], tags[], vectorEmbedding[], GST/serialized fields | userId -> User. Order items may reference Product; no reverse cardinality enforced. Embedding is embedded numeric array. | `/api/products`; Product service/controller, vector embedding worker; Products and New Sale. |
| `orders` | `_id`, userId, customerId, orderNumber, items[], totals/tax/status/payment, shippingAddress{}, invoiceId | userId -> User; customerId -> Customer; `items[].productId` -> Product; invoiceId -> Invoice. Embedded order lines are snapshots plus optional product ref. | `/api/orders`; Order service/controller and EMI bridge; Orders, Order drawer, billing invoice flows. |
| `internalnotes` | `_id`, userId, customerId, note, createdBy, createdByName, timestamps | userId/createdBy -> User; customerId -> Customer. One customer can have many notes. | `/api/customers/:id/notes`; Customer service/controller; Customer drawer. |
| `announcements` | `_id`, title, message, recipients[], sentBy, email delivery counters/status | `recipients[]` and `sentBy` -> User; recipients are embedded reference array. | Admin tools; dashboard announcements. |
| `auditlogs` | `_id`, actor, actorEmail, action, target, tenantId, entity, entityId, before/after, reason | `actor` and `tenantId` -> User; `entityId` is polymorphic with no declared ref (UNKNOWN target model). Separate from Guardian `system_audit_logs`. | Admin operations; admin screens. |
| `platformsettings` | `_id`, key, platformName, supportEmail, contactPhone, notifications{}, billing{} | Singleton style enforced by unique `key`; nested notifications and billing data are embedded. | Admin tools and public settings endpoint; landing page and Settings. |

### Platform subscription billing

| Collection | Important fields | References / flow |
|---|---|---|
| `plans` | `_id`, code, name, prices, interval, features, active/version fields | Subscription plans are selected by `users.subscription.plan` code (string, not ObjectId ref). |
| `platforminvoices` | `_id`, userId, invoice number, lineItems[], totals/tax/status, gateway IDs | userId -> User; payment/refund/event collections link by invoice/payment identifiers as declared in `billing/models.js`. |
| `platformpayments` | `_id`, userId, invoiceId, gateway/order/payment IDs, amount/status | userId -> User; invoice linkage per model. |
| `paymentevents` | `_id`, gateway event ID/type, payment/invoice identifiers, payload/status | Event processing/idempotency; verify exact FK fields in model before drawing relational constraints. |
| `platformrefunds` | `_id`, payment/invoice identifiers, amount/status/reason | Refund operation associated with platform payment by declared model keys. |
| `subscriptionevents` | `_id`, user/subscription event data | User/subscription lifecycle audit. |
| `billingcounters` | `_id`, counter name/value | Sequence allocation; no parent collection. |

Mounted APIs: `/api/subscriptions`, `/api/webhooks`, and `/api/admin`; implementation in `backend/src/billing/`. Frontend: settings plan billing and platform billing admin pages.

### EMI, retail billing, and tenancy

| Collection | Important fields | References / cardinality |
|---|---|---|
| `tenants` | `_id`, owner/user ID, tenant settings/status | Tenancy boundary; owner ID is not assumed to be a Mongo FK unless defined in `platform.js`. User tenant scoping also uses `users.tenantId`. |
| `stores` | `_id`, tenantId, name/code/status | tenantId -> Tenant when declared. Tenant has many stores. |
| `settings` | `_id`, tenant/store scope, settings payload/version | Scoped configuration; mixed or nested config is embedded. |
| `counters` | `_id`, tenant/store scope, counter key/value | Number allocation for invoices/operations. |
| `customroles` | `_id`, tenantId, name, permissions | tenantId -> Tenant if defined; User.emiRoles[].customRoleId -> CustomRole. |
| `inventoryitems` | `_id`, tenant/store/product scope, SKU/IMEI/quantity/status | Product/tenant/store refs are only shown where declared by schema. Serialized IMEI units are separate inventory records. |
| `invoices` | `_id`, tenant/store/customer, invoiceNo, lines[], totals, status | invoice line schemas may embed product snapshots; customer/store/order link only where declared. `orders.invoiceId` -> Invoice. |
| `payments` | `_id`, invoiceId, tenant/store, amount/method/status, gateway data | invoiceId -> Invoice when declared. Multiple payments can apply to one invoice. |
| `emicontracts` | `_id`, tenant/store/customer, invoice/order, principal/schedule/status | Contract IDs and refs per `finance.js`; one contract has many installment records. `orders` is a distinct CRM order model. |
| `emiinstallments` | `_id`, contractId, due date/amount/paid/status | contractId -> EmiContract; one contract to many installments. |
| `nbfcpartners` | `_id`, partner config/status | Partner lookup for many cases; no relation inferred beyond declared refs. |
| `nbfccases` | `_id`, contractId, partnerId, application/status | contractId and partnerId refs as declared; one partner may have many cases. |
| `journalentries` | `_id`, tenant/store, source/type, debit/credit lines[] | Ledger entries may refer to source records by identifier. Each journal line is embedded; do not treat as a SQL join. |
| `approvals` | `_id`, tenant/store, requestedBy, assigned/review state, target | User/target refs where declared; one request has embedded history if schema specifies. |
| `notifications` | `_id`, tenant/user, type, payload/read state | EMI notifications collection; distinct from `system_notifications`. |

Mounted API: `/api/emi`; controllers/services under `backend/src/emi/`. Frontend: Billing pages (sales, invoices, payments, stock, EMI, accounts, approvals, staff). See detailed route table in `API-to-database mapping` below.

### Assistant, channel queue, and system operations

| Collection | Important fields | References / behavior |
|---|---|---|
| `assistantrequests` | `_id`, requestId, idempotencyKeyHash, status, taskResults[], reply, timings, expiresAt | Embedded task results; TTL index on expiresAt. No user FK declared in the request schema. Assistant request status/result lifecycle. |
| `assistantdays` | `_id`, date, counts/tokens/cost/latency buckets/provider stats | Unique daily aggregate key in assistant stats; embedded metrics. |
| `assistantstatuses` | `_id`, key, lastSuccess{}, lastError{} | Singleton-style status document; last success/error are embedded. |
| `whatsappaiusages` | `_id`, user/phone/window usage fields | AI quota/rate tracking; inspect schema for concrete ref and uniqueness. |
| `whatsappbilldrafts` | `_id`, user/customer/context, items[], expiry/status | Draft bill items embedded; API/worker lifecycle in WhatsApp bill service. |
| `whatsappbilljobs` | `_id`, status, payload, retry/lock timing, result | Durable WhatsApp bill queue record; payload embedded. |
| `whatsappwebhookjobs` | `_id`, status, payload, retry timing, dedupe keys | Durable webhook queue; incoming payload embedded. |
| `whatsappwebhooklocks` | `_id`, lock key/owner/expiry | Lease/lock record; no business-entity FK assumed. |
| `reserved_emails` | `_id`, email, previousUserId, reason | previousUserId -> User, optional; preserves email uniqueness after deletion. |
| `system_incidents` | `_id`, shopId/userId, title, category, severity/status, fingerprint, requestId | User refs for shop/owner/assignee. One incident to many error events, audit logs, notifications. |
| `system_error_events` | `_id`, incidentId, requestId, route/status/duration, metadata | incidentId -> Incident. Many events per incident. metadata is Mixed. |
| `system_audit_logs` | `_id`, actorUserId, incidentId, action/status transition | actorUserId -> User; incidentId -> Incident. Many audit entries per incident. |
| `system_notifications` | `_id`, incidentId, recipient role/user, eventType, readAt | incidentId -> Incident; recipientUserId -> User optional. |
| `system_health_checks` | `_id`, serviceName, status, latencyMs, checkedAt, metadata | No FK. Metadata is Mixed; time series-like check documents. |
| `whatsappInvoicePdfs.files` | GridFS `_id`, filename, length, uploadDate, metadata | GridFS file metadata; chunks stored separately. |
| `whatsappInvoicePdfs.chunks` | GridFS `files_id`, n, data | `files_id` -> GridFS files `_id`; one file to many chunks. Created by GridFS, not a Mongoose business model. |

## Relationship legend and cardinality

- `A ||--o{ B` in the Mermaid ER files means one A can be referenced by zero or many B documents; B's ObjectId ref gives the many-to-one direction.
- `A ||--|| B` is only used where the code's unique key or one-to-one shape supports it. Optional User subscription -> last invoice is not a one-to-one constraint because invoices can recur.
- Embedded child records use an annotation such as `items[] (embedded)` and are not separate MongoDB collections or foreign-key joins.
- Many-to-many patterns exist through embedded reference arrays rather than junction collections: `announcements.recipients[]` links announcements and users, `users.emiRoles[]` assigns users to stores/custom roles, and `orders.items[].productId` links orders and products. These are embedded links, not standalone join collections.
- `messages.conversationId` is indexed but has no schema `ref`; map as an application association. No population guarantee.
- The separate order and invoice concepts represent different modules. A store order may point to an EMI `Invoice` through `invoiceId`; that does not mean every invoice must have an order.

## API-to-database mapping

This mapping is at router namespace/module level; exact handler verbs are defined in the route files. The collection flowchart templates deliberately avoid claiming that all four CRUD verbs exist for each collection.

| API surface | Route/controller/service | Collections read/written (evidenced module responsibility) | Frontend entry points |
|---|---|---|---|
| Auth | `/api/auth`; auth routes/controller/service, 2FA, verification | users; reserved_emails on deletion/reservation paths | Register, Login, Forgot/Reset Password, Verify Email, TwoFactorStep |
| Profile/users | `/api/users`; user routes/controller/service | users; related user-owned channel/profile settings | AccountSettings, ProfileSettings, ChannelSettings |
| Customers | `/api/customers`; customer controller/service | customers, internalnotes; users for scope/verification | Customers, CustomerDrawer, NewSale/EMI customer selection |
| Conversations/messages | `/api/conversations`, `/api/messages`; conversation/message services | conversations, messages, customers, users; WhatsApp queue models on webhook paths | Messages, inbox features, ChatThread/Composer |
| Channel integrations | `/api/whatsapp`, `/api/instagram`, `/api/facebook`; channel/inbound services | users channel config, customers, conversations, messages, orders/products as applicable; WhatsApp jobs/locks/drafts/AI usage | ChannelSettings, Messages, Products, Orders |
| Products | `/api/products`; Product controller/service, embeddings | products; users scope | Products, ProductFormModal, NewSale |
| Orders | `/api/orders`; Order controller/service | orders, customers, products, users; invoices for retail bridge | Orders, OrderDrawer, EmiPayment |
| Analytics | `/api/analytics`; analytics/report services | reads users, customers, messages, orders, products and EMI records depending on report | Analytics, Dashboard, admin analytics |
| Platform billing | `/api/subscriptions`, `/api/webhooks`, `/api/admin` billing router | plans, platforminvoices, platformpayments, paymentevents, platformrefunds, subscriptionevents, billingcounters, users | PlanBilling and admin billing pages |
| EMI & billing | `/api/emi`; sales/admin/super routes and EMI services | tenants, stores, settings, counters, customroles, inventoryitems, invoices, payments, emicontracts, emiinstallments, nbfcpartners/cases, journalentries, approvals, notifications; customers/users/orders | Billing pages and admin EMI pages |
| System Guardian | `/api/admin/guardian`; health/incident/audit/recovery services | system_incidents, system_error_events, system_audit_logs, system_notifications, system_health_checks; users for authorization/actor | SystemHealth, IncidentCenter, IncidentDetails, AuditLogs, GuardianNotifications |
| Assistant | `/api/assistant`, `/api/admin/assistant`; assistant service/task executor | assistantrequests, assistantdays, assistantstatuses; business reads through domain services | Chatbot and AdminAssistant |

For per-collection create/read/update/delete API evidence, open `diagrams/collections/<collection>.mmd` and then verify the named route module. `N/A` means a support, counter, queue, aggregate, or GridFS collection without an ordinary user-facing CRUD route. `UNKNOWN` is used where model existence is clear but a route verb or direct frontend consumer was not verifiable from the current mapping.

## CRUD and collection flow index

The per-collection Mermaid files show the model, its module/service, API surface if applicable, caller class (frontend, webhook, worker, or scheduled process), and direction of data movement. They are deliberately collection-specific but represent a module-level path. For exact method and handler names use `backend/src/<module>/routes` and trace controller/service calls; the diagram's `UNKNOWN` marks areas not exhaustively linked at handler level.

## Auth and access summary

1. Registration writes `users`; email/phone verification tokens/codes are stored on the user document as hashed or selected-out fields. Password reset fields also live on `users`.
2. Login validates password and verification/approval requirements, may require 2FA, then signs JWT. Tokens are not stored as session documents in the declared model set.
3. Auth middleware verifies JWT and loads/attaches identity. Password-change timestamps, staff auth version/active status, and admin-panel password timestamp are additional invalidation gates where the routes apply them.
4. Admin middleware enforces platform role/admin level. EMI RBAC checks roles and tenant/store scope through `users`, `tenantId`, `emiRoles[]`, stores/tenants, and custom roles.
5. Business data access generally filters by `userId` or tenant scope; do not assume every legacy query is tenant-filtered without reviewing its handler.

## Database and application topology

`backend/src/db/connection.js` connects Mongoose using `MONGODB_URI`, attempts local Mongo startup for configured port 27018, and ensures a default super-admin record. `backend/src/app.js` mounts Express routers, security/rate-limit/Guardian middleware, connects DB, and starts queues after the connection unless disabled. Docker Compose defines API + worker + Redis + Nginx; the database is external to that Compose file. Redis/BullMQ is used for asynchronous work when enabled. Mongo stores business data, queue job metadata and leases, Guardian records, and GridFS documents. Uploads also use a filesystem path; product image integrations include Cloudinary.

## Source pointers

- Core models: `backend/src/models/*.model.js`
- Platform billing: `backend/src/billing/models.js`, `backend/src/billing/routes.js`
- EMI: `backend/src/emi/models/*.js`, `backend/src/emi/routes/`, `backend/src/emi/services/`
- System Guardian: `backend/src/modules/systemGuardian/models/`, routes and services
- Assistant: `backend/src/assistant/request.model.js`, `stats.js`, `routes.js`, `service.js`
- API mount points: `backend/src/app.js`
- Deployment: `docker-compose.yml`, `deploy/nginx.conf`
- Frontend pages/services: `frontend/src/pages/`, `frontend/src/features/`, `frontend/src/services/`
- Original field inventory/index and RBAC narrative: `DATABASE_ARCHITECTURE_DESIGN.md` (validate legacy sections against current code before treating as current).
