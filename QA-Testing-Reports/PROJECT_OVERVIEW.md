# Project Overview

## Discovery snapshot

- Repository: `D:\Testing-123-main`, branch `ai-assitiant` (working tree already contains untracked `docs/visual-documentation/` and `output/`; preserved).
- Initial discovery snapshot: 489 non-generated project files, 176 backend source files, 146 frontend source files, and 24 backend test files. At final reporting, two regression test files were added. Generated output, installed dependencies, and git internals excluded from source counts.
- Frontend: React 18, React Router 7, Vite 5, Tailwind 4, Axios, Recharts, Socket.IO client.
- Backend: Node.js / Express 4, Mongoose 8 / MongoDB, JWT, bcryptjs, Nodemailer, Razorpay, Meta Graph APIs, Cloudinary, Gemini/Anthropic, Socket.IO, Redis/ioredis, BullMQ, node-cron.
- Runtime topology: Vite static frontend (deployment config varies); Express API; MongoDB; Redis; separate worker; Nginx reverse proxy in Docker Compose.
- No root package manifest. Backend test command is `npm test` (`node --test`, serial); frontend scripts include `npm run build` but no frontend automated test script.
- Runtime config exists in `backend/.env` and is intentionally not reproduced here. Tracked examples are `backend/.env.example` and `frontend/.env.example`.

## Product areas identified

1. Public site, registration, login, email and phone verification, password recovery, profile, two-factor authentication.
2. Tenant CRM: customers, internal notes/tags, products, orders, analytics, reports.
3. Omnichannel messaging: WhatsApp, Instagram, Facebook, inbox, attachments, real-time updates, webhook processing and retries.
4. Store EMI and billing: sales, invoices, inventory/IMEI, EMI contracts, collections, approvals, payments, ledger, NBFC, reports and staff roles.
5. SaaS platform billing: plans, subscriptions, checkout/payment, invoices, refunds, revenue, admin reconciliation.
6. Platform administration: shops, users, role administration, dashboards, announcements, exports, backup, audit, impersonation.
7. Website AI assistant, WhatsApp assistant and product vector search/embeddings.
8. System Guardian: health checks, incidents, alerts, audit trail and recovery actions.

## Evidence boundary

This overview is based on repository inspection. It does not certify deployed behavior. Runtime tests, browser interaction, database data inspection, production environment review, and external provider checks are separately recorded in the relevant reports. External integrations must use sandbox/test accounts; production credentials and customer data are out of scope.
