---
title: LinkedIn Bot Cloudflare Worker
description: Setup and deployment guide for the Cloudflare Worker backend used by the shared LinkedIn Bot dashboard.
ms.date: 2026-12-15
ms.topic: how-to
---

## Overview

This Worker is the API for the multi-tenant dashboard. It verifies Google ID tokens, scopes all data per user in **D1** (`PIPELINE_DB`, database `linkedin-pipeline-db`), keeps shared config in KV, handles the LinkedIn/Instagram/Meta/Gmail OAuth callbacks (tokens encrypted at rest), delivers to Telegram, schedules publishes with a Durable Object, and forwards draft generation to the **generation worker** ([../generation-worker](../generation-worker)) over the `GENERATION_WORKER` service binding. Google Sheets is an optional mirror (service account), no longer the source of truth.

`/internal/*` routes (merged rows, pipeline upsert, schedule publish, GitHub-automation draft generation) are authenticated with `X-Scheduler-Secret` = `WORKER_SCHEDULER_SECRET` and are used by [../linkedin_bot.py](../linkedin_bot.py).

`setup.py` is the source of truth for the Cloudflare bootstrap flow. If you update this guide or `setup.py`, update the other in the same change. `python setup.py --all` does most of the steps below; the manual steps remain for tighter control. `python setup.py --install-worker-deps` installs dependencies for `worker/` and `generation-worker/`.

