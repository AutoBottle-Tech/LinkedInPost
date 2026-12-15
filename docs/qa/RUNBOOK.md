# Local QA Runbook

## URLs / ports
- Frontend (Vite): http://localhost:5173  (use `localhost`, NOT `127.0.0.1` - worker CORS allowlist only has localhost:5173/5174)
- Worker (wrangler dev, env `local`): http://localhost:8787

## One-time setup
```
cd /home/user/LinkedInPost && npm install && (cd frontend && npm install)
# worker/wrangler.jsonc aliases zod to ./node_modules/zod; npm workspaces hoist it to root, so link it (gitignored):
mkdir -p worker/node_modules && ln -s ../../node_modules/zod worker/node_modules/zod
# secrets file (gitignored via .dev.vars*), fake values only:
cat > worker/.dev.vars <<'X'
DEV_GOOGLE_AUTH_BYPASS_SECRET=local-dev-google-auth-bypass-linkedinpost
DEV_GOOGLE_AUTH_BYPASS_EMAIL=dev@example.com
ADMIN_EMAILS=dev@example.com
ALLOWED_EMAILS=dev@example.com
GITHUB_TOKEN_ENCRYPTION_KEY=0000000000000000000000000000000000000000000000000000000000000000
WORKER_SCHEDULER_SECRET=local-scheduler-secret-not-real
GEMINI_API_KEY=fake
X
# local D1 migrations (miniflare, persisted in worker/.wrangler):
cd worker && npx wrangler d1 migrations apply linkedin-pipeline-db --local --env local
```
Frontend needs no extra file: `frontend/.env.development` (committed) already sets `VITE_WORKER_URL=http://localhost:8787`, `VITE_DEV_GOOGLE_AUTH_BYPASS=true` and the matching bypass secret.

## Start / restart
```
S=/tmp/claude-0/s/595084636807/scratchpad
cd /home/user/LinkedInPost/worker   && nohup npm run dev > $S/worker.log 2>&1 &
cd /home/user/LinkedInPost/frontend && nohup npx vite --port 5173 --host localhost > $S/frontend.log 2>&1 &
```
Restart: `pkill -f "wrangler dev"; pkill -f vite` then rerun. Worker is ready when log shows `Ready on http://localhost:8787`.

## Login
Open http://localhost:5173 - the dev Google-auth bypass auto-signs in as "Dev bypass / dev@example.com" (admin) and lands on /topics (onboarding "Connect your accounts" modal; "Skip for now"). Verified with Playwright (chromium; `NODE_PATH=$(npm root -g) node script.js`, require('playwright')).

## Automated smoke test
With the stack running (and at least one Drafted topic seeded):
```
cd frontend && NODE_PATH=$(npm root -g) node scripts/smoke-e2e.mjs     # optional: SHOTS_DIR=/path BASE_URL=http://localhost:5173
```
Runs at 1440 and 390 widths (about 50-60 s total; per-action timeout 10 s) and covers: dev login, all workspace routes render, topic creation via the header "Add topic" form (then deleted again, so reruns stay clean), scheduling calendar (month navigation on desktop, day agenda on mobile, opening an event), global rules edit/save/persist-after-reload (original text restored), Connections page states (a status label and action per channel), draft editor variant switching (text changes per variant), typing in the editor, per-channel preview switching, and the carousel flow (Format toggle -> "Start from post text" -> edit headlines, reorder, add/remove slide, shape toggle, back to single post; auto-skipped with a SKIP line if the builder is absent). Each check is a named PASS/FAIL line; exits non-zero on any FAIL or uncaught console error. Needs a Drafted topic seeded (see below) for the editor/carousel part.

Notes: "Plan slides" (needs the generation worker) and "Use these slides as post images" (uploads) are not exercised locally. Console noise from `deleteRow` ("Invalid GOOGLE_SERVICE_ACCOUNT_JSON") is ignored: with the fake `DEV_SPREADSHEET_ID` the worker deletes the D1 row, then fails on the Sheets call, so the UI shows an error although the topic is gone (only an artifact of the fake sheet id).

## Baseline (2026-12-15)
- `cd frontend && npx tsc -b`: PASS (0 errors)
- `cd frontend && npm run lint`: FAIL - 29 problems (9 errors, 20 warnings); all 9 errors are `react-refresh/only-export-components` (AlertProvider, ui/badge, ui/button, AppSidebar x2, WorkspaceChromeContext x3, ReviewFlowContext)
- `cd frontend && npm run build`: PASS (index chunk 1.27 MB, size warning only)
- `cd worker && npm run typecheck`: PASS (pretypecheck regenerates src/generated/features.ts; no git diff resulted)

## Known limitations
- External APIs (LinkedIn, Instagram, Telegram, WhatsApp, Gmail, Gemini/LLM, news, GCS) are unreachable (sandbox proxy blocks them) and creds are fake: generation, publishing, OAuth connect and image generation will fail. No mock layer exists; add stubs in worker if needed for UI flows.
- wrangler telemetry/update checks to cloudflare.com fail with noisy proxy errors in worker.log; harmless.
- Wrangler warns `services` is not inherited by env.local; GENERATION_WORKER binding is absent locally (AI Draft won't work).
- `npm install` modifies package-lock.json files; revert with `git checkout package-lock.json frontend/package-lock.json` if not intended.

## Local seed data (no external hosts needed)
Blocked hosts: image hosts such as `picsum.photos` (and all LinkedIn/Instagram/Telegram/WhatsApp/Google/LLM APIs) are refused by the sandbox proxy, so never seed remote image URLs; use local `/public` assets (`frontend/public/placeholder-post.svg`, served at `http://localhost:5173/placeholder-post.svg`).

Health check: `curl http://localhost:8787/health` returns `{"ok":true}` when the worker is up.

Dev workspace id: add this line to `worker/.dev.vars` (gitignored) so D1-only features and rows work without a connected Google Sheet, then restart wrangler:
```
DEV_SPREADSHEET_ID=dev-sheet-local
```

Seed a "Drafted" row with 4 variants and local images (run after the dev login has created your user row by opening the app once):
```
cd worker && npx wrangler d1 execute linkedin-pipeline-db --local --env local --command "
INSERT OR REPLACE INTO pipeline_state
 (user_id, spreadsheet_id, topic_id, topic_key, topic, date, status,
  variant1, variant2, variant3, variant4,
  image_link1, image_link2, image_link3, image_link4)
VALUES
 (COALESCE((SELECT id FROM users LIMIT 1),'dev-sheet-local'), 'dev-sheet-local', 'seed-1', 'seed-1',
  'Why small teams ship faster', '2026-12-15', 'Drafted',
  'Variant 1: small teams cut meetings and ship.', 'Variant 2: fewer handoffs, faster feedback.',
  'Variant 3: ownership beats process.', 'Variant 4: ship small, learn fast.',
  '/placeholder-post.svg', '/placeholder-post.svg', '/placeholder-post.svg', '/placeholder-post.svg');"
```
If the row does not appear on /topics, check `SELECT id, email FROM users;` and `SELECT user_id, topic_id FROM pipeline_state;` so the user_id matches.
