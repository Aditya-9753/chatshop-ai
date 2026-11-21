# ChatShop AI: Project Context for an LLM

> **Purpose of this file:** Give an AI model everything it needs to understand what this product is, who it is for, what problem it solves, what is already built, how it is built, and where the gaps are, so it can give specific, realistic suggestions for future development.
>
> **Snapshot:** November 2026. Branch `GST-AI`. Snapshot of the code, not a roadmap. Items marked **(gap)** or **(idea)** are not built.

---

## 1. One-paragraph summary

**ChatShop AI** is a multi-tenant SaaS for small and medium **Indian retailers** (mobile shops, kirana/grocery, garments, electronics, cement and building material, etc.). Retailers take orders over **WhatsApp, Instagram DMs and Facebook Messenger**, and also sell at the **counter**. ChatShop puts all three chat channels into **one inbox**, links each chat to a **customer, catalog and order**, and then handles the **back-office side that Indian shops need**: **GST tax invoices**, **EMI (instalment) sales**, **pay-later / udhaar** credit, IMEI-level stock, staff roles and approvals. A built-in **AI assistant** (Claude or Gemini, with a rules-based fallback) answers questions about the product on the marketing site.

**Short version:** *"WhatsApp inbox + CRM + GST billing + EMI/credit management for Indian shops, sold as a monthly subscription."*

---

## 2. The problem we are solving

| Pain for an Indian shop owner | How ChatShop addresses it |
|---|---|
| Customers message on WhatsApp, Instagram and Facebook; the owner juggles three apps and loses orders | One unified, real-time inbox with sent/delivered/read ticks |
| Orders are taken in chat but written in a notebook or lost | Orders created from the chat, tied to the customer, with payment status (COD / UPI / Razorpay) |
| Same customer appears on several channels as different people | Customers are matched across channels, with tags, notes, order history and total spend |
| GST invoicing is manual, error-prone and legally required | GST-compliant invoices (CGST + SGST intra-state, IGST inter-state), printable |
| Phones and electronics are sold on EMI/credit, tracked in registers | Shop EMI with schedules, late fees, days-past-due tracking and automated WhatsApp reminders |
| Kirana and trader shops give credit ("udhaar") and chase payments by hand | Pay-later sales with due dates and automatic reminders |
| Phone stock must be tracked by IMEI | Per-store stock down to the IMEI |
| Owners can't give staff safe, limited access | Staff roles (Store Admin, Cashier, Accountant, Collection Agent, or custom roles) with an approval flow |
| Existing global tools (Zoho, Shopify, WATI, Interakt) are either expensive, not India-GST-native, or don't combine chat with billing and EMI | One product, priced in rupees (Starter ₹499/mo, Business ₹1,249/mo, Premium ₹4,000/mo, plus a ₹10,000 one-time "Done for you" setup) |

**Target user:** the shop owner (non-technical, often Hinglish-speaking, mobile-first) and their staff.

**Business model:** a subscription with a 14-day free trial, sold in plan tiers. A one-time white-glove setup plan exists. Plans are stored in the database, so the Super Admin can add or change them.

---

## 3. Who uses the system (roles)

There are four levels of access:

1. **Visitor**: lands on the marketing site and can chat with the AI assistant.
2. **Shop owner (tenant "user")**: owns one shop account; connects channels; manages customers, products, orders, billing and staff.
3. **Shop staff**: `STORE_ADMIN`, `CASHIER`, `ACCOUNTANT`, `AGENT` (collection agent), or `CUSTOM` roles the owner defines. Each sees only the work for their role. Some actions need owner approval.
4. **Platform admins**: each shop can have its own **Shop Admin** who sees only that shop. The **Super Admin** runs the whole platform: shops, plans, platform billing, audit log, backups, impersonation, other admins, and EMI access approval.

---

## 4. Tech stack

