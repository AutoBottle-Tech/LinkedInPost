---
title: LinkedIn Bot Cloudflare Worker
description: Setup and deployment guide for the Cloudflare Worker backend used by the shared LinkedIn Bot dashboard.
ms.date: 2026-03-26
ms.topic: how-to
---

## Overview

This Worker is the API for the multi-tenant dashboard. It verifies Google ID tokens, scopes all data per user in **D1** (`PIPELINE_DB`, database `linkedin-pipeline-db`), keeps shared config in KV, handles the LinkedIn/Instagram/Meta/Gmail OAuth callbacks (tokens encrypted at rest), delivers to Telegram, schedules publishes with a Durable Object, and forwards draft generation to the **generation worker** ([../generation-worker](../generation-worker)) over the `GENERATION_WORKER` service binding. Google Sheets is an optional mirror (service account), no longer the source of truth.

`/internal/*` routes (merged rows, pipeline upsert, schedule publish, GitHub-automation draft generation) are authenticated with `X-Scheduler-Secret` = `WORKER_SCHEDULER_SECRET` and are used by [../linkedin_bot.py](../linkedin_bot.py).

`setup.py` is the source of truth for the Cloudflare bootstrap flow. If you update this guide or `setup.py`, update the other in the same change. `python setup.py --all` does most of the steps below; the manual steps remain for tighter control. `python setup.py --install-worker-deps` installs dependencies for `worker/` and `generation-worker/`.

