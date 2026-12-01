# System Architecture

```mermaid
flowchart LR
  Browser[React 18 / Vite SPA] -->|REST + JWT| Nginx[Nginx reverse proxy]
  Browser <-->|Socket.IO + JWT| API[Express API]
  Nginx --> API
  API --> Mongo[(MongoDB / Mongoose)]
  API --> Redis[(Redis)]
  Worker[Node worker / BullMQ] --> Redis
  Worker --> Mongo
  API --> Meta[Meta WhatsApp / Instagram / Facebook]
  API --> Mail[SMTP / MSG91]
  API --> Pay[Razorpay / test gateway]
  API --> AI[Gemini / Anthropic]
  API --> Cloud[Cloudinary]
```

## Request and data flows

```mermaid
sequenceDiagram
  participant U as User browser
  participant A as Express API
  participant M as MongoDB
  participant R as Redis/BullMQ
  participant W as Worker
  participant X as Meta or payment provider
  U->>A: HTTPS API request (JWT)
  A->>A: Helmet, CORS, rate limit, request monitoring, route authorization
  A->>M: Tenant-scoped read/write
  X->>A: Signed webhook (raw-body signature)
  A->>M: Durable/idempotent job record
  A->>R: Queue job when BullMQ configured
  W->>R: Claim/retry job
  W->>M: Persist message/payment outcome
  W->>X: Provider API call when configured
  A-->>U: JSON/PDF/CSV response
  A-->>U: Socket.IO event for authorized room
```

## Deployment/runtime components

- Frontend: Vite build artifacts; `frontend/vercel.json` and `_redirects` support SPA hosting. A local preview build succeeded; live deployed hosting not checked.
- API: `backend/server.js` creates one HTTP server for REST and Socket.IO; `backend/src/app.js` mounts business APIs and Guardian monitoring/error handling.
- Worker: `backend/worker.js` processes WhatsApp webhook jobs, bill jobs, and optional product embeddings.
- Persistence: MongoDB with Mongoose schemas; Redis is configured for BullMQ and Socket.IO adapter support.
- Container stack: `docker-compose.yml` declares API, worker, Redis and Nginx. Docker daemon was unavailable, so Compose startup was not verified.
- Schedules: EMI and SaaS billing jobs start in the API server; Guardian has health schedule; worker queue processors run separately.

## Frontend route flow

```mermaid
flowchart TD
  Public[Public landing / auth / verification] --> Login[Login]
  Login --> Auth{Authenticated?}
  Auth -->|No| Public
  Auth -->|Yes| Layout[Dashboard shell]
  Layout --> CRM[Customers / products / orders / messages]
  Layout --> Insights[Dashboard / analytics]
  Layout --> Settings[Settings / integrations]
  Layout --> Billing[EMI & billing]
  Layout --> Role{Staff permission check}
  Role -->|Allowed| Billing
  Role -->|Denied| BillingStart[Billing start]
  Admin[Admin login] --> AdminDash[Platform admin dashboard]
```

## Main implementation entry points

- API composition: `backend/src/app.js`; server lifecycle: `backend/server.js`; worker lifecycle: `backend/worker.js`.
- Frontend route composition and role gate: `frontend/src/App.jsx`.
- Authentication/authorization middleware: `backend/src/middleware/auth.middleware.js`, `backend/src/middleware/admin.middleware.js`, `backend/src/emi/middleware/rbac.js`.
- Existing detailed diagrams are available under `docs/visual-documentation/diagrams/` (25 numbered and collection diagrams); this report links architecture and user journeys to those assets without rewriting them.

## Verification status

Architecture is inspected from source and deployment configuration. Backend integration tests run locally; Docker topology and deployed ingress/TLS/secret management have not been exercised.
