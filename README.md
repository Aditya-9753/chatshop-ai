# WhatsApp & Instagram Automation Platform

## Deployment

GitHub Actions CI and Render Blueprint setup are documented in [DEPLOY_RENDER_GITHUB.md](DEPLOY_RENDER_GITHUB.md). Render deploys after the backend tests and frontend build pass.

A complete full-stack SaaS application for automating customer interactions on WhatsApp and Instagram, with integrated e-commerce features, order management, and AI-powered chatbot capabilities.

## 🚀 Features

### ✅ **Complete Authentication System**

- User registration with one-time email verification links and mobile OTP verification
- Secure login with JWT tokens
- Password reset functionality
- Role-based access control (User/Admin)

### ✅ **Customer Management**

- Full CRUD operations for customers
- Platform filtering (WhatsApp/Instagram)
- Customer search and filtering
- Block/unblock customers
- Track customer orders and spending
- Beautiful data table with actions

### ✅ **Product Catalog**

- Complete product management system
- Grid and list view modes
- Stock management
- Category organization
- Search and filter products
- Price and inventory tracking

### ✅ **Order Management**

- Comprehensive order tracking
- Real-time status updates (Pending → Processing → Shipped → Delivered)
- Order statistics and revenue tracking
- Customer order history
- Payment status tracking
- Order details modal with full information

### ✅ **Messages & Inbox**

- Unified inbox for WhatsApp and Instagram
- Conversation list with search
- Real-time message display
- Platform-specific icons and indicators
- Chat interface with message history
- Customer information in chat header

### ✅ **Analytics Dashboard**

- Revenue trends with line charts
- Order status distribution (pie charts)
- Sales by category (bar charts)
- Platform-wise customer distribution
- KPI cards (Revenue, Orders, Customers, AOV)
- Recent activity feed
- Date range filtering

### ✅ **Settings & Integrations**

- Profile management
- WhatsApp Business API connection
- Instagram Graph API connection
- Business information settings
- Password change functionality
- Tab-based navigation for easy access

### ✅ **Beautiful UI/UX**

- Modern gradient designs
- Responsive layout for all devices
- Smooth animations and transitions
- Toast notifications for user feedback
- Loading states and error handling
- Consistent color scheme (Indigo & Purple)
- Icons from Lucide React

## 🛠️ Tech Stack

### **Frontend**

- **React 18.2.0** - UI library
- **Vite 5.0.8** - Build tool
- **React Router DOM 7.9.6** - Routing
- **Tailwind CSS 4.1.17** - Styling
- **Axios** - HTTP client
- **Recharts** - Charts and analytics
- **Lucide React** - Icon library

### **Backend**

- **Node.js 18.14.0** - Runtime
- **Express.js** - Web framework
- **MongoDB** - Database
- **Mongoose** - ODM
- **JWT** - Authentication
- **Bcrypt** - Password hashing
- **Nodemailer** - Email service
- **Razorpay** - Payment gateway

## 📁 Project Structure

```
whatsapp-automation-frontend/
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── Button.jsx           # Reusable button component
│   │   │   ├── Input.jsx            # Reusable input component
│   │   │   ├── Modal.jsx            # Reusable modal component
│   │   │   ├── Toast.jsx            # Toast notification system
│   │   │   └── ProtectedRoute.jsx   # Auth guard
│   │   ├── config/
│   │   │   └── api.config.js        # API endpoints
│   │   ├── context/
│   │   │   └── AuthContext.jsx      # Global auth state
│   │   ├── layouts/
│   │   │   └── DashboardLayout.jsx  # Dashboard wrapper with sidebar
│   │   ├── pages/
│   │   │   ├── LandingPage.jsx      # Home page
│   │   │   ├── Login.jsx            # Login page
│   │   │   ├── Register.jsx         # Registration page
│   │   │   ├── Dashboard.jsx        # Dashboard overview
│   │   │   ├── Customers.jsx        # Customer management
│   │   │   ├── Products.jsx         # Product catalog
│   │   │   ├── Orders.jsx           # Order management
│   │   │   ├── Messages.jsx         # Inbox and chat
│   │   │   ├── Analytics.jsx        # Charts and insights
│   │   │   └── Settings.jsx         # Settings and integrations
│   │   ├── services/
│   │   │   ├── api.service.js       # Axios instance
│   │   │   ├── auth.service.js      # Auth API calls
│   │   │   ├── customer.service.js  # Customer API calls
│   │   │   ├── product.service.js   # Product API calls
│   │   │   └── order.service.js     # Order API calls
│   │   ├── App.jsx                  # Root component
│   │   └── main.jsx                 # Entry point
│   ├── .env                         # Environment variables
│   └── package.json
│
├── backend/
│   ├── src/
│   │   ├── controllers/             # HTTP request handlers (11 files)
│   │   ├── services/                # Business logic (11 files)
│   │   ├── routes/                  # API routes (12 files)
│   │   ├── models/                  # Database models (5 files)
│   │   ├── middleware/              # Auth, validation, error handling
│   │   ├── utils/                   # Helper functions (6 files)
│   │   ├── db/
│   │   │   └── connection.js        # MongoDB connection
│   │   ├── app.js                   # Express app setup
│   │   └── server.js                # Server entry point
│   ├── .env                         # Environment variables
│   └── package.json
```

## 🔧 Installation & Setup

### Prerequisites

