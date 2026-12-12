# Functional Testing Report

## Execution summary

`backend/npm.cmd test`: **123 passed, 0 failed, 0 skipped** on local MongoDB, with per-process throwaway database names. Tests cover actual Express endpoints and Mongoose persistence for representative critical flows.

## Verified journeys and behaviors

- Authentication: registration/login, password casing/whitespace, wrong password, forgot/reset (one-use and expired), verification token/OTP expiry and attempt caps, 2FA challenge/session separation, password-change session invalidation.
- Roles/tenants: platform Super Admin vs limited Admin, shop admin scoping, staff approval/custom roles, shop isolation, admin restrictions and impersonation boundaries.
- CRM / commerce: order tax/discount data, product image upload and serving, order restrictions, report range validation, tenant-scoped messages and selected CRUD.
- Messaging: signed inbound webhook and durable queue, idempotent redelivery, retry after transient failure, incoming thread creation, provider send success/failure, read receipts, explicit opt-in, invoice document/quote flows.
- Billing/EMI: checkout/test gateway lifecycle, payment webhook signature and event dedupe, invoice/payment/refund/credit note, plan limits, sales/IMEI/stock, EMI schedule/late fees/ledger, approvals, collections, NBFC payout and role restrictions.
- Assistant/operations: answer fallback/provider failure behavior, planner dependencies, vector-search gating, token vault integrity, Guardian incident history.

## Observed environment behavior

- Email verification delivery logs a clear not-configured failure in this environment. Tests validate API flows without delivering external email; SMTP delivery itself is not passed.
- Test logs include expected negative-path errors. A teardown race in asynchronous Guardian capture was fixed by draining pending captures before dropping the test database; a focused regression test and the full suite pass.
- Full journeys involving real UI/browser, production messages, email/SMS delivery, external payment settlement, or transaction-capable replica-set semantics were not completed.

## Status

Backend critical workflows: **PASS within suite scope**. Whole-product end-to-end: **PARTIAL** because UI and external service journeys are unverified.
