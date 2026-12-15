# LinkedInPost dashboard (frontend)

Vite + React + TypeScript + Tailwind. Static build, deployed to GitHub Pages by `.github/workflows/deploy-pages.yml`.

## Run

From the repo root (npm workspaces):

```bash
npm install
cd frontend && npm run dev     # http://localhost:5174 (strict port)
```

`.env.development` points at the local Worker (`http://localhost:8787`) and enables the dev auth bypass; its secret must equal `DEV_GOOGLE_AUTH_BYPASS_SECRET` in `worker/.dev.vars`. For other environments copy `.env.example` to `.env`. Production builds need only `VITE_GOOGLE_CLIENT_ID` and `VITE_WORKER_URL`; never put secrets in `VITE_*` variables.

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run build` (or `npm run build -w frontend` from the root) | typecheck and production build |
| `npm run lint` | ESLint (also `npm run lint` at the repo root) |
| `npm run e2e` (repo root) | Playwright flow against a mocked API |

## Layout

* `src/pages/` workspace pages (Topics, Campaign, Rules, Usage, Settings, Connections)
* `src/features/` feature modules: onboarding, review editor, variants, content flow
* `src/components/` shared UI and the design system primitives (`design-system/` documents tokens)
* `src/generated/features.ts` is generated from `features.yaml` by `scripts/generate_features.py`; do not edit it

See [../SETUP.md](../SETUP.md) for the full local-development recipe.