For the end-to-end local recipe (dev auth bypass, local D1, generation worker, fake upstreams, `npm run e2e` and `npm run e2e:real`) and the migration apply order, see [../SETUP.md](../SETUP.md#local-development-without-secrets). The complete list of variables this Worker reads is in the [environment variable reference](../SETUP.md#environment-variable-reference).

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
npm install            # from the repo root: worker is an npm workspace and installs from the root lockfile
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

The setup script writes `worker/.dev.vars` automatically when you run `python setup.py --cloudflare` or `python setup.py --all`.

Run the Worker API with `npm run dev` from the `worker` directory. That uses Wrangler `--env local` and listens on **port 8787** so it matches the usual frontend `VITE_WORKER_URL=http://localhost:8787`. If something else already uses 8787, stop that process or change both the `--port` flag and `VITE_WORKER_URL`. The `local` environment binds `CONFIG_KV` to the **preview** namespace only so local runs do not read or write production KV. Secrets still come from `.dev.vars`. To run on Cloudflare's network with those same `local` bindings, use `npm run dev:remote`. To start `wrangler dev` without the `local` environment (root profile only), use `npm run dev:default`.

If Wrangler logs `Error: self-signed certificate in certificate chain`, Node cannot validate TLS to Cloudflare (common behind corporate TLS inspection). Point Node at your org’s CA bundle, for example `export NODE_EXTRA_CA_CERTS=/path/to/corp-root.pem`, then run `npm run dev` again.

Preview KV often has no `shared-config` yet, so the queue stays empty until you either copy that key from production KV or set `DEV_SPREADSHEET_ID` in `.dev.vars` to your Google Sheet id (from the spreadsheet URL). That variable is local-only and overrides the stored spreadsheet id when present.

## Required environment values

Set these in `.dev.vars` locally, and as `wrangler.jsonc` vars or `wrangler secret put` secrets when deployed. `python setup.py` fills most of them in. The authoritative, audited list (including every optional and testing-only variable) is in [../SETUP.md](../SETUP.md#environment-variable-reference).

| Variable | Purpose |
|---|---|
| `GOOGLE_CLIENT_ID` | OAuth client ID that Google ID tokens must be issued for. Required: when unset, every authenticated action fails with `AUTH_NOT_CONFIGURED` |
| `ADMIN_EMAILS` | Space- or comma-separated admins who can edit shared settings. Empty means no admins |
| `ALLOWED_EMAILS` | Optional sign-in allowlist (space or comma separated). **Empty or unset means any verified Google account can sign up.** The shipped `wrangler.jsonc` contains the placeholder `replace-me-admin@example.invalid`, which blocks everyone until you replace it |
| `GITHUB_TOKEN_ENCRYPTION_KEY` | Base64 of exactly 32 bytes (`openssl rand -base64 32`); encrypts every stored token. Hex is rejected |
| `WORKER_SCHEDULER_SECRET` | `X-Scheduler-Secret` for `/internal/*` (Python bot) and the Durable Object alarm callbacks |
| `CORS_ALLOWED_ORIGINS` | Allowed frontend origins for cross-origin requests |
| `GENERATION_WORKER_URL`, `GENERATION_WORKER_SECRET` | Where the generation worker lives and the Bearer secret it expects (`WORKER_SHARED_SECRET` there). The `GENERATION_WORKER` service binding is used when present. `wrangler.jsonc` ships a production URL, so override it in `.dev.vars` for local runs |
| One of `GEMINI_API_KEY`, `XAI_API_KEY`, `OPENROUTER_API_KEY` | LLM provider for Quick Change, content review and the model catalog (the generation worker needs one too) |
| `ENVIRONMENT` | Set to `production` to hard-disable the dev auth bypass |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Optional unless users mirror to Google Sheets; full service-account JSON |
| `GOOGLE_CLOUD_STORAGE_BUCKET`, `DELETE_UNUSED_GENERATED_IMAGES` | Optional bucket for generated draft images and post-publish cleanup |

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

Set `DEV_GOOGLE_AUTH_BYPASS_SECRET` in `.dev.vars` (matching `VITE_DEV_GOOGLE_AUTH_BYPASS_SECRET` in the frontend; the shipped `frontend/.env.development` uses `local-dev-google-auth-bypass-linkedinpost`) to skip Google Sign-In on localhost. Nothing in `wrangler.jsonc` sets it. `ENVIRONMENT=production` disables the bypass.

`npm run dev` binds the fixed port `8787`; if it is busy start another instance with `npx wrangler dev --env local --port <free port>`.

Without any real keys you can run this Worker against local fake upstreams: `npm run e2e:real` (from the repo root) boots the Worker and the generation worker with `wrangler dev --local` and checks the whole loop, and `node scripts/fake-upstream/stack.mjs` keeps the same stack running for manual use. To use your own `.dev.vars`, add the `*_BASE_URL` overrides described in [../SETUP.md](../SETUP.md#c-your-own-devvars-pointed-at-the-fakes-linked-dev). Unit and integration tests for this Worker run with `npm test` from the repo root (no network).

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

* The Worker verifies the Google ID token on every request (Google `tokeninfo`, fail-closed audience check). Successful lookups are cached in memory for at most 60 s (never beyond the token's own `exp`, keyed by a SHA-256 of audience + token; failures are never cached).
* Pipeline data (topics, drafts, approvals, published posts) lives in D1, scoped per user.
* Shared dashboard config is one JSON document in the D1 table `shared_config` (migration `0014_shared_config.sql`; `0013_user_scoped_settings.sql` makes LLM settings, template assignments and news snapshots per-user for tenants without a Sheet), written with an optimistic compare-and-set on a `version` column and retried on conflict (`src/config-store.ts`), so concurrent admin saves / OAuth connects no longer lose updates. A legacy KV `shared-config` blob is still read until the first write seeds the D1 row; KV is never written again. Env-provided secrets (e.g. `LINKEDIN_ACCESS_TOKEN`) are never copied into the document.
* Scheduling: `/internal/schedule-linkedin-publish` and the in-app `publishContent` action take an optional IANA `timeZone`. With it, `scheduledTime` / the row's Post Time are LOCAL wall time in that zone (DST-safe via `Intl`; a nonexistent spring-forward time shifts forward, an ambiguous fall-back time takes the first occurrence; unknown zone -> 400 `VALIDATION_ERROR`). Without it they are UTC, as before. The response carries `scheduledAtUtc`, and the alarm compares the resolved UTC instant (not the raw string) to decide whether the row was rescheduled.
* D1-only rows (tenants without a connected Sheet) report `rowIndex: 0` / `topicRowIndex: 0` ("no sheet row"); a made-up index would be trusted by Sheets deletes and by `linkedin_bot.py`.
* Per-user OAuth tokens live encrypted in D1 (`social_integrations`); the shared KV document holds only the legacy admin tokens, also encrypted.
* Instagram, LinkedIn, and WhatsApp popup auth codes are exchanged by the Worker and the resulting channel tokens are stored encrypted.
* Telegram bot tokens entered in the dashboard are encrypted before the Worker stores them.
* The browser never talks to Google Sheets, GitHub or the LLM providers directly.

## Local real-stack testing without any real API keys

[scripts/fake-upstream/](../scripts/fake-upstream/) holds plain-node fakes of Gemini, xAI, OpenRouter, LinkedIn (REST and OAuth), GitHub dispatch, SerpApi, the news APIs, Pixazo, Seedance and Google tokeninfo. Every provider base URL is overridable through an env var (`GEMINI_API_BASE_URL`, `XAI_API_BASE_URL`, `OPENROUTER_API_BASE_URL`, `LINKEDIN_API_BASE_URL`, `LINKEDIN_OAUTH_BASE_URL`, `GITHUB_API_BASE_URL`, `SERPAPI_BASE_URL`, `NEWSAPI_BASE_URL`, `GNEWS_BASE_URL`, `NEWSDATA_BASE_URL`, `GOOGLE_TOKENINFO_URL`); unset means the production URLs. `LLM_REQUEST_TIMEOUT_MS` shortens the Worker's per-attempt LLM timeout.

* `.dev.vars` is read by the stack as well: values the stack passes with `--var` win, but anything else in the file leaks in (a different `DEV_GOOGLE_AUTH_BYPASS_EMAIL` makes the shared LinkedIn credential stop applying and publishing fails with `NOT_CONNECTED`). Move `.dev.vars` aside before `e2e:real` or `stack.mjs`.
* `node scripts/fake-upstream/stack.mjs` boots the fakes, the generation worker and this Worker (`wrangler dev --local`, local D1/KV/Durable Object, dev bypass auth) and prints the URLs. Point the frontend at it with `VITE_WORKER_URL=<worker url>` (steps in [../SETUP.md](../SETUP.md#b-the-real-backend-against-fake-upstreams)).
* `npm run e2e:real` drives the real frontend through Playwright against that stack (add topic, real pipeline, edit, approve, publish and scheduled publish through the Durable Object alarm) and asserts on the fake LinkedIn, the fake LLM and local D1, plus negative cases (401, reauth required, LLM 500/429/invalid JSON/timeout, malformed payloads). `E2E_SKIP_SCHEDULE=1` skips the roughly two minute alarm-driven step.
* `POST <fake>/__control` with `{"llm":"invalid-json|timeout|http500|...","linkedin":"401|403|500","github":"422","serpapi":"429"}` switches the fakes into failure modes; `GET <fake>/__state` shows what each upstream received.
