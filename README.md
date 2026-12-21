---
title: LinkedInPost
description: Create professional LinkedIn (and social) content fast - topic, research, pattern-based drafts, four variants, review, image, schedule and publish.
ms.date: 2026-12-15
ms.topic: overview
---

## What it does

LinkedInPost is a multi-tenant content studio. Sign in with Google, pick a topic, and the app researches it, writes four comparable variants from a content pattern, lets you review and edit, attaches an image, and schedules or publishes to LinkedIn (plus Instagram, Telegram, WhatsApp and Gmail delivery).

### Content formats and tooling

* **Carousels**: an in-app slide builder (plan slides with the generation worker or build them from the post text, reorder, edit, PDF export). Instagram carousels (2 to 10 children) get per-slide `alt_text`; LinkedIn gets a multi-image post or a native PDF document post (`documentUrl` / `documentTitle`, the Worker uploads the PDF through the Documents API). Slides persist on the topic row (`carouselPlansJson`), per-slide alt text on `imageAltTextsJson`.
* **Short videos**: a render pipeline ([video/](video/README.md), FFmpeg plus TTS) driven by Worker render jobs and a GitHub Actions render workflow (`/internal/render-jobs`, signed `/internal/render-callback`, human approval before `/internal/render-publish`). Needs `RENDER_CALLBACK_SECRET` on the Worker and as a GitHub secret.
* **Templates, content diversity, channel limits** (character, hashtag and image limits are enforced per channel before any publish), honest per-channel previews, a route-code-split dashboard with **dark mode**, and a `sendTestMessage` action that sends a labelled test message to a configured Telegram, WhatsApp or Gmail destination.
* **Channel mocks for UI work**: `node scripts/mock-channels.mjs 8799` imitates LinkedIn, Instagram/Graph, WhatsApp, Telegram and Gemini (see [docs/qa/MOCKS.md](docs/qa/MOCKS.md); QA steps in [docs/qa/RUNBOOK.md](docs/qa/RUNBOOK.md)).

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

## Local development without secrets

No Cloudflare, Google or LLM account is needed to develop or to verify the core loop. Local fake upstream servers ([scripts/fake-upstream/](scripts/fake-upstream/)) stand in for Gemini, xAI Grok, OpenRouter, LinkedIn, GitHub, SerpApi and the news APIs, and the real Worker, generation worker and Python bot run against them.

```bash
npm install            # repo root: worker, generation-worker and packages/* workspaces
npm install --prefix frontend   # the frontend has its own lockfile (not a workspace)
npm run verify         # EVERYTHING offline, in order, fail-fast (what CI runs); see SETUP.md
npm run check          # typecheck + lint + unit tests (no network)
npm test               # unit and integration tests only
npm run test:py        # pytest: the Python bot and scheduler against in-memory fakes (pip install -r requirements-dev.txt)
npm run e2e            # Playwright against the real frontend + an in-memory mock worker (fast, UI only)
npm run e2e:real       # Playwright against the REAL worker + generation worker (wrangler dev --local) + fake upstreams
node scripts/fake-upstream/stack.mjs   # boot that real stack and keep it running to click around (prints the URLs)
./linked check         # verify tools and files; also: ./linked migrate local | dev | features
```

