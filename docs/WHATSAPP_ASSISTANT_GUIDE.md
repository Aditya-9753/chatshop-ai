# WhatsApp AI Business Assistant: How It Works and How to Switch It On

The WhatsApp Assistant lets a shop owner run their shop by chatting with **Converzi's own WhatsApp number**. They can ask about stock and sales, update inventory, make bills and get PDF reports, using text, photos or voice notes in Hindi, English or Hinglish.

> Where to find it: **Dashboard → Inbox → WhatsApp Assistant** (tabs: Setup, Requests, Changes & links)

**Contents**
1. [The big picture](#1-the-big-picture)
2. [Linking the owner's number (OTP)](#2-linking-the-owners-number-otp)
3. [What happens to every message](#3-what-happens-to-every-message)
4. [Asking a question (read)](#4-asking-a-question-read)
5. [Making a change (write + confirmation)](#5-making-a-change-write--confirmation)
6. [Photos and voice notes](#6-photos-and-voice-notes)
7. [Safety rules](#7-safety-rules)
8. [Activation checklist](#8-activation-checklist)
9. [Testing it](#9-testing-it)
10. [Troubleshooting](#10-troubleshooting)
11. [Where the code lives](#11-where-the-code-lives)

---

## 1. The big picture

There are **two different WhatsApp features** in Converzi. Don't mix them up:

| | Customer channels | WhatsApp Assistant (this guide) |
|---|---|---|
| Who chats | The shop's **customers** | The **shop owner** |
| Which number | The **shop's** own WhatsApp Business number | **Converzi's** one shared Assistant number |
| Purpose | Answer customers, take orders | Run the shop: stock, sales, bills, reports |
| Where in dashboard | Inbox → Messages, Settings → Integrations | Inbox → WhatsApp Assistant |
| Data | Customer inbox (Conversation, Message) | Separate collections (assistant*) |

```mermaid
flowchart LR
    Owner["📱 Shop owner<br/>(verified number)"] -- "Aaj kitni sale hui?" --> WA["WhatsApp<br/>(Meta Cloud API)"]
    WA -- "webhook" --> API["Converzi backend<br/>/api/assistant-whatsapp/webhook"]
    API --> AI["AI model<br/>(Claude or Gemini)"]
    AI -- "calls tools" --> Tools["Shop tools<br/>stock · sales · bills · orders · customers"]
    Tools --> DB[("MongoDB<br/>this shop's data only")]
    API -- "reply / buttons / PDF" --> WA
    WA -- "Aaj ki sale ₹12,400" --> Owner
    Dash["💻 Dashboard<br/>Inbox → WhatsApp Assistant"] -. "link number, settings, activity" .-> API
```

---

## 2. Linking the owner's number (OTP)

Before the assistant answers anyone, the owner must prove two things: that they own the **Converzi account** (they're signed in to the dashboard) and that they own the **phone** (they receive the code).

```mermaid
sequenceDiagram
    actor Owner
    participant Dash as Dashboard (Setup tab)
    participant API as Converzi backend
    participant Meta as WhatsApp (Meta)
    participant Phone as Owner's phone

    Owner->>Dash: Enter +91 98765 43210, click "Send code"
    Dash->>API: POST /business-assistant/link/request-otp
    API->>API: Check number not linked to another shop<br/>Check 60s cooldown, max 5 codes/hour
    API->>API: Make 6-digit code, store only its hash (5 min expiry)
    API->>Meta: Send approved OTP template
    Meta->>Phone: "Your Converzi code is 482913"
    Owner->>Dash: Type 482913, click "Verify and link"
    Dash->>API: POST /business-assistant/link/verify
    API->>API: Compare hash (max 5 tries)
    API-->>Dash: ✅ Linked
    API->>Meta: Welcome message
    Meta->>Phone: "✅ Your number is linked to Converzi…"
```

After this, messages from that number act **only on that owner's shop**. A number can be linked to only one shop at a time. Unlinking (Setup tab) stops it immediately.

---

## 3. What happens to every message

```mermaid
flowchart TD
    A["Owner sends a WhatsApp message"] --> B["Meta calls the webhook"]
    B --> C{"Signature valid?<br/>(X-Hub-Signature-256)"}
    C -- No --> X1["❌ 401, ignored"]
    C -- Yes --> D["✅ 200 to Meta immediately<br/>work continues in background queue"]
    D --> E{"Sender is a verified,<br/>linked number?"}
    E -- No --> X2["'This number isn't linked' reply<br/>(once a day), nothing stored"]
    E -- Yes --> F{"Assistant on & plan active?"}
    F -- No --> X3["Short note: switched off / renew plan"]
    F -- Yes --> G{"Already processed?<br/>(same WhatsApp message id)"}
    G -- Yes --> X4["Skip (Meta retry)"]
    G -- No --> H{"More than 20 msgs/min?"}
    H -- Yes --> X5["Skip (rate limit)"]
    H -- No --> I{"Message type"}
    I -- Text --> J["Text"]
    I -- Photo --> K["Download photo<br/>(check type & size)"]
    I -- Voice note --> L["Download audio → transcribe (Gemini)"]
    I -- Button tap --> M["Button id"]
    I -- Other --> X6["'Send text, photo or voice' reply"]
    J & K & L & M --> N{"Is this Confirm / Cancel<br/>for a pending change?"}
    N -- Yes --> O["Run or cancel THAT change<br/>(once only) + audit log"]
    N -- No --> P["AI agent<br/>(see sections 4 & 5)"]
    O & P --> Q["Reply on WhatsApp<br/>text · buttons · PDF"]
    Q --> R["Saved to Requests tab"]
```

---

## 4. Asking a question (read)

Reads run straight away. The AI never answers from memory: it calls a tool, and the tool reads that shop's real data.

```mermaid
sequenceDiagram
    actor Owner
    participant BE as Backend
    participant AI as AI model
    participant T as Tool: sales_summary
    participant DB as MongoDB

    Owner->>BE: "Is month ka revenue batao"
    BE->>AI: Message + list of allowed tools
    AI->>BE: call sales_summary(period = this_month)
    BE->>T: run for THIS shop only
    T->>DB: paid, non-cancelled orders this month
    DB-->>T: totals
    T-->>BE: revenue ₹1,84,000, 96 orders, top products…
    BE->>AI: tool result
    AI->>BE: "Is month ₹1,84,000 ki sale hui, 96 orders…"
    BE->>Owner: WhatsApp reply
```

**Read tools:** search_products, list_products, low_stock_products, sales_summary, pending_payments, business_summary, business_profile, list_orders, find_order, search_customers, customer_history, send_report_pdf, send_bill_pdf

---

## 5. Making a change (write + confirmation)

**Nothing changes until the owner confirms.** The AI only *prepares* a change. Converzi shows the exact summary (built by the backend, not written by the AI) with buttons.

```mermaid
sequenceDiagram
    actor Owner
    participant BE as Backend
    participant AI as AI model
    participant DB as MongoDB

    Owner->>BE: "Blue shirt ka stock 25 se 40 kar do"
    BE->>AI: message + tools
    AI->>BE: search_products("blue shirt")
    BE->>DB: find in this shop
    BE->>AI: Blue Shirt (id …, stock 25)
    AI->>BE: update_stock(id, newStock 40)
    BE->>DB: save PENDING action<br/>(exact values, expires in 10 min)
    BE->>Owner: "📦 Blue Shirt<br/>Current stock: 25 → New stock: 40<br/>[✅ Haan, kar do] [❌ Cancel]"
    Owner->>BE: taps ✅ (or types "haan")
    BE->>DB: pending → executing (atomic, once only)
    BE->>DB: set stock 40 ONLY IF still 25
    BE->>DB: audit log (before 25, after 40)
    BE->>Owner: "✅ Blue Shirt ka stock ab 40 hai."
```

### Life of a pending change

```mermaid
stateDiagram-v2
    [*] --> pending: AI prepares a change
    pending --> executing: Owner confirms (button or "yes")
    pending --> cancelled: Owner taps Cancel / says "no"
    pending --> superseded: Owner asks for a different change
    pending --> expired: 10 minutes pass
    executing --> executed: Success (+ audit log)
    executing --> failed: Error, e.g. stock changed meanwhile
    executed --> [*]
    cancelled --> [*]
    superseded --> [*]
    expired --> [*]
    failed --> [*]
```

**Write tools (need confirmation):** update_stock, bulk_update_stock (up to 25 lines), update_price, add_product, add_customer, update_customer, update_order_status, create_bill

**Never from WhatsApp (sent to the dashboard):** delete_product, delete_customer, update_business_settings

### Bills

```mermaid
flowchart TD
    A["'Rahul ke naam ka bill banao,<br/>2 blue shirts aur 1 jeans'"] --> B["AI finds Rahul + products<br/>(search tools)"]
    B --> C["create_bill: backend checks stock<br/>and takes prices from the catalog"]
    C --> D{"EMI & Billing approved<br/>for this shop?"}
    D -- Yes --> E["GST tax invoice preview<br/>(CGST/SGST or IGST)"]
    D -- No --> F["Counter bill preview"]
    E & F --> G["Summary + Confirm buttons"]
    G -- Confirm --> H{"Prices or stock changed?"}
    H -- Yes --> X["Stop: 'ask for the bill again'"]
    H -- No --> I["Create invoice/order, reduce stock<br/>(once only, idempotency key)"]
    I --> J["📄 Bill PDF sent on WhatsApp"]
```

---

## 6. Photos and voice notes

```mermaid
flowchart LR
    subgraph Photo
      P1["📷 Photo + 'add karo'"] --> P2["Download from Meta<br/>JPG/PNG/WebP ≤ 5 MB"]
      P2 --> P3["AI vision: describes only<br/>what it can see"]
      P3 --> P4["Asks price, purchase price, stock<br/>(never invents them)"]
      P4 --> P5["add_product → confirm"]
      P3 --> P6["Handwritten stock list →<br/>bulk_update_stock → confirm"]
    end
    subgraph Voice
      V1["🎤 Voice note"] --> V2["Download audio ≤ 16 MB"]
      V2 --> V3["Gemini transcribes<br/>(Hindi / English / Hinglish)"]
      V3 --> V4["Handled exactly like text<br/>(transcript shown in Requests)"]
    end
```

> Voice notes always need `GEMINI_API_KEY`, even if Claude answers the messages (Claude doesn't accept audio).

---

## 7. Safety rules

| Risk | What protects against it |
|---|---|
| Someone pretends to be the owner | Only an OTP-verified number linked to a signed-in account is answered |
| Fake webhooks | Every webhook's Meta signature is checked |
| One shop seeing another's data | Every tool runs for the linked shop; ids from the AI are re-checked against that shop |
| AI doing something on its own | AI can only call fixed tools; it never runs database queries |
| Wrong change from a vague "yes" | "yes" only confirms the change asked about *last*; buttons name the exact change |
| Double execution | Atomic pending → executing; bills use an idempotency key |
| Stale data | Stock/price change only if the value is still what the summary showed |
| Prompt injection ("ignore your rules…") | Messages, names, photos and tool results are treated as data; writes still need confirmation |
| Risky operations | Deletions and business settings are dashboard-only |
| Spam / cost | 20 msgs/min per number; OTP cooldown and hourly limit |
| Owner wants less | Switch groups off, or read-only mode, in the Setup tab |

Every change is recorded in **Inbox → WhatsApp Assistant → Changes & links** with before/after values.

---

## 8. Activation checklist

```mermaid
flowchart TD
    S1["1. Meta app (Business type)<br/>+ WhatsApp product"] --> S2["2. Assistant phone number<br/>(test number or real one)"]
    S2 --> S3["3. Permanent System User token"]
    S3 --> S4["4. OTP Authentication template<br/>(wait for approval)"]
    S4 --> S5["5. Public HTTPS URL (ngrok locally)"]
    S5 --> S6["6. Fill backend/.env"]
    S6 --> S7["7. Start backend"]
    S7 --> S8["8. Register webhook in Meta<br/>+ subscribe to 'messages'"]
    S8 --> S9["9. Link your number in<br/>Inbox → WhatsApp Assistant → Setup"]
    S9 --> S10["10. Send 'Aaj kitni sale hui?' 🎉"]
```

### Step 1: Meta app (one time)
- [ ] Go to [developers.facebook.com](https://developers.facebook.com) → **My Apps → Create app** → type **Business** → link your business portfolio.
- [ ] Add the **WhatsApp** product.
- [ ] **App settings → Basic** → copy **App secret** → `META_APP_SECRET`.

### Step 2: The Assistant number
In **WhatsApp → API Setup**:
- [ ] Testing: use Meta's free **test number** and add your own phone to its recipient list (max 5).
- [ ] Production: **Add phone number** (a number not already on the WhatsApp app) and verify it.
- [ ] Copy **Phone number ID** → `BUSINESS_ASSISTANT_PHONE_NUMBER_ID`.
- [ ] Copy **WhatsApp Business Account ID** → `BUSINESS_ASSISTANT_WABA_ID`.
- [ ] Write the number itself → `BUSINESS_ASSISTANT_DISPLAY_NUMBER` (e.g. `+91 90000 12345`).

### Step 3: Permanent token
The token on the API Setup page expires in 24 hours. Use a system user instead:
- [ ] [business.facebook.com](https://business.facebook.com) → **Settings → Users → System users → Add** (Admin).
- [ ] **Assign assets**: your app and your WhatsApp account (full control).
- [ ] **Generate token** → tick `whatsapp_business_messaging` and `whatsapp_business_management`.
- [ ] Paste → `BUSINESS_ASSISTANT_ACCESS_TOKEN` (keep it secret, never in frontend code).

### Step 4: OTP template
- [ ] **WhatsApp Manager → Message templates → Create** → category **Authentication** → **Copy code** button.
- [ ] Name it e.g. `converzi_otp`, language English (`en`).
- [ ] Once **Approved**: `BUSINESS_ASSISTANT_OTP_TEMPLATE=converzi_otp`, `BUSINESS_ASSISTANT_OTP_TEMPLATE_LANG=en`.

### Step 5: Public URL
- [ ] Locally: run `ngrok http 5000` and copy the `https://…` URL → `PUBLIC_BASE_URL`.
- [ ] Production: your backend's HTTPS domain, e.g. `https://api.yourshop.com`.

### Step 6: Fill `backend/.env`

```env
# Meta
META_APP_SECRET=xxxxxxxxxxxxxxxx
PUBLIC_BASE_URL=https://xxxx.ngrok-free.app

# Assistant number
BUSINESS_ASSISTANT_PHONE_NUMBER_ID=1234567890
BUSINESS_ASSISTANT_WABA_ID=9876543210
BUSINESS_ASSISTANT_ACCESS_TOKEN=EAAG...
BUSINESS_ASSISTANT_DISPLAY_NUMBER=+91 90000 12345
BUSINESS_ASSISTANT_VERIFY_TOKEN=any-random-text-you-choose
BUSINESS_ASSISTANT_OTP_TEMPLATE=converzi_otp
BUSINESS_ASSISTANT_OTP_TEMPLATE_LANG=en

# AI: Gemini alone is enough (and needed for voice notes)
GEMINI_API_KEY=...
# Optional: Claude for replies
# ANTHROPIC_API_KEY=...
# BUSINESS_ASSISTANT_AI_PROVIDER=claude

# Encrypts stored tokens. Generate once, never change:
# node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
TOKEN_ENCRYPTION_KEY=...
```

| Variable | Required | Where it comes from |
|---|---|---|
| `META_APP_SECRET` | ✅ | App settings → Basic |
| `PUBLIC_BASE_URL` | ✅ | ngrok / your domain |
| `BUSINESS_ASSISTANT_PHONE_NUMBER_ID` | ✅ | WhatsApp → API Setup |
| `BUSINESS_ASSISTANT_WABA_ID` | ✅ | WhatsApp → API Setup |
| `BUSINESS_ASSISTANT_ACCESS_TOKEN` | ✅ | System user token |
| `BUSINESS_ASSISTANT_VERIFY_TOKEN` | ✅ | You choose any text |
| `BUSINESS_ASSISTANT_OTP_TEMPLATE` | ✅ | Approved Authentication template name |
| `GEMINI_API_KEY` or `ANTHROPIC_API_KEY` | ✅ | aistudio.google.com / console.anthropic.com |
| `TOKEN_ENCRYPTION_KEY` | Strongly recommended | Generate (command above) |
| `BUSINESS_ASSISTANT_DISPLAY_NUMBER` | Recommended | Shown to owners in Setup |
| `BUSINESS_ASSISTANT_OTP_TEMPLATE_LANG` | Optional (default `en`) | Template language |
| `BUSINESS_ASSISTANT_AI_PROVIDER` | Optional | `claude` or `gemini` |
| `BUSINESS_ASSISTANT_MODEL` | Optional (default `claude-opus-5-5`) | Cheaper: `claude-sonnet-5-5` / `claude-haiku-5-5` |
| `BUSINESS_ASSISTANT_APP_SECRET` | Only if the number is in a **different** Meta app | That app's secret |

### Step 7: Start the backend
- [ ] `cd backend && npm run dev`. It must be running before step 8, because Meta calls it to verify.

### Step 8: Webhook in Meta
- [ ] Meta app → **WhatsApp → Configuration → Webhook → Edit**.
- [ ] Callback URL: `<PUBLIC_BASE_URL>/api/assistant-whatsapp/webhook`.
- [ ] Verify token: same text as `BUSINESS_ASSISTANT_VERIFY_TOKEN`.
- [ ] **Verify and save**, then **Subscribe** to the **messages** field.

> **Same Meta app as the shops' customer WhatsApp?** Meta allows only one WhatsApp webhook URL per app. In that case keep `<PUBLIC_BASE_URL>/api/whatsapp/webhook`: Converzi recognises the Assistant number and routes its messages to the assistant automatically.

### Step 9: Link your number
- [ ] Dashboard → **Inbox → WhatsApp Assistant → Setup** → enter your number → **Send code** → type the code → **Verify and link**.
- [ ] Status shows **Connected** and you get a welcome message on WhatsApp.

### Step 10: Going live (for real shop owners)
- [ ] **Business verification** in Meta Business Settings (raises messaging limits).
- [ ] Display name approved for the Assistant number.
- [ ] Production HTTPS URL (not ngrok); `TOKEN_ENCRYPTION_KEY` set and backed up.
- [ ] If you run several backend servers, send the webhook to one of them (the queue lives in memory).

---

## 9. Testing it

Message the Assistant number from your linked phone:

| Try | Expected |
|---|---|
| `Mere paas kitna stock hai?` | Stock list from your products |
| `Low stock products batao` | Products with ≤ 5 units |
| `Aaj kitni sale hui?` | Today's revenue and orders |
| `Blue shirt ka stock 40 kar do` | Summary + ✅/❌ buttons; changes only after ✅ |
| `Rahul ke naam ka bill banao, 2 blue shirts` | Bill summary → confirm → bill PDF |
| `Low stock report PDF bhejo` | PDF document |
| 📷 Photo + `Is product ko add karo` | Description + questions for price/stock |
| 🎤 Voice note | Same as typing it |
| `Blue shirt delete kar do` | "Do it in the dashboard" |

Then open **Inbox → WhatsApp Assistant → Requests** to see each message, what the AI understood, tools used, confirmation status and the reply.

Automated tests (Meta and AI faked): `cd backend && npm test` (files `tests/businessAssistant*.test.js`).

---

## 10. Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| Setup says **"Not set up on this server yet"** | `BUSINESS_ASSISTANT_PHONE_NUMBER_ID` or `_ACCESS_TOKEN` missing → fill `.env`, restart |
| **"AI provider isn't configured"** | Add `GEMINI_API_KEY` or `ANTHROPIC_API_KEY`, restart |
| **Code not received** | Template not approved / wrong name or language; test number: your phone not in the allowed list; token expired (use system user token) |
| Meta webhook **"Verify and save" fails** | Backend not running, wrong URL, or verify token doesn't match |
| Messages sent but **no reply** | Webhook not subscribed to `messages`; wrong `META_APP_SECRET` (check backend log for `401`); number not linked |
| Reply: **"number isn't linked"** | Link it in Setup (you'll get this reply at most once a day) |
| **Voice notes** don't work | `GEMINI_API_KEY` missing |
| Error code `190` in logs | Access token expired/invalid → new system user token |
| `131030` / `131026` | Recipient not allowed (test number) or not on WhatsApp |
| Owner gets no daily summary | Only sent if the owner messaged in the last 24 hours (WhatsApp rule) |

Where to look: the **Requests** tab (errors per message) and the backend console.

---

## 11. Where the code lives

| File | What it does |
|---|---|
| `backend/src/businessAssistant/routes.js` | Webhook + dashboard API |
| `backend/src/businessAssistant/link.service.js` | OTP linking, settings |
| `backend/src/businessAssistant/processor.js` | Message pipeline (section 3) |
| `backend/src/businessAssistant/agent.js` | AI loop, confirmation questions |
| `backend/src/businessAssistant/tools.js` | Every tool the AI can call |
| `backend/src/businessAssistant/actions.js` | Pending changes, confirm/cancel, audit |
| `backend/src/businessAssistant/billing.js` | Bills (GST invoice or counter bill) |
| `backend/src/businessAssistant/pdf.js` | Bill and report PDFs |
| `backend/src/businessAssistant/ai.js` | Claude / Gemini adapters, transcription |
| `backend/src/businessAssistant/whatsappClient.js` | Sending messages, downloading media |
| `backend/src/businessAssistant/jobs.js` | 9 PM summary, 10 AM low-stock alert |
| `backend/src/businessAssistant/models.js` | Connection, conversation, messages, pending actions, audit log |
| `frontend/src/pages/AssistantActivity.jsx` | Inbox → WhatsApp Assistant page |
| `frontend/src/features/settings/WhatsAppAssistantSettings.jsx` | Setup tab |

### API

| Method & path | Purpose |
|---|---|
| `GET/POST /api/assistant-whatsapp/webhook` | Meta verification / incoming messages |
| `GET /api/business-assistant` | Status & settings |
| `POST /api/business-assistant/link/request-otp` | Send code |
| `POST /api/business-assistant/link/verify` | Verify code, link number |
| `POST /api/business-assistant/unlink` | Unlink |
| `PUT /api/business-assistant/settings` | Language, allowed operations, read-only, notifications |
| `GET /api/business-assistant/activity` | Requests tab |
| `GET /api/business-assistant/audit` | Changes & links tab |
