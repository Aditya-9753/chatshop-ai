# Fixes Implemented

## QA-SEC-001: production admin bootstrap

- `backend/src/db/connection.js`: added environment-aware bootstrap config. Development retains documented local defaults. Production uses no password fallback; it requires configured bootstrap credentials before creating a new Super Admin and requires the panel password before initializing a missing panel credential.
- `backend/tests/securityBootstrap.test.js`: verifies production config has no fallback and explicit values are used; verifies non-production defaults remain.

## QA-TEST-001: isolated test database names

- `backend/tests/helpers.js`: appends a sanitized, per-process 12-character run ID to each fixed test DB name, keeping test databases separate between runs and below MongoDB's 63-character limit. Existing test databases were not changed.

## QA-OBS-001: Guardian capture teardown race

- `backend/src/modules/systemGuardian/services/detection.service.js`: tracks pending incident captures and exposes `drain()` for controlled shutdown/cleanup.
- `backend/tests/helpers.js`: drains pending captures before dropping the current throwaway test database.
- `backend/tests/guardianDrain.test.js`: proves teardown drain waits for asynchronous incident persistence.

## Retest

The final full backend suite passed all tests after these changes. Frontend build passed; no frontend source was changed.