**Backend** (`/backend`, Node.js, CommonJS)
- Express 4, MongoDB with Mongoose 8
- Socket.io for real-time inbox events (JWT-authenticated; each user joins a room `user:<id>`)
- JWT auth, bcrypt, `otplib` two-factor login, express-validator and zod validation
- Helmet, CORS, express-rate-limit, Meta webhook signature verification
- node-cron background jobs (EMI overdue, WhatsApp reminders, platform billing expiry)
- Razorpay (payments), Cloudinary + Multer (uploads), Nodemailer (email)
- AI: `@anthropic-ai/sdk` (Claude) and `@google/genai` (Gemini)
- Tests: Node's built-in test runner with supertest (`backend/tests/*.test.js`)

**Frontend** (`/frontend`)
- React 18, Vite 5, React Router 7, Tailwind CSS 4
- Recharts for charts, Radix UI primitives, `cmdk` command palette (Ctrl+K), Sonner toasts, Lucide icons
- Dark and light theme; Inter and JetBrains Mono fonts

**External integrations:** WhatsApp Cloud API, Instagram Graph API, Facebook Messenger API, Razorpay, Cloudinary, SMTP email, Anthropic API, Gemini API.

---

## 5. Architecture overview

```
 Customer (WhatsApp / Instagram / Facebook)
          │  Meta webhooks (signature verified)
          ▼
 ┌───────────────────────────── Express API (/api/*) ─────────────────────────────┐
 │ routes → controllers → services → Mongoose models                              │
 │                                                                                │
 │  Core CRM        auth, users, customers, conversations, messages,              │
 │                  products, orders, analytics                                    │
 │  Channels        whatsapp, instagram, facebook (+ inbound.service dedupes)      │
 │  /api/emi        EMI & Billing: GST invoices, stock, EMI, pay-later, staff,     │
 │                  approvals, payments, settlement, reports (multi-tenant,        │
 │                  tenantScope plugin, RBAC middleware)                            │
 │  /api/subscriptions, /api/webhooks   Platform billing (plans, Razorpay)         │
 │  /api/admin, /api/admin/assistant    Shop Admin and Super Admin tools           │
 │  /api/assistant                      Website AI assistant                       │
 └───────────────┬─────────────────────────────────────┬──────────────────────────┘
                 │ MongoDB                              │ Socket.io rooms
                 ▼                                      ▼
          Tenant-scoped data                    React app (live inbox updates)
```

Key design choices an LLM should know:
- **Multi-tenant:** the `userId` (shop) scopes almost every query. The EMI module also uses a `tenantScope` Mongoose plugin and a Store entity, so one shop can have several stores.
- **Money is stored in paise (integers)**, not floats. See `backend/src/emi/domain/money.js`.
- **One revenue definition** (`backend/src/utils/revenue.js`): orders that are `paid` and not `cancelled`, counted on creation date. Dashboard, analytics and admin all reuse it.
- **Domain logic is separated from I/O:** pure functions in `emi/domain/` (EMI math, GST, ledger, overdue, MDR) are unit-tested independently of Express.
- **Background jobs run on one server only** (`EMI_CRON=off` on the others).

---

## 6. Feature inventory (what is built today)

### 6.1 Authentication and account security
- Register with email verification; login; forgot and reset password (tokens)
- JWT sessions; password-change invalidates old tokens
- Two-factor (TOTP) setup, enable, disable and login
- Login rate limiting; role-based guards (`protect`, `isAdmin`, `superAdminOnly`, `ownerOnly`, `shopAdminGate`)
- Subscription gate (`checkSubscription`) on paid features

### 6.2 Unified inbox (Messages)
- WhatsApp, Instagram DMs and Facebook Messenger in one place
- Real-time delivery via Socket.io (`message:new`, `message:status`)
- Sent / delivered / read ticks, message retry, edit, delete, mark-as-read
- Conversation list with search, status (open and closed), assignment to a team member, and tags
- **Quick replies** (canned responses), **internal notes** on customers, **broadcast** messages, voice-note recorder, customer side panel
- Webhook verification plus Meta signature check; dedupe of inbound messages

