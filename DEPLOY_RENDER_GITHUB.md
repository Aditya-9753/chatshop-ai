# GitHub CI + Render Deployment

This repository now has a GitHub Actions workflow and a Render Blueprint. The workflow runs backend tests and builds the frontend on pushes, pull requests, and manual runs. Render is configured to deploy linked Git commits only after the GitHub checks pass (`autoDeployTrigger: checksPass`). No deploy-hook URL or GitHub deploy secret is needed.

## Services in `render.yaml`

| Service | Purpose | Notes |
|---|---|---|
| `converzi-frontend` | React/Vite static site | SPA rewrite, calls the API URL configured in the Blueprint |
| `converzi-api` | Express + Socket.IO | Health check at `/`; 1 GB persistent disk mounted at `/opt/render/project/src/backend/uploads` |
| `converzi-worker` | BullMQ background worker | Runs WhatsApp, bill, and optional embedding queue processors |
| `converzi-redis` | Render Key Value | Private network only; persistent paid plan and `noeviction` for queue data |

The API and worker use MongoDB Atlas. MongoDB is intentionally not created by Render because this application uses MongoDB, not PostgreSQL.

## Before creating the Blueprint

1. Push this repository to GitHub and make the branch you want Render to deploy the repository's default branch (or select that branch when connecting the Blueprint).
2. Create a MongoDB Atlas database and a database user with access only to the application database. Copy its `mongodb+srv://...` URI, including the database name and `retryWrites=true&w=majority` options.
3. In Atlas Network Access, allow the Render API and worker outbound IPs shown in Render. If the selected plan does not provide stable outbound IPs, use a strong, unique Atlas database password and understand that a broader IP rule weakens network restrictions.
4. Confirm you are comfortable with the paid Render resources in this Blueprint: the API and worker use `0.5c-512mb`, Redis uses `256mb`, and uploaded files use a 1 GB persistent disk. The static frontend is free. Check the current Render pricing page before provisioning; creating these services can incur charges.

## Create the Render services

1. In Render, create a **Blueprint Instance** from this GitHub repository and select the deployment branch.
2. Review the services and values from `render.yaml`. Render creates generated `JWT_SECRET` and `WHATSAPP_TOKEN_ENCRYPTION_KEY` values and asks for the `sync: false` values.
3. Enter `MONGODB_URI` for both API and worker (the same URI in both places). For the API, also enter `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `ADMIN_PANEL_PASSWORD`. Use unique, long passwords for both admin passwords. Production bootstrap now refuses to create a Super Admin using default credentials.
4. Let the first build and deploy finish. The API health check waits for the server, which starts listening only after MongoDB connects.
5. After the first deploy, open **Settings → Environment** on the API and worker and confirm that their `MONGODB_URI` values match. Do not paste credentials into GitHub, this file, or a commit.

`sync: false` values are prompted when creating the Blueprint for the first time. For new secrets added later, enter them in the affected service's Render Environment settings and redeploy.

## GitHub CI and Render auto-deploy

The workflow is `.github/workflows/ci.yml`:

- Backend tests run against an ephemeral MongoDB 7 service in GitHub Actions. The test helper assigns unique throwaway database names.
- Frontend dependencies install with `npm ci`, followed by `npm run build`.
- Pull requests run checks but do not deploy through Render's linked-branch auto-deploy.
- When a commit is pushed to the branch linked to Render, Render waits for GitHub checks to pass before building/deploying that commit.

In GitHub repository settings, protect the deployment branch and require the `Backend tests` and `Frontend production build` checks before merging. In Render, keep the Blueprint-managed `checksPass` auto-deploy setting enabled. If Render does not see the workflow checks, verify the GitHub repository connection and linked branch; do not switch to immediate deploys as a workaround.

## Required integrations and service settings

These values are optional to boot the app, but the matching feature will not work until configured. Add them in Render's Environment UI, never in the YAML:

- Email: `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_FROM_NAME`, `EMAIL_FROM_ADDRESS`.
- SMS verification: `MSG91_AUTH_KEY`, `MSG91_OTP_TEMPLATE_ID`, `MSG91_COUNTRY_CODE`, `VERIFICATION_SECRET`.
- Meta webhooks and channels: `META_APP_ID`, `META_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `INSTAGRAM_VERIFY_TOKEN`, `FACEBOOK_VERIFY_TOKEN`, and the channel credentials required by the selected product flow. Add the Render API URL and webhook paths to Meta after deployment.
- WhatsApp bill attachment links use `PUBLIC_BASE_URL`, which is wired to Render's API URL. If you add a custom API domain, update the Render URL setting and Meta/Razorpay callback URLs.
- Razorpay: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and `PAYMENT_GATEWAY=razorpay`. Set the webhook endpoint to `/api/webhooks/razorpay`.
- AI: `ASSISTANT_PROVIDER`, `ANTHROPIC_API_KEY` and/or `GEMINI_API_KEY`; enable product vector/RAG variables only after the required Atlas vector index is created.
- Cloudinary: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` if the selected upload flow uses it.

`FRONTEND_URL` and `VITE_API_URL` in the Blueprint use the default Render service domains. If you rename either service or attach custom domains, update these values so browser CORS and API requests continue to match.

## Uploads, Redis, and scaling

- The current upload middleware writes files under `backend/uploads`. The Blueprint mounts Render's persistent disk at `/opt/render/project/src/backend/uploads` so those files survive deploys/restarts. Render disks are single-instance and disable zero-downtime deploys for the API. Keep the API at one instance while using this local disk. For horizontal scaling, migrate the upload flow to shared object storage and then remove the disk.
- Redis is required because the Blueprint sets `JOB_QUEUE_BACKEND=bullmq`. The API uses `RUN_BACKGROUND_WORKERS=false`; the separate worker consumes jobs so API instances do not process duplicate work.
- The Redis-compatible queue is configured with persistence and `noeviction`; monitor memory and upgrade the plan before it fills. Do not use the free, non-persistent Key Value plan for production jobs.
- Render's `0.5c-512mb` API/worker resources are the configured starting point. Scale only after controlled performance tests; increasing API instances while using the mounted disk is not supported by this setup.

## Verify after deploy

1. Open `https://converzi-api.onrender.com/`; expect JSON with `success: true`.
2. Open the frontend Render domain; confirm the landing page loads and the browser requests `https://converzi-api.onrender.com/api/...` rather than localhost.
3. Register with a test email after configuring SMTP, verify the email, and sign in with the bootstrap Super Admin credentials.
4. Check the Render worker logs for successful Redis/Mongo connections and queue startup.
5. Test an image upload, trigger a redeploy, and confirm the image is still served from `/uploads/...`.
6. Configure and verify provider webhooks only after the API URL and secrets are set. Use test/sandbox accounts first.

## Rollback

If a deploy fails its build or API health check, Render keeps the prior healthy web deployment active. Fix the failing commit, push again, and wait for both CI checks before Render deploys. For a bad but healthy deploy, use Render's **Manual Deploy → Deploy a specific commit** to restore a known-good commit, then fix the source and push a new commit. Keep database changes backward compatible; do not run seed scripts as deploy hooks.
