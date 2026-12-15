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
The integrations read optional env base URLs (`worker/src/integrations/config.ts`, applied via `configureIntegrationBases(env)`):
`INSTAGRAM_GRAPH_BASE`, `LINKEDIN_API_BASE`, `TELEGRAM_API_BASE`, `WHATSAPP_GRAPH_BASE`, `GEMINI_BASE`, plus the OAuth/token hosts `INSTAGRAM_OAUTH_BASE`, `LINKEDIN_OAUTH_BASE`, `META_GRAPH_BASE`, `GMAIL_API_BASE`, `GOOGLE_OAUTH_BASE`, `GOOGLE_API_BASE` (defaults are the real hosts).
The mock routes on the first path segment, so set each base to `<mock>/<original host>` in `worker/.dev.vars`:
```
INSTAGRAM_GRAPH_BASE=http://localhost:8799/graph.instagram.com
LINKEDIN_API_BASE=http://localhost:8799/api.linkedin.com
TELEGRAM_API_BASE=http://localhost:8799/api.telegram.org
WHATSAPP_GRAPH_BASE=http://localhost:8799/graph.facebook.com
GEMINI_BASE=http://localhost:8799/generativelanguage.googleapis.com
GMAIL_API_BASE=http://localhost:8799/gmail.googleapis.com
GOOGLE_OAUTH_BASE=http://localhost:8799/oauth2.googleapis.com
GOOGLE_API_BASE=http://localhost:8799/www.googleapis.com
INSTAGRAM_OAUTH_BASE=http://localhost:8799/api.instagram.com
LINKEDIN_OAUTH_BASE=http://localhost:8799/www.linkedin.com
META_GRAPH_BASE=http://localhost:8799/graph.facebook.com
GEMINI_API_KEY=fake
```
Mocked: LinkedIn `rest/posts`, `rest/documents?action=initializeUpload` plus binary upload, `v2/assets`; Instagram container/publish; WhatsApp `/messages`
(`MOCK_WA_WINDOW_CLOSED=1` rejects free-form sends with 131047 to exercise the template fallback); Telegram; Gemini.
`/img/x.jpg` serves a JPEG, `/img/x.png` a PNG, `/pdf/x.pdf` a PDF; `/__log` includes JSON request bodies; `/__reset` clears the log.
`worker/src/integrations/mock-channels.integration.test.mjs` starts the mock on a random port and runs the real integrations against it (part of `npm test`).
OAuth token/userinfo exchanges (LinkedIn, Instagram, Meta/WhatsApp, Gmail) and the Gmail send now use the env bases too; the mock serves `oauth2.googleapis.com/token`, `www.googleapis.com/oauth2/v3/userinfo`, `api.instagram.com/oauth/access_token`, LinkedIn `/oauth/v2/accessToken` and Graph `/oauth/access_token`. Gemini uses `GEMINI_BASE`. `MOCK_FAIL=gmail` fails Gmail send/token. The mock also answers the week-plan prompt (`generateWeekPlan`) with a deterministic `{items:[...]}` JSON, so the LLM path is testable locally.
`worker/src/dev-mocks/redirect-fetch.ts` (`installMockFetch(env.MOCK_CHANNELS_URL)`) remains an alternative for those hardcoded hosts.

Limitations: browser OAuth authorize redirects are not mocked, only token/userinfo exchanges; seed connections with fake tokens instead.
The mock does not validate payloads; unit tests with stubbed fetch remain the source of truth for contracts.
