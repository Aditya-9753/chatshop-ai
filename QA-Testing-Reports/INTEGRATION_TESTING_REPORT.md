# Integration Testing Report

| Integration | Test evidence | Status |
|---|---|---|
| MongoDB / Mongoose | API suite against local MongoDB and throwaway databases; indexes synced; selected persistence and tenant checks pass | PASS for suite target; replica-set transactions and production DB not tested |
| Redis / BullMQ | Queue services and architecture inspected; test suite uses local/in-process paths; no Redis Compose service was available | NOT TESTED as deployed service |
| Meta WhatsApp | HMAC webhook, durable queue, retry, dedupe, message state, send failures and setup are exercised with test doubles | PASS for simulated behavior; live Meta API not tested |
| Instagram / Facebook | Routes and service code inspected; no live sandbox API call | NOT TESTED |
| Razorpay | Signature, amount/event dedupe and test-gateway invoice flow exercised in automated tests | PASS for simulated/signed tests; Razorpay sandbox not tested |
| SMTP / email | Password/reset and verification API flows tested; SMTP not configured, delivery errors logged | BLOCKED for delivery |
| MSG91 / SMS OTP | OTP validation/rate/expiry flows tested; no provider delivery config used | NOT TESTED for delivery |
| Gemini / Anthropic | Provider choice, success/failure/fallback tested with stubs | PASS for mock behavior; live model/data handling not tested |
| Cloudinary | Upload route tested for local product image; external storage not used | NOT TESTED |
| Socket.IO | Authentication and owner inbox event tests pass locally | PASS for tested local cases; deployed adapter/Redis failover not tested |
| Docker / Nginx | Configuration inspected; Docker Engine unavailable | BLOCKED for Compose deployment test |

No production credentials, real messages or live financial transactions were used.
