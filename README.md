---
title: LinkedInPost
description: Create professional LinkedIn (and social) content fast - topic, research, pattern-based drafts, four variants, review, image, schedule and publish.
ms.date: 2026-12-15
ms.topic: overview
---

## What it does

LinkedInPost is a multi-tenant content studio. Sign in with Google, pick a topic, and the app researches it, writes four comparable variants from a content pattern, lets you review and edit, attaches an image, and schedules or publishes to LinkedIn (plus Instagram, Telegram, WhatsApp and Gmail delivery).

## Architecture

| Piece | Where | Role |
|---|---|---|
| Dashboard | [frontend/](frontend/) (Vite + React) | Workspace UI: Topics, Campaign, Rules, Usage, Settings, **Connections** |
| API Worker | [worker/](worker/) (Cloudflare Worker + **D1** `linkedin-pipeline-db`, KV, Durable Object) | Auth (Google ID token), per-user tenancy, pipeline state, OAuth callbacks, scheduled publishing |
| **Generation worker** | [generation-worker/](generation-worker/) (Cloudflare Worker + D1 `linkedin-gen-worker-db`) | AI draft pipeline: research, **patterns** ([patterns/](generation-worker/patterns/)) and the **enrichment** modules (psychology, persuasion, storytelling, ...), four-variant creator and selector, image generation |
| Shared packages | [packages/llm-core](packages/llm-core), [packages/researcher](packages/researcher) | LLM provider layer (Gemini, xAI Grok, **OpenRouter**) and news/web research |
| Legacy bot | `linkedin_bot.py`, `linkedin_d1.py`, [scheduler/](scheduler/) | Optional hourly GitHub Actions publisher that reads D1 through the Worker |

D1 is the primary store for topics, drafts, approvals and published posts, scoped per user. Google Sheets is an optional mirror that you connect from the Connections page (set `LINKEDIN_BOT_MIRROR_SHEET=false` to disable mirroring in the Python bot). Feature toggles live in [features.yaml](features.yaml).

## First run: sign in to published post

This is the shortest path once the app is running (locally or deployed).

1. **Sign in** with Google. New accounts get their own isolated workspace.
2. **Onboarding** appears on first login: connect accounts, and optionally paste a Google Sheet URL to mirror content there. Both can be skipped and done later from Connections.
3. **Connect LinkedIn** on the **Connections** page (OAuth popup, tokens are stored encrypted). Instagram, Gmail, Telegram and WhatsApp are optional.
4. **Add a topic** on the Topics page (or bulk import on Campaign).
5. **Generate**: the generation worker researches the topic, picks a pattern, enriches it and returns four variants.
6. **Review and approve**: compare variants, edit, pick an image, approve.
7. **Schedule or publish**: set a post time or publish now. Times on the hour are picked up by the hourly run; off-hour times are handed to the minute-level Durable Object scheduler.

If step 5 does nothing, the generation worker is not deployed or has no LLM key; see [SETUP.md](SETUP.md).

## Quick start (local, no cloud accounts needed)

```bash
npm install                                  # repo root, installs all workspaces
cp worker/.dev.vars.example worker/.dev.vars # add the dev bypass secret + ONE LLM key (SETUP.md)
./linked check                               # verifies tools and files
./linked migrate local                       # create local D1 tables
./linked dev                                 # worker :8787 + frontend :5174
```

The frontend ships with `frontend/.env.development` enabling the dev auth bypass, so no Google client is required on localhost. Details, the mock-worker UI loop and `npm run e2e` are in [SETUP.md](SETUP.md#local-development).

## Minimal secrets

You only need **one LLM key** to generate drafts: `GEMINI_API_KEY`, `XAI_API_KEY` (Grok) or `OPENROUTER_API_KEY`. Everything else is optional: `SERPAPI_API_KEY` for richer web research and image search, an image-generation key (`PIXAZO_API_KEY`, `SEEDANCE_API_KEY`, or reuse Gemini), and OAuth client IDs for the networks you connect. A deployed setup additionally needs a Google OAuth client ID for sign-in.

## Commands

| Command | Purpose |
|---|---|
| `npm run check` | typecheck + lint + unit tests |
| `npm run typecheck` / `npm run lint` / `npm test` | individual checks |
| `npm run test:py` | Python tests (`pytest -q`) |
| `npm run e2e` | browser end-to-end run against the mock worker |
| `./linked [dev\|check\|migrate\|features]` | local dev helper |
| `python setup.py --all` | provision and deploy Cloudflare + GitHub secrets |
| `DRY_RUN=1 python linkedin_bot.py publish` | print what the legacy bot would do without posting |

## Legacy Python bot

`python linkedin_bot.py draft|publish` is run hourly by [.github/workflows/linkedin_bot.yml](.github/workflows/linkedin_bot.yml) (one run at a time, no overlap). Notes:

* Unknown actions exit with status 2; any failed post makes the run exit 1.
* A post is marked Published in D1 immediately after LinkedIn returns 201, before any logging or cleanup, so a retry cannot double-post.
* Post Time (`YYYY-MM-DD HH:MM`) is read in `PUBLISH_TIMEZONE` (default `UTC`). A time that has passed is published on the next run; off-hour times within the next hour are handed to the Worker scheduler.
* This path posts **text only**. Images are attached by the Worker/dashboard publishing path; the bot logs a warning if an image is selected.
* `DRY_RUN=1` skips LinkedIn, Worker scheduling and D1/sheet writes. For offline runs set `DRY_RUN_MERGED_ROWS=path/to/rows.json` (a JSON array of merged rows) instead of calling the Worker.

## Documentation

* [SETUP.md](SETUP.md): full setup, deployment, local development and migration order
* [worker/README.md](worker/README.md): API Worker reference
* [docs/](docs/): design specs and implementation plans (each carries a status line)