- Node.js 18+ installed
- MongoDB running locally or connection string
- Git installed

### 1. Clone the Repository

```bash
git clone <repository-url>
cd whatsapp-automation-frontend
```

### 2. Backend Setup

```bash
cd backend
npm install

# Create .env file
cp .env.example .env

# Edit .env with your configuration:
MONGODB_URI=mongodb://localhost:27017/whatsapp-automation
JWT_SECRET=your-super-secret-jwt-key-change-this
PORT=5000
NODE_ENV=development
FRONTEND_URL=http://localhost:5174
```

### 3. Frontend Setup

```bash
cd ../frontend
npm install

# Create .env file
echo "VITE_API_URL=http://localhost:5000/api" > .env
```

### 4. Start Development Servers

**Backend (Terminal 1):**

```bash
cd backend
npm run dev
```

**Frontend (Terminal 2):**

```bash
cd frontend
npm run dev
```

### 5. Access the Application

- **Frontend:** http://localhost:5174
- **Backend API:** http://localhost:5000
- **Default Admin** (one email, two passwords, at `/admin/login`):
  - Email: `admin@converzi.com`
  - Super Admin password: `Admin@12345`
  - Admin panel password: `Admin@123456`

## 📊 API Endpoints

Scalable AI request flow, provider limits, streaming events, webhook queue
backpressure, and separate worker deployment are documented in
[the AI engine implementation guide](docs/ai-engine-implementation.md).

### Authentication

- `POST /api/auth/register` - Register new user
- `POST /api/auth/login` - Login user
- `POST /api/auth/verify-email` - Verify email
- `POST /api/auth/forgot-password` - Request password reset
- `POST /api/auth/reset-password` - Reset password

### Customers

- `GET /api/customers` - Get all customers
- `GET /api/customers/:id` - Get customer by ID
- `POST /api/customers` - Create customer
- `PUT /api/customers/:id` - Update customer
- `DELETE /api/customers/:id` - Delete customer
- `PATCH /api/customers/:id/block` - Block/unblock customer

### Products

- `GET /api/products` - Get all products
- `GET /api/products/:id` - Get product by ID
- `POST /api/products` - Create product
- `PUT /api/products/:id` - Update product
- `DELETE /api/products/:id` - Delete product

### Orders

- `GET /api/orders` - Get all orders
- `GET /api/orders/:id` - Get order by ID
- `POST /api/orders` - Create order
- `PUT /api/orders/:id/status` - Update order status
- `GET /api/orders/stats` - Get order statistics

### Messages

- `GET /api/messages/conversations` - Get all conversations
- `GET /api/messages/:customerId` - Get messages for customer
- `POST /api/messages/send` - Send message

### WhatsApp

- `POST /api/whatsapp/connect` - Connect WhatsApp Business
- `POST /api/whatsapp/send` - Send WhatsApp message
- `GET /api/whatsapp/status` - Get connection status

### Instagram

- `POST /api/instagram/connect` - Connect Instagram
- `POST /api/instagram/send` - Send Instagram message
- `GET /api/instagram/status` - Get connection status

## 🎨 Design System

All colours, type and motion are tokens defined once in `frontend/src/index.css` (light and dark) and used through Tailwind classes such as `bg-surface`, `text-fg`, `text-fg-muted`, `border-line` and `bg-accent`. Dark mode comes from the `.dark` class that `ThemeContext` sets, so components never branch on the theme. Fonts are Inter and JetBrains Mono, self-hosted.

The component kit lives in `frontend/src/components/ui/` and is imported from one place:

```jsx
import { Button, Input, DataTable, Drawer, StatusPill, PageHeader } from "../components/ui";

<PageHeader title="Orders" description="…" actions={<Button icon={Plus}>New order</Button>} />
<DataTable columns={columns} rows={orders} searchable loading={loading} error={error} empty={{ title: "No orders yet" }} />
```

Kit: Button, Input, Textarea, Select, Switch, Checkbox, Card, StatCard, DataTable, Badge, StatusPill, ChannelBadge, Modal, Drawer, ConfirmDialog, DropdownMenu, Tooltip, Tabs, Avatar, Skeleton, EmptyState, ErrorState, Alert. Toasts use `useToast()` (sonner). Ctrl+K opens the command palette.

Rules for new UI: use tokens and kit components only (no hex values, no `isDarkMode ? …` colour ternaries, no one-off gradients), design loading, empty and error states, and keep files under 500 lines.

## 🛡️ Super admin panel

Log in at `/admin/login` with `admin@converzi.com`. The password decides which panel opens:

| Password | Panel | Can do |
|---|---|---|
| `Admin@12345` (`ADMIN_PASSWORD`) | **Super Admin** | Everything below |
| `Admin@123456` (`ADMIN_PANEL_PASSWORD`) | **Admin** | Every shop and its data, plans and status, add shops, broadcast, export. No Billing, Settings, Security, backup, cache, audit log, deleting shops or "Open as shop" (the server returns 403) |

Change both in Super Admin → Security. That shared Admin password signs in as “Admin”; to give each admin their own login and name, add them in Super Admin → Security → **Admin accounts** (they always open the limited Admin panel, sign in at `/admin/login` with their own email, and the Super Admin can reset their password or remove them).

Sections:

- **Overview**: shop, subscription, MRR and revenue cards with change vs the previous 30 days; quick actions (add shop, broadcast, export); live system status (server, database, email, webhook secret); revenue chart; top shops; recent orders, chats and sign-ups
- **Shops**: every account with its real customers, orders and revenue; add a shop, send a message, change plan or status, delete; **Open as shop** (Super Admin): opens that shop's own dashboard with a "Back to Super Admin" banner. The session lasts 1 hour, is logged, and can't change the owner's password or two-factor login, or delete the account
- **Orders / Customers / Products / Messages**: every shop's records with a shop filter; chats open read-only
- **Analytics**: daily revenue, orders, sign-ups and messages (7/30/90 days), monthly growth, subscription distribution, platform usage
- **Billing** (Super Admin): MRR, yearly run rate and revenue by plan; plans ending in the next 7 days and plans that ended, each with +7 / +30 days buttons
- **Settings**: platform name and support contact (shown on the website and billing page), admin email notifications, export all data (CSV), JSON backup without secrets, clear the report cache, system info, message history
- **Security**: change password, two-factor login with an authenticator app, admin accounts, audit log of logins and admin actions

Broadcasts and messages appear as a banner in each shop's dashboard and are also emailed when `EMAIL_USER` / `EMAIL_PASSWORD` work (System status shows whether the mail login is accepted).

Demo product photos: `npm run seed:images` in `backend` (credits in `backend/seed-assets/products/CREDITS.md`).

## 🧾 EMI & Billing

Counter sales for phone shops: GST tax invoices, Shop EMI, collections and double-entry accounts. It lives inside Converzi (sidebar → **EMI & Billing**, API under `/api/emi`):

- The shop owner is the tenant. Customers and products are Converzi's own, with KYC (PAN, documents, risk grade) and GST fields (HSN, rate, sold by IMEI) added.
- Every sale is also a Converzi order (`platform: "store"`), so Orders, Dashboard, Analytics and customer totals include it.
- **Orders taken in chat can be paid on EMI.** In Orders → New order, Payment has **EMI (Shop EMI)**. Picking it shows the store, the IMEI of each phone, the down payment, tenure and interest, verifies the customer's KYC (PAN) if needed, and shows the monthly EMI from the server's own check. Creating the order makes the GST invoice, the EMI contract with its schedule, and the order together; the order keeps its channel (WhatsApp/Instagram/Facebook), delivery address and notes, starts as Confirmed, shows "Shop EMI" and links to its invoice. Billed orders can be shipped from Orders but are cancelled from their invoice (Orders refuses to cancel, refund or delete them), so stock, the EMI and the accounts always stay in step. A plain order can't be marked EMI.
- A walk-in customer's mobile is their WhatsApp contact: when they message the shop it lands on the same customer, and EMI reminders go out from the shop's WhatsApp and show in the inbox.
- Staff (Store Admin, Cashier, Accountant, Collection agent) get their own logins from EMI & Billing → **Staff**. Each one lands on a **My work** dashboard for their role (a cashier: their sales today, EMI receipts and low stock; an agent: assigned customers, due today and overdue; an accountant: payments to settle, today's collections and this month's GST) and sees only their role's pages: Cashier — New sale, Invoices, EMI collections, Stock; Accountant — Invoices, Payments, Accounts & GST; Agent — EMI collections; Store Admin — every billing page for their store. Other pages don't open even from a typed URL, and the server checks every call. Maker-checker approvals cover high EMIs, late fee waivers, foreclosures and invoice cancellations.
- **Who approves whom.** A shop's EMI & billing opens only after the Super Admin approves it (the request is made the first time the owner opens it; until then the owner sees "Waiting for Super Admin approval"); everything waiting is in EMI & Billing → **Requests**. **Staff are approved by their own shop owner:** staff the owner adds can sign in straight away; staff a Store Admin adds wait until the owner approves them on the Staff page (a rejection shows its reason at login). The owner can change any staff member's role or store at any time. Staff the Super Admin adds (EMI & Billing → Staff → Add staff to a shop) are approved straight away.
- **Roles the shop owner makes up.** In EMI & Billing → Staff → **Roles**, the owner can select individual pages and actions, edit roles, deactivate/reactivate them, and delete roles once nobody holds them. Assign a role to staff in one or more stores; each assignment is scoped to its store. Deactivated roles stop granting access immediately, sign out their holders, and cannot be assigned. Store Admins can assign existing roles within their stores but cannot create or manage role definitions.
- **Email and mobile verification.** New accounts start unverified. Email verification supports a one-time link (expires after 24 hours) or a six-digit fallback code (expires after 5 minutes, maximum 5 attempts); mobile OTPs expire after 5 minutes and allow at most 5 attempts. Resends have a 60-second cooldown. Changing an email or phone resets that contact's verification. Configure SMTP plus `MSG91_AUTH_KEY` and `MSG91_OTP_TEMPLATE_ID` in `backend/.env` to deliver verification messages.
- **Stock & IMEI** opens on a stock summary for the chosen store: units in stock and sold per product, stock value and what is low (2 or fewer) or out of stock.
- Admin panel → **EMI & Billing**, in both the Super Admin and the limited Admin panel: overview, requests, shops, staff of every shop, every shop's invoices (with the GST invoice), EMI contracts (schedule and receipts) and payments with a shop filter, multi-store borrower risk and platform rules. Only the Super Admin can change anything (approve, reject, suspend or reactivate a shop; add or switch off staff; platform rules) and sees the audit log and the overdue/reminder jobs; the limited Admin panel is view only.
- NBFC finance and the Customer KYC page are not in the shop or admin panels (KYC is verified in New sale). The NBFC code is still in the server and its tests, and older NBFC invoices keep showing their NBFC status.