For the end-to-end local recipe (dev auth bypass, local D1, generation worker, mock worker and `npm run e2e`) and the migration apply order, see [../SETUP.md](../SETUP.md#local-development).

## What you need

* A Cloudflare account on the free plan
* A KV namespace for shared config and a D1 database (`python setup.py --cloudflare` creates both)
* A Google OAuth client ID for the frontend
* One LLM key on the generation worker (`GEMINI_API_KEY`, `XAI_API_KEY` or `OPENROUTER_API_KEY`)
* Optional: a Google service account JSON key if users mirror content to Google Sheets
* An Instagram app with Instagram Login if you want admins to connect Instagram from the dashboard
* A LinkedIn OAuth app if you want admins to connect LinkedIn from the dashboard
* A Telegram bot token if you want the Worker to deliver approved content to Telegram chats
* A Meta app if you want admins to connect WhatsApp Business from the dashboard

## Install dependencies

```bash
cd worker
npm install
```

The setup script runs this installation step automatically before any Worker-related bootstrap action.

## Create the KV namespace

Create a production and preview KV namespace, then copy the IDs into `wrangler.jsonc`.

```bash
cd worker
npx wrangler kv namespace create CONFIG_KV
npx wrangler kv namespace create CONFIG_KV --preview
```

The expanded setup script can do this for you and update [worker/wrangler.jsonc](wrangler.jsonc) automatically.

## Configure local development

Copy `.dev.vars.example` to `.dev.vars`, then fill in the real values.

Generate the encryption key (`GITHUB_TOKEN_ENCRYPTION_KEY`, base64 of 32 bytes) with:

```bash
openssl rand -base64 32
```

Use `CORS_ALLOWED_ORIGINS` to list the frontend origins that can call the Worker.
For GitHub Pages, that is usually your production Pages origin plus local Vite URLs. This repo’s Vite dev server uses **port 5174** (`strictPort` in `frontend/vite.config.ts`), so include both `http://localhost:5173` and `http://localhost:5174` unless you change the port.

The setup script writes [worker/.dev.vars](.dev.vars) automatically when you run `python setup.py --cloudflare` or `python setup.py --all`.

Run the Worker API with `npm run dev` from the `worker` directory. That uses Wrangler `--env local` and listens on **port 8787** so it matches the usual frontend `VITE_WORKER_URL=http://localhost:8787`. If something else already uses 8787, stop that process or change both the `--port` flag and `VITE_WORKER_URL`. The `local` environment binds `CONFIG_KV` to the **preview** namespace only so local runs do not read or write production KV. Secrets still come from `.dev.vars`. To run on Cloudflare's network with those same `local` bindings, use `npm run dev:remote`. To start `wrangler dev` without the `local` environment (root profile only), use `npm run dev:default`.

If Wrangler logs `Error: self-signed certificate in certificate chain`, Node cannot validate TLS to Cloudflare (common behind corporate TLS inspection). Point Node at your org’s CA bundle, for example `export NODE_EXTRA_CA_CERTS=/path/to/corp-root.pem`, then run `npm run dev` again.

Preview KV often has no `shared-config` yet, so the queue stays empty until you either copy that key from production KV or set `DEV_SPREADSHEET_ID` in `.dev.vars` to your Google Sheet id (from the spreadsheet URL). That variable is local-only and overrides the stored spreadsheet id when present.

## Required environment values

| Variable | Purpose |
|---|---|
| `ALLOWED_EMAILS` | Space-separated or comma-separated Gmail addresses allowed to use the dashboard |
| `ADMIN_EMAILS` | Optional list of users who can edit shared settings |
| `GOOGLE_CLIENT_ID` | OAuth client ID used by the frontend Google sign-in button |
| `GOOGLE_CLOUD_STORAGE_BUCKET` | Bucket used for generated draft images and post-publish cleanup |
| `DELETE_UNUSED_GENERATED_IMAGES` | Enables deletion of non-selected generated images after successful publish |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Full service-account JSON used to call Google Sheets |
| `GITHUB_TOKEN_ENCRYPTION_KEY` | Base64-encoded 32-byte AES key used to encrypt the stored GitHub token |
| `CORS_ALLOWED_ORIGINS` | Allowed frontend origins for cross-origin requests |

To enable popup-based channel connection from the dashboard, add these too:

| Variable | Purpose |
|---|---|
| `INSTAGRAM_APP_ID` | Instagram app ID exposed as a Worker var |
| `INSTAGRAM_APP_SECRET` | Instagram app secret stored as a Worker secret |
| `LINKEDIN_CLIENT_ID` | LinkedIn OAuth client ID exposed as a Worker var |
| `LINKEDIN_CLIENT_SECRET` | LinkedIn OAuth client secret stored as a Worker secret |
| `META_APP_ID` | Meta app ID exposed as a Worker var |
| `META_APP_SECRET` | Meta app secret stored as a Worker secret |

Register these redirect URLs in the provider dashboards:

* `https://<your-worker-domain>/auth/instagram/callback`
* `https://<your-worker-domain>/auth/linkedin/callback`
* `https://<your-worker-domain>/auth/whatsapp/callback`

Instagram publishing currently supports approved image posts only. The Worker uses the approved text as the caption and rejects text-only rows for this channel.

Telegram delivery does not require an OAuth app. After the Worker is deployed, an admin can open the dashboard settings, store a Telegram bot token, and add saved chat IDs such as `@channelusername` or `-1001234567890`.

For generated images, the repository now assumes a Google Cloud Storage bucket instead of a Google Drive folder. Grant the service account `roles/storage.objectAdmin` on that bucket. The Worker keeps the selected image and deletes the non-selected generated images after successful delivery across LinkedIn, Instagram, Telegram, and WhatsApp.

If you plan to use browser-side `fetch()` requests against the bucket from custom tooling, add a bucket CORS policy that covers your dashboard origins. Standard image tags and channel-side URL fetches do not require bucket CORS.

## Run locally

```bash
./linked migrate local     # from the repo root: apply D1 migrations locally
cd worker && npm run dev   # http://localhost:8787
```

Set `DEV_GOOGLE_AUTH_BYPASS_SECRET` in `.dev.vars` (matching `VITE_DEV_GOOGLE_AUTH_BYPASS_SECRET` in the frontend) to skip Google Sign-In on localhost.

## Deploy

Prepare a JSON secrets file for deployment:

```bash
cd worker
cat > .deploy-secrets.json <<'EOF'
{
	"GOOGLE_SERVICE_ACCOUNT_JSON": "{\"type\":\"service_account\",...}",
	"GITHUB_TOKEN_ENCRYPTION_KEY": "base64-encoded-key"
}
EOF
```

The setup script builds an equivalent temporary JSON secrets file for you during `python setup.py --deploy-worker` or `python setup.py --all`.

Then deploy the Worker:

```bash
cd worker
npx wrangler deploy --env "" --secrets-file .deploy-secrets.json
```

Remove the temporary file after deployment.

After deployment, copy the Worker URL into the frontend as `VITE_WORKER_URL`.

The production URL must return JSON from `GET /`. If it returns HTML, that hostname is serving a static deployment and should not be used as the frontend backend URL.

## Backend behavior

* The Worker verifies the Google ID token on every request.
* Pipeline data (topics, drafts, approvals, published posts) lives in D1, scoped per user.
* Shared dashboard config is stored in KV.
* Stored secrets (GitHub token, channel tokens) are encrypted before they are stored.
* Instagram, LinkedIn, and WhatsApp popup auth codes are exchanged by the Worker and the resulting channel tokens are stored encrypted.
* Telegram bot tokens entered in the dashboard are encrypted before the Worker stores them.
* The browser never talks to Google Sheets, GitHub or the LLM providers directly.