### 6.3 Customers
- CRUD, block and unblock, cross-channel matching, platform filter
- Tags (VIP, First Time, Inactive, Returning, High Value, Needs Follow-up), notes, order history, lifetime spend
- Customer drawer and form UI; KYC endpoint in the EMI module

### 6.4 Product catalog
- CRUD, categories, price, stock, active flag, images (Cloudinary), grid and list views
- Low-stock threshold (≤ 5) feeding dashboard alerts
- Per-product GST rate; seed scripts including sample product images

### 6.5 Orders
- Create from chat or at the counter; statuses `pending → confirmed → processing → shipped → delivered` (or `cancelled`)
- Payment status (paid / unpaid) and methods (COD / UPI / Razorpay); order drawer and printable invoice
- Stats endpoint; CSV export
- Orders can be paid on **Shop EMI** (`EmiPayment.jsx`)

### 6.6 Dashboard and analytics
- **Overview:** KPI cards (revenue, orders, new customers, median response time, conversion rate) with sparklines and period-over-period deltas, revenue per day chart, messages by channel, recent activity feed, a "Needs attention" panel (unanswered chats, pending orders, low stock), channel-connection status, onboarding checklist, announcements
- Range selector on the Overview: **7D / 30D / 90D / 1Y** (default 7D). Added after orders dated months ago showed as 0
- **Analytics page:** report for any date range compared with the previous equal-length period; daily series; channel split; top products; top customers
- Single source of truth for reporting: `backend/src/services/report.service.js`

### 6.7 EMI and Billing module (India-specific, the main differentiator)
Mounted at `/api/emi`, with its own sidebar section ("EMI & Billing") and pages in `frontend/src/pages/billing/`.
- **GST engine:** inclusive and exclusive pricing, CGST/SGST vs IGST by place of supply, odd-paisa handling so halves always add up
- **Counter sales / checkout:** preview then commit; sale rules per store
- **Invoices:** numbered, printable, cancel-request flow; invoice detail page
- **Stock:** per-store inventory with **IMEI** tracking for phones
- **Shop EMI:** instalment schedules, preview, payments, **foreclosure quote and foreclose**, late fees, waiver requests (approval-gated), follow-ups, assignment to collection agents
- **Pay-later (udhaar):** due dates, dues list, per-invoice reminders
- **Payments and settlement:** payment records, card/UPI settlement, MDR (merchant discount rate) logic, gateway webhook (HMAC-SHA256 signed)
- **Reports and accounts:** GST summary, ledger and postings (double-entry style), accounts page
- **Staff and RBAC:** Store Admin, Cashier, Accountant, Collection Agent, owner-defined custom roles; approval queue; "My Work" dashboard per role; multi-store
- **Settings** at tenant and store level with an "effective settings" resolver
- **Background jobs:** daily 09:00 IST overdue job (days-past-due, late fees, reminders); every 5 minutes it sends queued WhatsApp reminders
- Super-admin side: shops request EMI access, which the ChatShop team approves

### 6.8 Platform billing (ChatShop charging its own customers)
- Plans in the database (Starter, Business, Premium, Done-for-you one-time), editable by Super Admin
- Subscriptions: start, cancel, resume, 14-day trial, expiry and renewal-reminder job (02:30 IST)
- Platform invoices (with GST if the platform is GST-registered), payments, refunds, Razorpay checkout, webhook, revenue export, void and sync

### 6.9 AI assistant ("ChatShop AI") on the website
- Provider selectable via `ASSISTANT_PROVIDER` = `claude` | `gemini` | `off`; first key found wins when unset
- Claude (`claude-opus-5-5`, low effort, prompt-cached, safety-decline fallback) or Gemini (tries several models in order when one is busy)
- **Rules-based fallback** when there is no key or the AI call fails, so the widget never goes dead
- Answers **only** from a "what we do today" fact sheet (`assistant/knowledge.js`) plus live plan prices and support contacts, and replies in English, Hindi or Hinglish
- Super Admin gets an AI Assistant status page with a test chat
- Per-shop AI config endpoint exists (`PUT /api/users/ai-config`)

