# Bug Report

## QA-SEC-001 — Predictable production bootstrap credentials (High, fixed)

- **Module:** Backend bootstrap / authentication.
- **Reproduction:** Start with an empty MongoDB and `NODE_ENV=production` while omitting admin bootstrap password variables; bootstrap path used hardcoded fallback values.
- **Expected:** Production must not create an account with public/default credentials.
- **Actual:** Code allowed creation using predictable password fallbacks.
- **Root cause:** `createDefaultAdmin` fell back to literals when env values were empty.
- **Fix:** Production bootstrap now requires explicit email and both passwords and skips creating a fresh admin when absent; regression tests added.
- **Severity/status:** High / fixed; tests rerun in final regression.

## QA-TEST-001 — Fixed database suffix exceeded MongoDB name limit (Medium, fixed)

- **Module:** Test harness.
- **Reproduction:** First complete-suite attempt appended a 32-character UUID to a long fixed test DB name; MongoDB rejected the 67-character name and the platform billing test file failed to initialize.
- **Expected:** Isolated test DB names within MongoDB's maximum 63 characters.
- **Actual:** DB connection logged `db name must be at most 63 characters`; the first run was interrupted before completion.
- **Root cause:** Initial safety suffix length was not bounded against longest test name.
- **Fix:** Harness now appends a sanitized 12-character per-run suffix; final complete suite passed.
- **Severity/status:** Medium / fixed.

## QA-OBS-001 — Guardian capture raced test database teardown (Low, fixed)

- **Module:** Tests / System Guardian error recording.
- **Reproduction:** During the full test run, some expected API error paths were followed by test teardown disconnecting Mongoose; Guardian emitted `captureError failed internally` with `MongoClientClosedError`.
- **Expected:** Teardown waits for pending error persistence or suppresses expected shutdown races.
- **Actual:** The diagnostic appeared in test stderr while all tests passed.
- **Root cause:** Monitoring middleware intentionally fires incident persistence without awaiting the response, while test cleanup immediately dropped and disconnected the database.
- **Fix:** Added a pending-capture drain in Guardian detection service; test teardown now waits for persistence before dropping the disposable DB. Added a focused async drain regression test.
- **Status:** Low, fixed for deterministic test cleanup; production request behavior remains fire-and-forget.
