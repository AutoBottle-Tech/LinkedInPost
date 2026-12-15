# Local channel mocks (UI QA)

`scripts/mock-channels.mjs` is a dependency-free node server imitating LinkedIn, Instagram/Facebook Graph (incl. WhatsApp `/messages`),
Telegram Bot API and Gemini `generateContent` (returns 4 variants for the preview prompt, `{"result": ...}` otherwise).

```
node scripts/mock-channels.mjs 8799        # http://localhost:8799
curl localhost:8799/__log                  # last 200 requests seen
```

Routing: first path segment is the original host, e.g. `http://localhost:8799/api.telegram.org/botX/sendMessage`.
Failure injection: `MOCK_FAIL=linkedin,instagram,telegram,llm node scripts/mock-channels.mjs`, or per request header/query `x-mock-fail: 1`.
`/img/...` serves a 1x1 PNG so image fetches work.

## Pointing the worker at it
All base URLs are hardcoded `https://...` literals in worker/src (LinkedIn `integrations/linkedin/index.ts`, Instagram `GRAPH_BASE`,
`integrations/telegram/index.ts`, `integrations/whatsapp/index.ts`, `llm/providers/gemini.ts`, OAuth exchanges in `index.ts`). Rather than
edit each, `worker/src/dev-mocks/redirect-fetch.ts` provides `installMockFetch(url)`, which rewrites those hosts onto the mock.

Proposed worker change (NOT applied; worker/ is owned elsewhere):
1. `worker/src/index.ts`: add `MOCK_CHANNELS_URL?: string;` to `Env`, `import { installMockFetch } from './dev-mocks/redirect-fetch';`,
   and as the first line of the default export `fetch(request, env, ctx)`: `installMockFetch(env.MOCK_CHANNELS_URL);` (no-op when unset).
2. `worker/.dev.vars`: `MOCK_CHANNELS_URL=http://localhost:8799` (local only; never set in prod config).
3. Keep a fake `GEMINI_API_KEY=fake` (see RUNBOOK) so the Gemini provider path is used. AI Draft via the GENERATION_WORKER binding remains absent locally.

Limitations: browser OAuth authorize redirects are not mocked, only token/userinfo exchanges; seed connections with fake tokens instead.
The mock does not validate payloads; unit tests with stubbed fetch remain the source of truth for contracts.
