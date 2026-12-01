# Database Audit

## Scope and evidence

Reviewed Mongoose model definitions under `backend/src/models`, `backend/src/billing/models.js`, `backend/src/emi/models`, `backend/src/assistant`, and `backend/src/modules/systemGuardian/models`. Backend integration harness calls `syncIndexes()` on each test model and uses a unique throwaway database per process. It does not inspect or alter the configured application database.

## Collections / domains

| Domain | Model groups | Main relationships / scope |
|---|---|---|
| CRM | User, Customer, Conversation, Message, Order, Product, InternalNote, Announcement, AuditLog, PlatformSettings, ReservedEmail | Shop/user ownership; customers anchor conversations, messages, notes and orders |
| Messaging jobs | WhatsAppAIUsage, WhatsAppWebhookJob, WhatsAppWebhookLock, WhatsAppBillJob, WhatsAppBillDraft | Tenant and idempotency keys; job state/retry/lock fields |
| SaaS billing | Plan, PlatformInvoice, PlatformPayment, PaymentEvent, PlatformRefund, SubscriptionEvent, BillingCounter | Merchant, invoice, payment, provider event, refund references |
| Store EMI | Tenant, Store, Setting, Counter, CustomRole, InventoryItem, Invoice, Payment, EMIContract, EMIInstallment, NBFCPartner, NBFCCase, JournalEntry, Approval, Notification | Tenant and store IDs; contract/installment/payment/ledger/inventory relations |
| Assistant | AssistantRequest, AssistantDay, AssistantStatus | Request/idempotency lifecycle and aggregate daily status |
| Guardian | Incident, ErrorEvent, HealthCheck, GuardianNotification, GuardianAuditLog | Incident/event/notification/audit references and retention state |

## Constraints and integrity observations

- Unique and compound tenant indexes exist for user email, invoice/contract numbering, installments, receipts, inventory IMEI, platform invoice/payment/event/refund references, plan versions/current plan, tenant/store keys, custom roles, conversations and webhook job/idempotency state.
- Several write workflows enforce idempotency at both request handling and database-index level; platform billing and EMI API integration tests exercise duplicate payment/sale handling and ledger invariants.
- Test setup synchronizes indexes before API tests and successful tests verify selected resulting records and calculated balances.
- Required/default/type/enum rules are defined in schemas; static inspection is not a live production data validation.

## Runtime checks and limits

- Passed: integration tests against unique `chatshop-test-*` databases on local MongoDB; indexes synchronized; EMI balances/ledger, stock restoration, payment idempotency and tenant isolation verified by selected workflows.
- Not tested: production database schema/index drift, duplicate/orphan records, actual record volumes, slow-query profile, backup restore, failover, and production connection pool.
- Transactions: local MongoDB was a standalone server. The suite passed, but this does not prove replica-set transaction/rollback behavior; `TEST_MONGODB_URL` supports a replica-set target and must be used to claim transaction-level verification.
- No destructive action was directed at the configured application database. Existing `chatshop-test-password` and `chatshop-test-report` databases were only inspected for metadata and left untouched.
