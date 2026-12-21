# LinkedInPost dashboard (frontend)

Vite + React + TypeScript + Tailwind. Static build, deployed to GitHub Pages by `.github/workflows/deploy-pages.yml`.

## Run

The frontend is **not** an npm workspace: it has its own lockfile and `node_modules`, but it imports the `@repo/llm-core` workspace package, so install both:

```bash
npm install                    # repo root: workspace packages (@repo/llm-core, ...), wrangler, vitest, playwright
cd frontend && npm install     # the frontend's own dependencies
npm run dev                    # http://localhost:5174 (strict port)
```

`.env.development` points at the local Worker (`http://localhost:8787`) and enables the dev auth bypass; its secret (`local-dev-google-auth-bypass-linkedinpost`) must equal `DEV_GOOGLE_AUTH_BYPASS_SECRET` in `worker/.dev.vars` (a comment in `.env.development` that points at `wrangler.jsonc` is stale; the Worker reads `.dev.vars`). For other environments copy `.env.example` to `.env`. Production builds need only `VITE_GOOGLE_CLIENT_ID` and `VITE_WORKER_URL`; never put secrets in `VITE_*` variables.

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run build` | typecheck and production build (the `prebuild` hook regenerates the feature flags with python3 + PyYAML) |
| `npm run lint` | ESLint, zero warnings allowed (also `npm run lint` at the repo root) |
| `npm test` | Vitest unit tests for frontend code (carousel, theme, lazy-route reload, generation metadata, ...) |
| `npm run e2e` (repo root) | Playwright flow against an in-memory mock worker (`scripts/mock-worker.mjs`), no backend needed. Cases live in `e2e/` (`onboarding.mjs` first run, `smoke.mjs` routes and core loop, `negative.mjs` failure injection) |
| `npm run e2e:real` (repo root) | The same first-run and failure cases plus the core loop, image publishing and an alarm-driven scheduled publish against the real local Worker and generation worker and fake upstreams (`scripts/run-e2e-real.mjs`, `e2e/real.mjs`) |
| `npm run verify` (repo root) | Runs every offline check in order (typecheck, lint, tests, Python, all e2e suites) and stops at the first failure (`scripts/verify.mjs`) |

## Layout

* `src/pages/` workspace pages (Topics, Campaign, Rules, Usage, Settings, Connections)
* `src/features/` feature modules: onboarding, review editor, variants, content flow
* `src/components/` shared UI and the design system primitives (`design-system/` documents tokens)
* `src/generated/features.ts` is generated from `features.yaml` by `scripts/generate_features.py`; do not edit it

## Running against a local backend without secrets

`node scripts/fake-upstream/stack.mjs` (repo root) boots the real Worker and generation worker against fake upstreams and prints the Worker URL. Shell variables override `.env.development`:

```bash
VITE_WORKER_URL=http://127.0.0.1:<worker-port> \
VITE_DEV_GOOGLE_AUTH_BYPASS=true \
VITE_DEV_GOOGLE_AUTH_BYPASS_SECRET=e2e-bypass-secret \
npm run dev
```

The dev server is pinned to port 5174 (`strictPort`): stop any other process using it first. See [../SETUP.md](../SETUP.md#local-development-without-secrets) for the full guide, the environment variable reference and the first-deploy smoke test.
