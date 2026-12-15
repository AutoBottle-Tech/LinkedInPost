---
title: LinkedIn Automation Bot
description: Shared LinkedIn content workflow using GitHub Pages, Cloudflare Workers, GitHub Actions, and Google Workspace resources.
ms.date: 2026-03-26
ms.topic: overview
---

## Overview

This repository runs a shared LinkedIn content pipeline.
Approved users sign in from a GitHub Pages dashboard, manage topics in one shared Google Sheet, review generated drafts, and trigger the existing GitHub Actions workflows without handling Google API credentials or GitHub tokens in the browser.
Admins can now also connect shared Instagram, LinkedIn, and WhatsApp channels from the dashboard through popup OAuth flows handled by the Cloudflare Worker, and they can configure Telegram delivery with a stored bot token plus saved chat IDs.

## Architecture

The current deployment model is:

* GitHub Pages hosts the React dashboard
* Cloudflare Workers verifies Google ID tokens, enforces the allowlist, stores shared config in KV, and proxies GitHub dispatch calls
* Cloudflare Workers also owns the Instagram, LinkedIn, and Meta OAuth callback flows, exchanges auth codes server-side, and stores channel tokens encrypted in KV
* A Google service account gives the Worker access to the shared Google Sheet
* SerpApi provides web research snippets and image search results for the Python draft workflow
* GitHub Actions runs the Python draft and publish jobs
* Google Cloud Storage stores generated draft images, while Google Docs keeps the published-post log

## Workflow

1. Add topics to the shared content calendar.
2. Run or schedule the draft workflow with `python linkedin_bot.py draft` through GitHub Actions.
3. Review variants in the dashboard and approve the final post.
4. Run or schedule the publish workflow with `python linkedin_bot.py publish`.

## Setup

Use [SETUP.md](SETUP.md) for the full deployment checklist.

The short version is:

1. Run `python setup.py` to create the shared Google resources.
2. Run `python setup.py --all` to bootstrap the Worker config, deploy the Worker, verify the production URL, and sync GitHub secrets when `wrangler` and `gh` are available.
3. Create a SerpApi key and add `SERPAPI_API_KEY` to the environment used by the Python automation.
4. Keep the GitHub Actions secrets used by the Python automation for any values you do not provide to the setup script.

Only one Cloudflare deployment target is kept in this repository: the API Worker defined in [worker/wrangler.jsonc](worker/wrangler.jsonc). The frontend stays on GitHub Pages.

## Local automation

You can still run the Python jobs locally with a root `.env` file:

```bash
python linkedin_bot.py draft
python linkedin_bot.py publish
```

## Recent additions

* Carousels: per-slide alt text is stored on the topic row (`imageAltTextsJson`, worker action `saveImageAltTexts`) and used by queue, approve/schedule and scheduled publish. LinkedIn native PDF document carousels use `documentUrl`/`documentTitle` (worker action `uploadDraftDocument` uploads the PDF).
* Worker action `sendTestMessage` (`telegram`, `whatsapp`, `gmail`) sends a labelled test message to the signed-in admin's configured destination.
* D1 migrations `0011_carousel_plans.sql`, `0012_image_alt_texts.sql` and `0013_publish_idempotency.sql` must be applied before deploying (`npx wrangler d1 migrations apply linkedin-pipeline-db --remote`).
* Optional env base URLs (`INSTAGRAM_GRAPH_BASE`, `LINKEDIN_API_BASE`, `TELEGRAM_API_BASE`, `WHATSAPP_GRAPH_BASE`, `GEMINI_BASE`, `GMAIL_API_BASE`, OAuth and `META_GRAPH_BASE` bases) redirect integrations to a local mock; see [docs/qa/MOCKS.md](docs/qa/MOCKS.md) and `scripts/mock-channels.mjs`.
* The dashboard supports dark mode; local QA steps are in [docs/qa/RUNBOOK.md](docs/qa/RUNBOOK.md).
* Multi-channel publish: the editor publishes to several channels at once with a per-channel result list and Retry for failed channels only. Each attempt carries an `idempotencyKey` so a retry never double-posts (worker returns `deduped: true`).
* Campaign "Generate week plan" (worker action `generateWeekPlan`, deterministic fallback when the LLM is down) turns a theme into scheduled topics; campaign imports can set a channel and post date per row.
* CI runs `npm run check` and pytest on every push (`.github/workflows/ci.yml`); `npm run smoke` runs the Playwright smoke test at 1440 and 390 widths.