Code: `backend/src/emi/` (`domain/` pure money maths in integer paise, `models/`, `services/`, `routes/`), screens in `frontend/src/pages/billing/`. Rules that keep the money right: amounts are integer paise; every money write runs in one transaction; checkout and EMI payments need an `Idempotency-Key`; journals are insert-only (mistakes are reversed); every query carries `tenantId`; prices come from the catalog, never the client.

**MongoDB must be a replica set for transactions** (Atlas is). On a standalone local MongoDB the module still works, without all-or-nothing rollback, and logs a warning.

Jobs (started by `server.js`, one server only; set `EMI_CRON=off` on the others): overdue job daily at 09:00 IST (days past due, buckets, one late fee per installment, reminders) and WhatsApp reminders every 5 minutes. `EMI_WEBHOOK_SECRET` enables `POST /api/emi/webhooks/gateway` (HMAC-SHA256 of the body in `x-signature`, `{ "event": "payment.settled", "txnRef": "…" }`).

Demo data: `npm run seed:emi` in `backend` (local databases only, never deletes). Every login's password is `Password@123`:

| Login | Opens |
|---|---|
| `super@crm.local` | Super Admin panel (`/admin/login`) |
| `owner@crm.local` | Shop owner: everything, all stores |
| `admin@crm.local` | Store Admin, Bhopal store |
| `cashier@crm.local` | New sale, customers, EMI collection |
| `accounts@crm.local` | Accounts & GST, payments |
| `agent@crm.local` | Only EMI contracts assigned to them |

Tests: `npm test` at the repository root runs the backend Jest and frontend Vitest suites. `npm run test:all` also runs the browser E2E suite. `npm test` in `backend` runs the legacy Node API and calculation tests. To exercise transactions, point the backend suite at a replica set: `TEST_MONGODB_URL="mongodb://127.0.0.1:27018/{db}?replicaSet=rs0" npm test`.

Not built yet (need outside providers): invoice/agreement PDF files (invoices print from the browser), eSign, UPI AutoPay / eNACH, SMS, a payment gateway SDK (cashiers type the reference; the webhook settles it), credit notes for foreclosing UPFRONT-GST contracts, a customer portal.

## 🔐 Authentication Flow

1. User registers → Email sent (optional in dev)
2. User logs in → JWT token stored in localStorage
3. Token attached to all API requests via Axios interceptor
4. Protected routes check authentication via AuthContext
5. A 401 on a normal request ends the session and returns to login; a wrong password on the login form shows inline instead
6. Changing or resetting a password logs out every other session

## 📱 Responsive Design

- **Desktop:** Full sidebar navigation with all features
- **Tablet:** Collapsible sidebar with icons
- **Mobile:** Hamburger menu with slide-in navigation

## 🚀 Deployment Checklist

### Backend Deployment

- [ ] Set production environment variables
- [ ] Configure MongoDB Atlas or production database
- [ ] Set up email service (SendGrid/AWS SES)
- [ ] Configure Razorpay live keys
- [ ] Set up WhatsApp Business API
- [ ] Set up Instagram Graph API
- [ ] Enable CORS for production frontend URL
- [ ] Deploy to Heroku/DigitalOcean/AWS

### Frontend Deployment

- [ ] Update VITE_API_URL to production backend
- [ ] Build production bundle (`npm run build`)
- [ ] Deploy to Vercel/Netlify/AWS S3
- [ ] Configure custom domain
- [ ] Enable SSL certificate

## 🔑 Environment Variables

### Backend (.env)

See `backend/.env.example` for the full list. The ones the messaging pipeline needs:

```env
MONGODB_URI=your-mongodb-connection-string
JWT_SECRET=your-secret-key
PORT=5000
FRONTEND_URL=https://yourdomain.com
TRUST_PROXY=1                     # when behind one proxy / load balancer

# Meta (WhatsApp, Instagram, Facebook)
META_APP_SECRET=your-meta-app-secret   # verifies X-Hub-Signature-256; webhooks are rejected without it
META_GRAPH_API_URL=https://graph.facebook.com/v23.0
WHATSAPP_VERIFY_TOKEN=random-string    # typed into the Meta dashboard when subscribing the webhook
INSTAGRAM_VERIFY_TOKEN=random-string
FACEBOOK_VERIFY_TOKEN=random-string
PUBLIC_BASE_URL=https://api.yourdomain.com   # so WhatsApp can download attachments you send

# Email (password reset). Without it, the reset link is printed in the server log in development.
EMAIL_USER=your-email@gmail.com
EMAIL_PASSWORD=your-app-password
```

### Frontend (.env)

```env
VITE_API_URL=https://api.yourdomain.com/api
```

## 📲 Meta setup: WhatsApp, Instagram and Messenger

Shops connect their own accounts in **Settings → Integrations → Social channels** using Meta's sign-in. Nobody types an access token. This section is for whoever runs the Converzi server: it sets up the one Meta app that every shop signs in through.

