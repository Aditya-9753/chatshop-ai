# Regression Test Report

## Final regression run

- Command: `npm.cmd test` from `backend/`.
- Target: local MongoDB at loopback with per-process uniquely suffixed disposable test databases.
- Result: **123 tests, 123 passed, 0 failed, 0 skipped**, approximately 104 seconds.
- Coverage includes existing auth, billing, messaging, EMI, admin, analytics/report, assistant, token vault, Guardian, realtime and regression suites plus production-bootstrap and Guardian-drain regressions.
- The final run occurred after production bootstrap hardening, unique test DB naming, and Guardian capture draining.

## Build regression

- Command: `npm.cmd run build` from `frontend/`.
- Result: **PASS**; Vite production build completed and emitted route chunks.

## Limits

This is not a full deployed-system regression. Browser UI, production DB, external integrations, Docker/Compose, replica-set transaction behavior, and load checks remain unverified.