### 6.10 Admin and Super Admin tools
- Shop Admin: sees only their shop's orders, customers, products, conversations, users and activity
- Super Admin: system status, trends, platform settings, create shop, broadcast and announcements, CSV exports, DB backup, cache clear, **audit log**, **impersonate**, extend subscription, manage admins and admin-panel config, platform billing view
- Security page, accounts and records views

### 6.11 Marketing site
- Landing page with feature visuals, pricing from live plans, contact, and the AI chat widget (`Chatbot.jsx`)

### 6.12 Quality and security
- 17 backend test files: billing domain, EMI domain/API/credit/random amounts, messaging, realtime, report, shop admin, super admin, admin levels, assistant, password, platform billing, regressions
- Meta webhook signature verification; tokens never sent to the browser; hashed passwords; audit logging; rate limiting; Helmet

---

## 7. Data model (main collections)

| Area | Collections / models |
|---|---|
| Core CRM | `User` (shop owner, channel configs, subscription, staff), `Customer`, `Conversation`, `Message`, `InternalNote`, `Product`, `Order` |
| Platform | `PlatformSettings`, `Announcement`, `AuditLog`, `Plan`, platform invoices and payments (in `billing/models.js`) |
| EMI and billing | `Tenant`, `Store`, `Setting`, `Counter` (invoice numbering), `CustomRole`, `InventoryItem`, `Invoice`, `Payment`, plus EMI and finance models |

All business data carries the shop's `userId` or `tenantId`.

---

## 8. Repository map

```
backend/
  server.js, seed*.js
  src/
    app.js                  Express setup and route mounting
    controllers/ services/ routes/ models/   Core CRM (layered)
    assistant/              Website AI (knowledge, rules, service, stats)
    billing/                Platform subscription billing
    emi/                    EMI & Billing (domain, models, routes, services, jobs, RBAC)
    realtime/socket.js      Socket.io
    middleware/ utils/ db/
  tests/                    Node test runner + supertest
frontend/src/
  pages/                    Dashboard, Messages, Orders, Customers, Products, Analytics,
                            Settings, Landing, auth pages, billing/*
  features/                 inbox, orders, customers, products, settings, billing,
                            admin, dashboard, platformBilling, marketing
  components/ui, charts, landing, marketing, auth
  services/ config/ context/ hooks/ utils/ layouts/
docs/  summary/             Older guides (some describe the early CRM-only version)
```

---

## 9. Known gaps, risks and honest limitations

These are what a reviewer should weigh when proposing next steps:

1. **AI is only on the marketing site.** The shop-facing AI (auto-reply to customers, suggested replies, order extraction from chat) is promised in plan copy ("AI replies when they launch") but not built. This is the biggest product gap given the name.
2. **Overview defaults to the last 7 days**, so a quiet shop sees zeros. The range selector helps, but there is no "all time" option or empty-state guidance **(gap)**.
3. **Instagram and Facebook** are connected and receive webhooks; capabilities are narrower than WhatsApp (no templates, 24-hour window rules not clearly enforced in the UI) **(gap)**.
4. **WhatsApp template messages** and the 24-hour customer-service-window rule: broadcast and reminders to customers outside the window need approved templates. Template management UI is not evident **(gap)**.
5. **Docs drift:** README and `summary/*.md` describe the early CRM-only product and partly disagree with the current code.
6. **Mixed languages in code:** some error messages are Hinglish (e.g. "Signature galat hai"); there is no i18n layer for the UI **(gap)**.
7. **No offline or mobile app**; the web UI is responsive but shop owners are mobile-first **(idea: PWA)**.
8. **Observability:** logging uses morgan and console; no structured logs, error tracking or metrics dashboard **(gap)**.
9. **Background jobs use in-process `node-cron`** on a single designated server; no queue (BullMQ, etc.), retries or dead-letter handling beyond what the EMI notify service does **(gap)**.
10. **No CI pipeline** or frontend tests visible; backend tests exist, but frontend has none **(gap)**.
11. **E-way bill and GSTR filing exports** are not present; the GST summary exists but not government-format exports **(gap)**.
12. **Catalog:** no variants, bulk import and export UI, or barcode scanning **(gap)**.
13. **Rate limiting and the 2FA** apply to the owner flow; staff-level security (session management, device list) is limited **(gap)**.