Meta renames dashboard menus from time to time. If a label below doesn't match, search the App Dashboard for the product name. The code calls Graph API **v23.0** by default; set `META_GRAPH_API_URL` to the newest version in Meta's changelog when you deploy.

### How each channel connects

| Channel | Sign-in | What Converzi stores (tokens encrypted) | Webhook |
|---|---|---|---|
| WhatsApp | Embedded Signup (Meta JS SDK popup) | WABA ID, phone number ID, business ID, business integration system-user token (doesn't expire), 2-step PIN | `POST /api/whatsapp/webhook` |
| Messenger | Facebook Login redirect, then the shop picks a Page | Page ID, Page access token (doesn't expire while the person keeps their Page role) | `POST /api/facebook/webhook` |
| Instagram | Instagram Login redirect (Business or Creator accounts only) | Instagram professional account ID, 60-day token (renewed daily by a background job) | `POST /api/instagram/webhook` |

Every webhook is checked against `X-Hub-Signature-256`, de-duplicated by Meta's message ID, and routed to the one shop that owns that number, Page or account. One Meta account can only be connected to one Converzi shop at a time.

### 1. Meta developer account and app

1. Create a developer account at [developers.facebook.com](https://developers.facebook.com) and a **business portfolio** in Meta Business Suite.
2. **My Apps → Create app**, type **Business**, linked to your business portfolio.
3. **App settings → Basic**: copy **App ID** → `META_APP_ID` and **App secret** → `META_APP_SECRET`. Fill in the privacy policy URL, terms URL, data deletion instructions URL, app icon and category. Live mode needs all of them.
4. Add the products **WhatsApp**, **Messenger**, **Instagram**, **Facebook Login for Business** and **Webhooks**.

### 2. Server settings

| Variable | Value |
|---|---|
| `PUBLIC_BASE_URL` | Public **HTTPS** URL of the backend, e.g. `https://api.yourshop.com` (ngrok for local testing) |
| `FRONTEND_URL` | Where the dashboard runs; login popups come back here |
| `META_APP_ID`, `META_APP_SECRET` | Step 1 |
| `WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID` | Step 3 |
| `FACEBOOK_LOGIN_CONFIG_ID` | Optional, step 4 |
| `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` | Step 5 |
| `WHATSAPP_VERIFY_TOKEN`, `FACEBOOK_VERIFY_TOKEN`, `INSTAGRAM_VERIFY_TOKEN` | Any random strings; you type the same values into the webhook settings |
| `TOKEN_ENCRYPTION_KEY` | 64 hex chars: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Set once, never change |
| `META_HUMAN_AGENT_TAG` | `true` only after Meta approves Human Agent (step 6) |
| `WHATSAPP_COEXISTENCE` | `true` to offer connecting a WhatsApp Business App number (step 3) |

A channel's **Connect** button stays disabled, with a note, until its settings are present.

### 3. WhatsApp (Cloud API + Embedded Signup)

1. **Facebook Login for Business → Configurations → Create configuration**, using the **WhatsApp Embedded Signup** template. Copy the **Configuration ID** → `WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID`.
2. **Facebook Login for Business → Settings**: turn on **Login with the JavaScript SDK** and add your dashboard's domain (e.g. `app.yourshop.com`) under **Allowed domains for the JavaScript SDK**. The SDK only runs on HTTPS pages (and `localhost`).
3. **WhatsApp → Configuration → Webhook**: callback URL `<PUBLIC_BASE_URL>/api/whatsapp/webhook`, verify token `WHATSAPP_VERIFY_TOKEN`, then subscribe to **messages** (this field also carries sent / delivered / read / failed statuses).
4. When a shop finishes the popup, Converzi exchanges the code, checks the chosen phone number really belongs to the shared WhatsApp Business Account, subscribes the app to that account's webhooks and **registers the number** for the Cloud API with a random 6-digit two-step PIN (stored encrypted). If registration fails, the card shows **Action required** and **Check connection** retries it.
5. **Templates**: shops create them in WhatsApp Manager. The inbox lists the approved ones and fills in body variables. Templates with media headers, header variables or dynamic URL buttons are listed as unsupported and must be sent from WhatsApp Manager.
6. **Coexistence** (keep using the WhatsApp Business App on the phone): set `WHATSAPP_COEXISTENCE=true`. Meta decides eligibility (country, app version, account standing); ineligible numbers are refused inside Meta's popup. Importing the app's chat history and contacts is **not** implemented.

**Needs approval:** to onboard businesses other than your own, the app must be a WhatsApp **Tech Provider** (or work through a Solution Partner), pass **Business Verification**, and get **Advanced Access** to `whatsapp_business_management` and `whatsapp_business_messaging` through App Review.

### 4. Messenger (Facebook Pages)

1. **Facebook Login** (or Facebook Login for Business) **→ Settings → Valid OAuth Redirect URIs**: add `<PUBLIC_BASE_URL>/api/integrations/facebook/callback` exactly.
2. Optional: create a Facebook Login for Business configuration with the permissions below and put its ID in `FACEBOOK_LOGIN_CONFIG_ID`. Without it, Converzi requests the scopes directly.
3. **Webhooks → Page**: callback URL `<PUBLIC_BASE_URL>/api/facebook/webhook`, verify token `FACEBOOK_VERIFY_TOKEN`, fields `messages`, `message_deliveries`, `message_reads`, `messaging_postbacks`, `message_echoes`. Converzi subscribes each connected Page itself (`/{page-id}/subscribed_apps`).
4. Permissions requested: `pages_show_list`, `pages_messaging`, `pages_manage_metadata`, `business_management`. If a shop unticks one of the first three, Converzi says which one is missing. Only Pages where the person can manage messages can be picked.

**Needs approval:** **Advanced Access** to all four permissions (App Review with a screencast) and **Business Verification**.

### 5. Instagram (Instagram API with Instagram Login)

1. **Instagram → API setup with Instagram login**: copy the **Instagram app ID** → `INSTAGRAM_APP_ID` and **Instagram app secret** → `INSTAGRAM_APP_SECRET`.
2. **Set up Instagram business login → Redirect URL**: `<PUBLIC_BASE_URL>/api/integrations/instagram/callback`.
3. **Configure webhooks**: callback URL `<PUBLIC_BASE_URL>/api/instagram/webhook`, verify token `INSTAGRAM_VERIFY_TOKEN`, fields `messages`, `messaging_seen`, `message_reactions`. These webhooks are signed with the Instagram app secret; the server accepts either secret.
4. Permissions requested: `instagram_business_basic`, `instagram_business_manage_messages`.
5. The shop's account must be a **Business or Creator** account; personal accounts are refused with an explanation. In the Instagram app, **Settings → Messages and story replies → Message controls → Connected tools → Allow access to messages** must be on.
6. Tokens last 60 days. A daily job (03:15 IST) renews any that expire within 10 days; a failure flags the card **Action required**.

Instagram accounts connected earlier through a pasted Page token keep working; their card asks the shop to reconnect with Instagram Login.

**Needs approval:** **Advanced Access** to both permissions through App Review, and **Business Verification**.

### 6. Messaging windows

| Channel | Free-form replies allowed | After that |
|---|---|---|
| WhatsApp | 24 h after the customer's last message | Approved templates only (the inbox swaps the reply box for **Send a template**) |
| Messenger, Instagram | 24 h | Nothing, unless **Human Agent** is approved: then up to 7 days, tagged `HUMAN_AGENT` (set `META_HUMAN_AGENT_TAG=true`) |

Converzi checks the window before calling Meta, so the shop sees why a reply can't go out instead of a raw Meta error. **Human Agent** is requested in App Review.

### 7. Development vs. Live mode

- In **Development** mode only people with a role on the app (admins, developers, testers) can connect accounts. That's enough to test every flow end to end with your own number, Page and Instagram account.
- **Live** mode, for other businesses, needs Business Verification, the app details from step 1, and App Review approval for every permission above.

### 8. Production checklist

- HTTPS for both the API (`PUBLIC_BASE_URL`) and the dashboard (`FRONTEND_URL`); Meta refuses plain-HTTP callbacks and the JS SDK needs HTTPS.
- `TOKEN_ENCRYPTION_KEY` set **before** the first shop connects, and backed up with your other secrets.
- `META_WEBHOOK_SKIP_SIGNATURE` and `ALLOW_MANUAL_CHANNEL_TOKENS` unset or `false`.
- Background jobs (token refresh, EMI, billing) on one server only: `EMI_CRON=off` on the others.
- `TRUST_PROXY` set when behind a load balancer, so rate limits apply per visitor.

### Integrations API

| Method & path | What it does |
|---|---|
| `GET /api/integrations` | Status of all three channels (no tokens) |
| `GET /api/integrations/config` | Public settings for the browser SDK (app ID, config ID, version) |
| `POST /api/integrations/whatsapp/embedded-signup` | Finish WhatsApp sign-up: `{ code, wabaId, phoneNumberId, businessId, coexistence }` |
| `POST /api/integrations/{facebook,instagram}/authorize` | Start login: returns Meta's dialog URL with a signed one-time `state` |
| `GET /api/integrations/{facebook,instagram}/callback` | Meta redirects here; redirects on to `<FRONTEND_URL>/integrations/callback` |
| `GET /api/integrations/facebook/pages` | Pages from the pending login (no Page tokens) |
| `POST /api/integrations/facebook/pages/:pageId` | Connect that Page |
| `POST /api/integrations/:platform/check` | Ask Meta whether the connection still works |
| `POST /api/integrations/:platform/disconnect` | Unsubscribe webhooks and forget the token |
| `GET /api/integrations/whatsapp/templates` | Approved templates |
| `GET /api/conversations/:id/window` | Whether a free-form reply can be sent now |
| `GET /api/conversations/team` | People a chat can be assigned to (owner + this shop's staff) |

The old paste-a-token endpoints (`POST /api/{whatsapp,instagram,facebook}/connect`, `PUT /api/users/{whatsapp,instagram,facebook}-config`) answer `410` unless `ALLOW_MANUAL_CHANNEL_TOKENS=true`. A pasted ID can't be verified, so it could hijack another shop's messages.

## 🤖 WhatsApp AI Business Assistant

Shop owners run their shop by messaging **Converzi's own WhatsApp number**, in Hindi, English or Hinglish. They can send text, photos (a product, or a handwritten stock list) or voice notes. This is separate from the customer inbox: it has its own webhook, collections, page (**Inbox → WhatsApp Assistant**: Setup, Requests, Changes), and none of it appears in Messages.

### How it works

```
WhatsApp → /api/assistant-whatsapp/webhook (or the shared /api/whatsapp/webhook, by phone_number_id)
  → X-Hub-Signature-256 check → 200 to Meta at once → per-sender queue
  → sender must be a verified, enabled link → de-duplicate by message id → 20 msgs/min limit
  → text | button | photo (downloaded, type/size checked) | voice note (transcribed)
  → Confirm/Cancel for a pending action?  → run it once, audit it
  → otherwise the AI agent: read tools run; the first write tool becomes a confirmation
  → reply (text, Confirm/Cancel buttons, PDF documents) → activity log
```

Code: `backend/src/businessAssistant/` (models, link.service, processor, agent, tools, actions, billing, pdf, ai, whatsappClient, jobs, routes).

### Linking a number (OTP)

1. The owner, signed in, enters their WhatsApp number in **Inbox → WhatsApp Assistant → Setup**.
2. Converzi sends a 6-digit code from the Assistant number using an approved **authentication template**.
3. The owner types the code into the dashboard. Linking needs both the Converzi login and the phone.

Codes are stored as an HMAC (never in plain text) and expire in 5 minutes. There are 5 attempts per code, a 60-second resend cooldown, at most 5 codes per number per hour, and a per-user API rate limit. A number can be verified for only one shop. Every send, failure, link and unlink is written to the assistant audit log.

### What it can do (tools)

| Group | Reads (run at once) | Writes (summary → owner confirms) | Not from WhatsApp |
|---|---|---|---|
| Inventory | search_products, list_products, low_stock_products | update_stock, bulk_update_stock (≤ 25, e.g. from a stock-list photo), update_price, add_product | delete_product |
| Sales | sales_summary (revenue, orders, top products, profit when cost prices exist), pending_payments | | |
| Billing | send_bill_pdf | create_bill | |
| Orders | list_orders, find_order | update_order_status | |
| Customers | search_customers, customer_history | add_customer, update_customer | delete_customer |
| Reports | business_summary, business_profile, send_report_pdf (sales, low stock, inventory) | | update_business_settings |

Every tool runs for the shop the verified number belongs to, validates its input with zod, and re-checks any id the model passes against that shop. The model never runs queries itself. Owners can switch groups off, or make the assistant read-only.

**Bills** use the shop's billing rules. With EMI & Billing approved, a bill is a GST tax invoice from the same checkout as Billing → New sale: catalog prices, GST split, stock taken in a transaction, and the action's idempotency key. Otherwise it's a paid counter order with stock taken per line, and put back if anything fails. Items sold by IMEI and credit (udhaar) GST sales stay in the dashboard. The bill PDF is sent on WhatsApp.

**Profit** is calculated only from items whose product has a cost price (the new optional `costPrice`, asked for when adding products). The reply says what share of sales it covers, and that expenses aren't recorded.

### Confirmations

A write is saved as a pending action with the exact resolved values (ids, from → to) and shown as a summary with ✅/❌ buttons. It runs only when:

- the owner taps that action's button (the button id names the action), or
- the owner types a yes word (haan, yes, confirm, ठीक है…) while that action is the last thing the assistant asked about. Any other reply in between clears this, so a later "yes" confirms nothing.

Actions expire after 10 minutes. A new request replaces an older pending one. Settings are re-checked at confirmation time. The status moves `pending → executing` in one atomic update, so a double tap or a re-delivered webhook can't run it twice. Stock and price changes also apply only if the value hasn't changed since the summary.

### Photos and voice notes

- **Photos** (JPEG/PNG/WebP, ≤ 5 MB) are downloaded through the WhatsApp media API (Meta's CDN only, size-capped) and passed to the AI's vision input. It describes only what it can see and asks for price, purchase price and stock. It never invents them. Handwritten lists become a `bulk_update_stock` summary.
- **Voice notes** (≤ 16 MB) are transcribed by Gemini, which accepts audio directly (Claude doesn't). The transcript then goes through the same pipeline and is shown on the Activity page. They need `GEMINI_API_KEY` whichever provider answers.

### AI provider

`BUSINESS_ASSISTANT_AI_PROVIDER` = `claude` or `gemini`, using the keys Converzi already has (`ANTHROPIC_API_KEY`, `GEMINI_API_KEY`). Business logic only sees a neutral `turn({ system, messages, tools })` interface (`ai.js`). The model is set with `BUSINESS_ASSISTANT_MODEL` / `BUSINESS_ASSISTANT_GEMINI_MODEL`; the cost per message depends on the model you pick. The system prompt treats messages, photos, transcripts, names and tool results as data and tells the model to ignore instructions inside them. The real protection, though, is that tools only touch the verified shop and writes need the owner's confirmation.

### Meta setup for the Assistant number

1. **Number.** In a Meta app (it can be the one from "Meta setup" above), add a WhatsApp number for Converzi itself under WhatsApp → API Setup. Copy the **Phone number ID** → `BUSINESS_ASSISTANT_PHONE_NUMBER_ID` and the **WhatsApp Business Account ID** → `BUSINESS_ASSISTANT_WABA_ID`. Set `BUSINESS_ASSISTANT_DISPLAY_NUMBER` to the number shown to owners.
2. **Token.** In Business Settings → System users, create a system user, give it the WhatsApp account with full control, and generate a **permanent token** with `whatsapp_business_messaging` and `whatsapp_business_management`. Put it in `BUSINESS_ASSISTANT_ACCESS_TOKEN`; it never leaves the server.
3. **Register** the number for the Cloud API (API Setup, or `POST /{phone-number-id}/register` with a 6-digit PIN).
4. **Webhook.**
   - Separate Meta app: in its WhatsApp → Configuration, set the callback URL to `<PUBLIC_BASE_URL>/api/assistant-whatsapp/webhook` and the verify token to `BUSINESS_ASSISTANT_VERIFY_TOKEN`, subscribe to **messages**, and set `BUSINESS_ASSISTANT_APP_SECRET` to that app's secret.
   - Same app as the shops' channels: Meta has one WhatsApp callback per app. Keep `/api/whatsapp/webhook`; Converzi recognises the Assistant number's `phone_number_id` and hands those messages to the assistant before the customer inbox sees them. Make sure Converzi's app is subscribed to the Assistant WABA (`POST /{waba-id}/subscribed_apps`).
5. **OTP template.** In WhatsApp Manager → Message templates, create an **Authentication** template with the *Copy code* button (Meta supplies the text). Once it's approved, set `BUSINESS_ASSISTANT_OTP_TEMPLATE` to its name and `BUSINESS_ASSISTANT_OTP_TEMPLATE_LANG` to its language code.
6. **Production.** The number needs a verified business (display name approved) and enough messaging limit for your shop owners. Business verification raises the limits. Free-form replies only work within 24 hours of the owner's last message, which is always true when answering them. Proactive messages (the 9 PM summary, the 10 AM low-stock alert) are sent only inside that window; sending them every day regardless would need approved utility templates, which aren't implemented.

### API

| Method & path | What it does |
|---|---|
| `GET/POST /api/assistant-whatsapp/webhook` | Meta verification / incoming messages (signature checked) |
| `GET /api/business-assistant` | Link status, settings, AI availability |
| `POST /api/business-assistant/link/request-otp` | `{ phone }` → sends the code |
| `POST /api/business-assistant/link/verify` | `{ code }` → links the number |
| `POST /api/business-assistant/unlink` | Unlink |
| `PUT /api/business-assistant/settings` | `assistantEnabled`, `preferredLanguage`, `allowWrites`, `allowedOperations`, `notifications` |
| `GET /api/business-assistant/activity` | Requests with intent, tools, action and reply (`?before=` for older) |
| `GET /api/business-assistant/audit` | Changes made and link history |
| `GET /api/business-assistant/pending` | Actions waiting for confirmation |

Collections: `assistantconnections` (unique verified number), `assistantconversations`, `assistantmessages` (unique WhatsApp message id), `pendingassistantactions` (unique idempotency key, TTL), `assistantauditlogs`.

### Known limits

- The background queue, the per-number rate limit and the "not linked" reply throttle live in memory on one server. Across several servers, route the webhook to one instance, or move them to Redis or a job queue.
- Templates for proactive notifications, IMEI items, credit GST sales, deletions and business settings are dashboard-only.
- Stock changes are recorded in the assistant audit log; Converzi has no general stock-movement ledger for changes made in the dashboard.
- Tested with Meta and the AI faked (`tests/businessAssistant*.test.js`). The real model's answers, the GST-invoice bill path and live Meta delivery need checking on a test number before launch.

## 📈 Future Enhancements

- [ ] AI auto-replies (preferences already saved in Settings → AI replies)
- [ ] Online checkout and payment links (Razorpay)
- [ ] WhatsApp templates with media headers and dynamic buttons
- [ ] Import WhatsApp Business App history for coexistence numbers
- [ ] Several numbers / Pages / Instagram accounts per shop
- [ ] Mobile app (React Native)

## 🐛 Known Issues

- Email service is optional (for testing without SMTP)
- Razorpay is optional (dummy credentials for testing)
- WhatsApp/Instagram APIs require business verification

## 👨‍💻 Development

### Run Tests

From the repository root, run the Jest backend tests, Vitest frontend tests, and both Chromium and Firefox browser E2E tests:

```bash
npm test
npx playwright install chromium firefox
npm run test:all
```

It covers the messaging pipeline (inbound save, de-duplication, signature check, send/deliver/read statuses, retry, socket.io push), Meta channel connections with every Meta call faked (`tests/integrations.test.js`: sign-in flows, state replay protection, token encryption, tenant isolation, the 24-hour window, templates, token refresh), all three password flows, and the dashboard/analytics report.

The legacy backend API suite uses a local MongoDB and isolates each test file in a throwaway database. Run it separately with `npm test --prefix backend`.

### Lint Code

```bash
npm run lint
```

### Build for Production

```bash
# Frontend
cd frontend
npm run build

# Backend (no build needed for Node.js)
```

## 📄 License

MIT License - feel free to use this project for personal or commercial purposes.

## 🤝 Contributing

1. Fork the repository
2. Create feature branch (`git checkout -b feature/amazing-feature`)
3. Commit changes (`git commit -m 'Add amazing feature'`)
4. Push to branch (`git push origin feature/amazing-feature`)
5. Open Pull Request

## 💬 Support

For issues or questions:

- Create an issue on GitHub
- Email: support@converzi.com

## 🎉 Acknowledgments

- React team for the amazing library
- Tailwind CSS for the utility-first CSS framework
- Lucide for beautiful icons
- Recharts for chart components

---

**Built with ❤️ for WhatsApp & Instagram automation**

Ready to launch in 1 week! 🚀
