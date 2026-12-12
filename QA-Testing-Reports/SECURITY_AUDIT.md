# Security Audit

## Verified controls

- Express uses Helmet, allowlisted credentialed CORS, API-wide rate limiting, raw-body capture for webhook HMAC checks and dedicated login/reset/verification limits.
- JWT middleware rejects challenge tokens as sessions, checks password-change time and staff authorization version, enforces disabled staff, and derives tenant/admin scope. EMI has explicit permission matrices and tenant scoping.
- Password handling uses bcryptjs; tests verify session revocation after password change. WhatsApp token-vault tests verify encryption/decryption and reject ciphertext authenticated with a different key.
- Messaging tests verify Meta signature rejection and profile output redacts channel access tokens. Razorpay webhook tests check signature and deduplicate event processing.
- Upload middleware limits file size to 10 MB and separates allowed image/audio/video/document MIME types by route. This is an allowlist check, not content sniffing validation.

## Finding and fix

**SEC-001 — High, fixed:** fresh production database bootstrap had literal fallback Super Admin and Admin-panel passwords when environment variables were missing. Source review confirmed these were used in `connection.js` during startup. Changed bootstrap so production requires explicit `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `ADMIN_PANEL_PASSWORD`; missing values skip creation rather than creating a known-password account. Non-production defaults remain for local setup. Added regression tests in `backend/tests/securityBootstrap.test.js`.

## Remaining security validation

- No live role-by-role penetration exercise across every endpoint; API tests do verify representative cross-tenant and privilege boundaries.
- No dynamic XSS/CSRF/NoSQL injection scanner, dependency audit, TLS/proxy/deployment review, brute-force load, or file content-sniff test was performed.
- Actual secrets were not printed or included in reports. `backend/.env` key names were inspected without values; repository history/remote secret scanning was not performed.
- Production must provide unique high-entropy bootstrap secrets and secure JWT, webhook, token-encryption and gateway keys; deployed secret-manager state was not accessible/verified.
- CORS allowlist behavior and proxy-derived rate-limit identity were inspected in source but not tested against deployment ingress.

## Security status

Representative auth, signature, token-redaction, encryption and tenant tests pass. Production security posture remains **not fully verified** because deployment configuration and broad dynamic security checks were not available.