---

## 10. Candidate directions (starting points, not commitments)

Ranked roughly by value to a small Indian retailer:

1. **Shop-facing AI copilot:** suggested replies from the shop's catalog, prices and stock; draft an order from a chat ("2 kg sugar, 1 oil") for one-tap confirmation; auto-reply after hours; Hinglish-aware. Keep a human-in-the-loop toggle.
2. **WhatsApp commerce depth:** catalog and product messages, interactive buttons and lists, UPI payment links, template management, 24-hour window handling, click-to-WhatsApp ad tracking.
3. **Collections automation:** smarter reminder cadences for EMI and udhaar (promise-to-pay, escalation), per-agent collection routes, recovery analytics.
4. **Compliance exports:** GSTR-1 and GSTR-3B-ready exports, e-invoice and e-way bill hooks, Tally export.
5. **Customer intelligence:** segments (RFM), win-back campaigns, repeat-purchase prediction, churn risk; tie to broadcasts.
6. **Inventory:** low-stock auto-reorder suggestions, supplier purchase orders, barcode and IMEI scanning from the phone camera, batch and expiry for grocery.
7. **PWA or mobile app** with push notifications for new messages and due payments.
8. **Platform hardening:** job queue with retries, structured logging and error tracking, CI with frontend tests, backups on a schedule, per-tenant rate limits.
9. **Onboarding:** guided WhatsApp Cloud API connection (the biggest drop-off risk), sample data, a vertical-specific preset (mobile shop vs kirana vs garments).
10. **Growth features:** referral program, in-app plan upgrade prompts tied to usage, reseller or agency accounts.

---

## 11. Constraints a good suggestion should respect

- **Audience:** non-technical Indian shop owners; simplicity beats configurability. Hinglish and Hindi support matters.
- **Cost:** pricing is low (₹499 to ₹4,000 per month), so per-message AI and WhatsApp costs must fit those margins. Prefer cheap or low-effort models, caching and rule-based fast paths.
- **Compliance:** GST accuracy and money correctness are non-negotiable (integer paise, audit trail). WhatsApp Business policy and Meta platform rules apply.
- **Multi-tenancy:** any new feature must be tenant-scoped and permission-checked by role.
- **Stack continuity:** Node, Express, MongoDB, React, Tailwind. Suggestions that introduce a new language or datastore need strong justification.
- **Small team:** favor incremental changes that reuse existing services (`report.service`, `emi/domain`, `assistant`) over rewrites.

---

## 12. Questions to ask or answer when advising on this project

- Which vertical should we win first (mobile shops with EMI, kirana with udhaar, or general retail)?
- What is the activation funnel: how many signups connect a WhatsApp number, and how many send their first message?
- What is the per-shop cost of AI and WhatsApp conversations against the plan price?
- Which of the gaps in section 9 is blocking sales or retention today?

---

## 13. How to run (for reference)

```bash
# Backend
cd backend && cp .env.example .env   # set MONGODB_URI, JWT_SECRET, RAZORPAY_*, META tokens, ANTHROPIC_API_KEY or GEMINI_API_KEY
npm install && npm run dev            # also: npm run seed, seed:emi, seed:billing; npm test

# Frontend
cd frontend && npm install && npm run dev   # Vite dev server (default http://localhost:5173)
```
