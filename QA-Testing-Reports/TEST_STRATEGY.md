# Test Strategy and Execution Order

## Safety and order

1. Inventory repository and existing test infrastructure (complete); preserve pre-existing untracked files.
2. Freeze the feature inventory/checklist (complete before executing tests or modifying product code).
3. Establish an isolated, disposable MongoDB target; confirm DB names remain limited to `chatshop-test-*` / `chatshop_test_*`. Never use `backend/.env`'s configured URI for tests.
4. Run deterministic backend domain/unit tests, then API integration tests serially; record exact command, result, timing and any blocker.
5. Build frontend and backend startup/config checks; inspect route coverage and schema/indexes.
6. Start local app only with isolated data and test integrations. Exercise browser journeys if available; do not treat source inspection as UI test.
7. Run safe security checks (authorization/validation/security headers/secrets scan without exposing values), DB consistency checks against test DB, and controlled local performance probes.
8. Fix only demonstrated defects, add regression coverage, rerun affected tests and relevant regression suite.
9. Complete reports and production-readiness decision based on evidence and unresolved blockers.

## Risk tiers

- **P0:** authentication, tenant isolation, payment/webhook integrity, EMI ledger, destructive admin/recovery.
- **P1:** CRM/product/order CRUD, messaging, subscriptions, roles, reporting.
- **P2:** public UX, analytics presentation, exports, AI fallback, responsiveness/accessibility.

## Required evidence per check

Case ID; module and role; preconditions; sanitized request/action; expected result; observed result; status (`PASS`, `FAIL`, `BLOCKED`, `NOT TESTED`); response/status and DB assertion where applicable; duration; environment target; defect ID if applicable. Do not record secrets, tokens, personal customer details, or unsupported coverage claims.

## Execution limitations

No production data, real provider message, or live payment is permitted. Meta, Razorpay, SMTP, SMS, AI provider, and cloud storage checks require sandbox/test credentials. Load checks must remain local and low volume. UI checks require a running frontend and test account; current frontend package has no automated browser test framework.
