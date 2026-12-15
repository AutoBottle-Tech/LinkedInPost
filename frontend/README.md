# LinkedInPost dashboard (frontend)

Vite + React + TypeScript + Tailwind. Static build, deployed to GitHub Pages by `.github/workflows/deploy-pages.yml`.

## Run

From the repo root (npm workspaces):

```bash
npm install
cd frontend && npm run dev     # http://localhost:5174 (strict port)
```

`.env.development` points at the local Worker (`http://localhost:8787`) and enables the dev auth bypass; its secret (`local-dev-google-auth-bypass-linkedinpost`) must equal `DEV_GOOGLE_AUTH_BYPASS_SECRET` in `worker/.dev.vars` (a comment in `.env.development` that points at `wrangler.jsonc` is stale; the Worker reads `.dev.vars`). For other environments copy `.env.example` to `.env`. Production builds need only `VITE_GOOGLE_CLIENT_ID` and `VITE_WORKER_URL`; never put secrets in `VITE_*` variables.

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run build` (or `npm run build -w frontend` from the root) | typecheck and production build |
| `npm run lint` | ESLint (also `npm run lint` at the repo root) |
| `npm run e2e` (repo root) | Playwright flow against an in-memory mock worker (`scripts/mock-worker.mjs`), no backend needed |
| `npm run e2e:real` (repo root) | Playwright flow against the real local Worker and generation worker plus fake upstreams (`scripts/run-e2e-real.mjs`) |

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