Move `worker/.dev.vars` aside before `npm run e2e:real` or `stack.mjs`: variables in it that the stack does not set leak into the test Worker. `./linked dev` (Worker `:8787` plus frontend `:5174`) needs a `worker/.dev.vars`; the frontend ships `frontend/.env.development` that enables the dev auth bypass, so no Google client is required on localhost. The full guide, including a `.dev.vars` that points at the fakes, the environment variable reference and the first-deploy smoke test with real secrets, is in [SETUP.md](SETUP.md#local-development-without-secrets).

## Minimal secrets

You only need **one LLM key** to generate drafts: `GEMINI_API_KEY`, `XAI_API_KEY` (Grok) or `OPENROUTER_API_KEY`. Everything else is optional: `SERPAPI_API_KEY` for richer web research and image search, an image-generation key (`PIXAZO_API_KEY`, `SEEDANCE_API_KEY`, or reuse Gemini), and OAuth client IDs for the networks you connect. A deployed setup additionally needs a Google OAuth client ID for sign-in, `GITHUB_TOKEN_ENCRYPTION_KEY` (base64 of 32 bytes) and the shared secrets that `setup.py` generates.

## Commands

| Command | Purpose |
|---|---|
| `npm run verify` | all offline checks in order, stopping at the first failure: typecheck, lint, unit tests, Python (ruff + pytest), `e2e`, `e2e:real`, `e2e:bot-images` (`-- --list`, `--only`, `--skip`) |
| `npm run check` | typecheck + lint + unit tests |
| `npm run typecheck` / `npm run lint` / `npm test` | individual checks |
| `npm run test:py` | Python tests (`pytest -q`) |
| `npm run e2e` | browser end-to-end run against the mock worker |
| `npm run e2e:real` | browser end-to-end run against the real local backend and fake upstreams (several minutes; `E2E_SKIP_SCHEDULE=1` skips the alarm-driven scheduled publish) |
| `npm run e2e:bot-images` | the Python bot's LinkedIn image upload path against the fake LinkedIn |
| `./linked [dev\|check\|migrate\|features]` | local dev helper |
| `python setup.py --all` | provision and deploy Cloudflare + GitHub secrets |
| `DRY_RUN=1 python linkedin_bot.py publish` | print what the legacy bot would do without posting |

## Known limits

* `publishContent` does not guard against two simultaneous requests for one Approved row (publish once and wait for the row to say Published). It is listed with its workaround in [SETUP.md](SETUP.md#known-gaps-found-by-running-the-real-stack).
* A post's Post Time is UTC unless the schedule call carries an IANA `timeZone` (the legacy bot sends its `PUBLISH_TIMEZONE`); see [SETUP.md](SETUP.md#scheduling-and-time-zones).
* Remaining `npm audit` findings are development-tooling only and are listed with their justification in [SETUP.md](SETUP.md#dependency-audit).
* Offline fakes prove our request building and error handling, not that the real providers accept the requests today; run the [first-deploy smoke test](SETUP.md#first-deploy-smoke-test-with-real-secrets) after deploying with real secrets.

## Legacy Python bot

`python linkedin_bot.py draft|publish` is run hourly by [.github/workflows/linkedin_bot.yml](.github/workflows/linkedin_bot.yml) (one run at a time, no overlap). Notes:

* Unknown actions exit with status 2; any failed post makes the run exit 1.
* A post is marked Published in D1 immediately after LinkedIn returns 201, before any logging or cleanup, so a retry cannot double-post.
* Post Time (`YYYY-MM-DD HH:MM`) is read in `PUBLISH_TIMEZONE` (an IANA name, default `UTC`). A time that has passed is published on the next run; off-hour times within the next hour are handed to the Worker scheduler together with that zone, so the alarm fires at the same instant the bot computed (DST-safe).
* A selected image is uploaded to LinkedIn through the registerUpload flow (single image or multi-image post).
* `DRY_RUN=1` skips LinkedIn, Worker scheduling and D1/sheet writes. For offline runs set `DRY_RUN_MERGED_ROWS=path/to/rows.json` (a JSON array of merged rows) instead of calling the Worker.

## Documentation

* [SETUP.md](SETUP.md): local development without secrets, environment variable reference, deployment, migration order and the first-deploy smoke test
* [worker/README.md](worker/README.md): API Worker reference
* [docs/](docs/): design specs and implementation plans (each carries a status line); [docs/BACKLOG.md](docs/BACKLOG.md) is the triaged publishing-flow backlog, [docs/qa/](docs/qa/) the local QA runbook and mocks, [docs/video-pipeline-research.md](docs/video-pipeline-research.md) the video pipeline design and status
* [video/README.md](video/README.md): the video render pipeline
