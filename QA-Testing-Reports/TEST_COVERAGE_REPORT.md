# Test Coverage Report

## Automated test inventory

- 26 backend test files after adding production-bootstrap and Guardian-drain regressions.
- Final test runner count: 123 tests; all 123 passed, none failed or skipped.
- Coverage by scenario: unit/domain arithmetic and rules; HTTP/API integration with MongoDB; role and tenant access; webhook signing/idempotency; queue behavior; PDF output; selected real-time behavior.
- Frontend automated test files/framework: none found in `frontend/package.json` or `frontend/src` during discovery. No line/branch coverage tool is configured.

## Code coverage

No coverage instrumentation/report was configured or run. Do not interpret 120 passing cases as a percentage or proof every API/module is covered.

## Critical untested areas

- Browser UI and accessibility; production-like SMTP/MSG91/Meta/Razorpay/Cloudinary/LLM interactions.
- Full route-by-route negative and boundary permutations; complete API contract conformance.
- Replica-set transaction rollback, production data integrity, backup restore and failover.
- Deployed TLS/CORS/proxy/security settings, performance and load.
- Worker crash/restart behavior and Redis-backed queue operation under load.
