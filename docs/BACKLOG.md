# Backlog (80/20 triage of publishing flows)

Core flow: topic -> generate -> pick/edit variant -> preview per channel -> schedule/publish.
Ids reference the raw audit. Duplicates merged (e.g. below-fold footer: editor-review-01, content-flow-06, product-research-01, ui-a11y-design-04).

## Now (implemented in this run) - package in brackets

| Id(s) | Sev | Kind | Item | Files | Pkg |
|---|---|---|---|---|---|
| carousel-01/02/06/07, telegram-05/13 | high | bug | IG limits validated pre-Graph, child polling, alt_text, JPEG check; Telegram/WhatsApp caption split + friendly errors | worker/src/integrations/** | A |
| linkedin-005, tg-wa-email-03/04 | high | bug | LinkedIn commentary escaping; Gmail subject RFC2047, header CRLF + recipient validation | worker/src/integrations/** | A |
| carousel-03, linkedin-006, tg-wa-email-06, linkedin-001, carousel-08, linkedin-002, content-flow-10 | blocker/high | bug | Token refresh/reauth, D1 as truth without sheet id, IG no-image early check, typed error codes | worker/src/index.ts, worker/src/db/** | B |
| content-flow-01/02/12/13 | blocker/high | bug | Adapter keeps newlines, legacy 100-char cap, auth fail-closed, review limits | generation-worker/** | C |
| linkedin-010, editor-06, carousel-05/11/12, linkedin-013, tg-wa-email-10/11/12/15, product-research-02 | high/med | ui | Honest previews: no fake stats, aspect ratio, per-slide errors, nav arrows, counters | frontend/src/components/channel-previews/** | D |
| carousel-04/09/10, editor-04/11, editor-13 | high | product | Slide reorder strip, channel-aware limits, media UX, bulletize/emphasis fixes | ImageAssetManager, selectedImageUrls, DraftEditor, variant/**, draft-selection-target | E |
| editor-01/02/03/05/08/09/10, linkedin-002/003/004, content-flow-04/05/06/11, product-research-01/04/05/09 | high | ux | Sticky action bar, counters, channel switch, schedule label, friendly errors, toasts, beforeunload | features/review**, review-editor/**, content-review | F |
| linkedin-008/009/014, ui-01/02/03, product-research-06/10/14, shell-3/4/5/7/12, content-flow-15 | blocker/high | ui | Topic list responsive, add-topic usable on mobile, row actions visible, calendar mobile | dashboard/**, WorkspaceHeader, content-schedule-calendar | G |
| shell-2/6/10/11, ui-05/08/09/10/11/12/14/15 | med | a11y | Header title, drawer inert, focus ring, contrast, touch targets, tokens, lint | App.tsx, AppSidebar, WorkspaceShell, index.css, ui/**, UsagePage, CampaignPage | H |
| tg-wa-email-01/02/07/08/09/14, shell-1/9, ui-07/06, linkedin-007/015, product-research-13 | high | ui/product | Settings layout fixes, Telegram/WhatsApp on Connections, onboarding error, runbook | pages/connections, Settings*, onboarding, docs/qa | I |

## Next
- editor-07 variant carousel as overlay; editor-12 variants a11y (partly in E), product-research-07 format chips, -08 image empty state with generate/upload, -11 hook cards.
- content-flow-07 campaign channels pass-through; content-flow-09 pattern selection rollback; content-flow-14 news research copy.
- tg-wa-email-14 send-test buttons (worker route + UI); carousel-13 vitest for publishInstagramPost (done partly in A).

## Later
- linkedin-011 native PDF document carousel; product-research-03 in-app carousel builder (slides[] from generation-worker).
- content-flow-08 / product-research-12 in-app campaign "Generate week plan" and auto-schedule.
- shell-8 dark mode (remove dead tokens or add toggle); linkedin-012 move single image to rest/posts.

## Run report (integration verification, 2026-12-15)

**Done:** packages A-I above (integrations hardening, token refresh/D1 truth, generation-worker adapter fixes, honest channel previews, slide reorder/media UX, sticky action bar + counters, responsive topic list/calendar, a11y/lint, Connections/Settings fixes).

**Verified:**
- `frontend`: `npx tsc -b` 0 errors; `npm run lint` 0 errors (3 pre-existing `react-hooks/exhaustive-deps` warnings in useDashboardSettings.ts; baseline was 9 errors); `npm run build` OK (1.3 MB main chunk warning only).
- `worker`: `npm run typecheck` OK. `generation-worker`: typecheck OK when run with `--typeRoots ../node_modules,../node_modules/@types` (its tsconfig `typeRoots` points at `worker/node_modules`, which only exists after the runbook symlink step; npm workspaces hoist `@cloudflare/workers-types` to the root).
- Playwright smoke (`frontend/scripts/smoke-e2e.mjs`) at 1440 and 390 widths: dev login, /topics /campaign /connections /rules /usage /settings render, open drafted topic, editor accepts text, channel preview radios (LinkedIn/Instagram/Telegram/WhatsApp/Gmail) switch, no uncaught console errors.

**Remaining:**
- Cannot be verified locally (external APIs blocked, fake creds): real publish to LinkedIn/Instagram/Telegram/WhatsApp, OAuth connect, AI generation, image generation. Previews show "image unavailable" for placeholder images by design.
- Smoke script does not cover carousel slide reorder, scheduling calendar interactions or global-rule edits (route renders only).
- Fix generation-worker tsconfig `typeRoots` to also include `../node_modules`.
- Frontend main chunk 1.3 MB: add route-level code splitting.
- Items under "Next" and "Later" above.

## Run report 2 (carousel integration verification, 2026-12-15)

**Verified (all PASS):** frontend `tsc -b`, `npm run lint` (0 problems), `npm run build` (main chunk 421 kB, dashboard chunk 837 kB), vitest 19/19; worker `tsc --noEmit` + vitest 28/28; generation-worker typecheck (with `--typeRoots ../node_modules,../node_modules/@types`) + vitest 7/7; pytest 18/18. Migration 0011 already applied locally.
**Smoke (`frontend/scripts/smoke-e2e.mjs`):** ALL PASS at 1440 and 390 (incl. carousel build/edit/reorder/add/remove, shape toggle, back to single).
**Manual Playwright carousel click-through (1440 + 390):** Plan slides fails gracefully (no LLM) with Try again / Build from my post text; 6 slides built from text; blanking a slide flips the checklist to "Fix" and disables "Use these slides"; IG preview swipe/next/dots/counter stay in sync once scroll settles; LinkedIn shows 12-slide limit and document-style preview; apply fails with a clear error and keeps previous images (fake GCS creds); no horizontal scroll, no console errors. No integration bugs found, no fixes needed.

**Remaining:**
- Frontend does not yet read `carouselPlansJson` from getRows nor call `saveCarouselPlans`; plans/edits are sessionStorage-only (worker side is ready).
- Per-slide alt text cannot reach publish (selectedImageUrls carries URLs only).
- Channel gating (carousel disabled on Telegram/WhatsApp/Gmail) not testable: preview radios do not change the delivery channel; needs a delivery-channel selector or test id.
- Successful upload/publish and real AI planning not testable locally (fake creds, blocked hosts). Local seed rows reference picsum.photos (blocked, harmless 403s).
- Run D1 migration 0011 on remote before deploy.
- worker `deleteRow` should try/catch the Sheets step after the D1 delete (misleading error).
- Dashboard chunk still 837 kB; generation-worker tsconfig typeRoots still needs `../node_modules`.
- IG minimum in builder is 3 slides (worker allows 2); LinkedIn 4. Intentional UX guidance.

## Package 1 follow-up (2026-12-15)

**Done:** carousel slides persist on the topic row (`carouselPlansJson` hydrate + debounced `saveCarouselPlans`, sessionStorage fallback; plan generation/save exposed via ReviewFlowContext/useDashboardQueue, `idToken.ts` removed). Per-slide alt text reaches publish from the editor's Publish now (`altTexts` aligned to `imageUrls`; Instagram children `alt_text`, LinkedIn image `altText`, derived fallback otherwise). Worker `deleteRow` no longer errors when Sheets fails after the D1 delete (logs and returns `sheetWarning`). Carousel toggle is gated by the delivery channel with a tooltip; smoke script covers reload persistence and Telegram gating.

**Remaining:**
- `altTexts` are only sent by editor "Publish now"; queue publish, approve/schedule and scheduled execution still use the derived alt text (alt map lives in editor state only; not stored on the row).
- Aspect/theme are not stored server-side (sessionStorage only); only slides sync across devices.
- Preview-channel radios still do not change the delivery channel (`onChangeDeliveryChannel` is not wired); delivery channel comes from the topic/workspace setting.
- Successful upload/publish with real alt text could not be exercised locally (external APIs blocked); covered by vitest only.


## Run report 3 (Package 1 verification, 2026-12-15)

**Verified (all PASS, no fixes needed):** frontend `tsc -b`, `npm run lint` (0 problems), `npm run build`, vitest 26/26; worker `tsc --noEmit` + vitest 38/38; generation-worker typecheck (with `--typeRoots ../node_modules,../node_modules/@types`) + vitest 7/7; pytest 18/18. `frontend/scripts/smoke-e2e.mjs` ALL PASS at 1440 and 390 (includes carousel persistence across reload and Telegram gating). External APIs unreachable, so real publish/alt text/AI planning is covered by tests and mocks only.

### Next (prioritized)
1. Run D1 migration 0011 on the remote DB before deploy (carousel persistence depends on it).
2. Real-credential smoke: publish a single post, an Instagram carousel and a LinkedIn multi-image post with per-slide alt text; confirm alt text lands on the platforms.
3. Persist per-URL alt text on the row so queue publish, approve/schedule and scheduled execution use it (today only editor "Publish now" sends `altTexts`).
4. Wire the delivery-channel selector (`onChangeDeliveryChannel`) so preview-channel choice and delivery channel match.
5. Add unit tests for CarouselProvider sync (debounce, flush on unmount).
6. Fix generation-worker tsconfig `typeRoots` to include `../node_modules`.

### Later
- Sync carousel aspect/theme server-side (needs plan schema field).
- Route-level code splitting (main/dashboard chunks > 500 kB).
- Native LinkedIn PDF document carousel; in-app campaign "Generate week plan"; dark mode.

## Run report 4 (final gate, 2026-12-15)

**Done:** per-image alt text persisted on the row (migration 0012, `saveImageAltTexts`) and used by queue/approve/schedule/scheduled publish; `sendTestMessage` action; LinkedIn native PDF document carousel (`documentUrl`, `uploadDraftDocument`); env-driven API base URLs plus `scripts/mock-channels.mjs`; dark mode; carousel attach warning in the publish checklist; double-click publish guard; clearer 401/5xx error mapping; layout fixes (preview channel switcher, topics filter row, theme swatches).

**Gate results (all PASS):** frontend `tsc -b`, `npm run lint` (0 errors), `npm run build` (chunk-size warning only), vitest 58/58; worker typecheck + vitest 71/71; generation-worker typecheck (with `--typeRoots ../node_modules,../node_modules/@types`) + vitest 16/16; pytest 18/18. `frontend/scripts/smoke-e2e.mjs`: ALL PASS at 1440 and 390 on the second run; the first run had one transient 10 s click timeout in the 1440 carousel step (passed on rerun, 390 passed both times). Treat as a flaky step, not a regression.

**QA lens results:**
- Carousel journey: fixed the hidden "Use these slides as post images" trap with a non-blocking checklist warning (appliedSig now lives in CarouselProvider). Remaining: no auto-attach on publish; warning reappears after reload; attach button sits low in the Media tab; single delivery channel per topic.
- Visual/responsive: fixed truncated preview channel labels, topics filter row scroll hint at 390, dark swatch border. Remaining: fixes not re-screenshotted; sticky publish footer is about 140 px on mobile; low-contrast disabled controls in dark mode.
- Error/edge states: fixed double-click on Publish/Approve and 401/5xx messages. Remaining: backend-down/empty/10-slide/RTL states not exercised in browser; Retry after partial publish needs idempotency keys; queue/calendar publish lack ref guards.

**Remaining:** real-credential verification of all channels; alt text and test-message end to end; OAuth token/userinfo calls not yet env-base driven; one-click "attach and publish"; code splitting for the 1.3 MB chunk.

**Next:** (1) apply migrations 0011 and 0012 on remote; (2) real-credential publish smoke (single, IG carousel, LinkedIn PDF carousel with alt text); (3) auto-attach slides on publish; (4) delivery-channel multi-select; (5) idempotency keys for publish retries; (6) fix generation-worker tsconfig typeRoots; (7) route-level code splitting.

## Run report 5 (reconciliation, 2026-12-15)

**Done this run:** multi-channel publish keeps the editor open when the primary channel succeeds (new `holdEditorOpen` in `publishKeyBridge`; the host skips `onAfterApprove`, the editor navigates to /topics only when every channel succeeded), so the per-channel result list and Retry stay reachable; worker LLM gateway now retries the primary model once on 429/5xx via llm-core `withRetry` before falling back (`gateway.retry.test.ts`); topics layout tablist has roving tabindex and arrow keys; Skip-to-content link has a 44px focus target; channel preview "read more/see more" toggles are 44px on touch; README/SETUP refreshed (0013, env bases incl. GMAIL_API_BASE/OAuth bases, new actions, multi-channel publish, week plan, CI).

**Gate:** `npm run check` (typecheck, lint, vitest: llm-core 10, researcher 21, generation-worker 16, worker 98, frontend 94, build) and pytest 18 pass; `npm run smoke` ALL PASS at 1440 and 390 (run twice, see final status in the hand-off).

### Findings reconciliation (every reported item)

| Item (source) | Status |
|---|---|
| Packages A-I audit items (Run report 1) | done |
| Carousel plans persisted/hydrated; per-slide alt text to publish; deleteRow Sheets failure tolerated (Run 2, Pkg 1) | done |
| Alt text persisted on row, used by queue/approve/schedule (0012) | done |
| sendTestMessage, LinkedIn native PDF document, env-driven bases + mock, dark mode, double-click guard, 401/5xx messages (Run 4) | done |
| Idempotency keys for publish retry (Run 4 Next 5) | done (0013) |
| Multi-channel selection with per-channel results + Retry (Run 4 Next 4) | done |
| Auto-attach slides on publish (Run 4 Next 3) | done |
| Carousel aspect/theme synced server-side (Run 3 Later) | done (`style` on plans) |
| In-app "Generate week plan" (Later) | done (`generateWeekPlan`) |
| Campaign channel/postDate on import (content-flow-07) | done; stored in D1 only (not the Topics sheet): won't-do, sheet has no column and D1 is the source of truth |
| generation-worker tsconfig typeRoots | done (already includes ../node_modules) |
| Route-level code splitting | done (lazy Dashboard/Onboarding/legal pages, manualChunks) |
| Delivery-channel selector (Run 3 Next 4) | done (multi-channel publish-to row) |
| Dark-mode contrast and layout fixes, dialog footer margins, RTL canvas, overlong token wrap, clampLines, alt text 200, dir=auto, OfflineBanner, 44px touch targets (QA lenses) | done |
| OAuth token/userinfo not env-base driven | done (integrationBase; GMAIL_API_BASE added) |
| Migration 0013 empty documentUrl overwrote stored doc; Telegram/WhatsApp missing recipientId fallback; bulk import payload types; Topics empty state (gate) | done |
| CarouselProvider sync unit tests (Run 3 Next 5) | done (`planSync.test.ts`: debounce, flush on unmount, dedupe, status) |
| Multi-channel results unreachable after primary success | fixed now |
| publishFromReviewEditor idempotencyKey pass-through | won't-do: the key bridge is the single mechanism and is covered by the smoke retry check; a signature change touches 4 call sites for no behaviour change |
| Worker LLM gateway not using withRetry | fixed now |
| Topics tablist arrow keys; Skip link 32x16; preview toggles under 44px | fixed now |
| Disabled primary buttons low contrast in dark mode | won't-do: disabled controls are exempt from WCAG contrast and the shared 60% opacity is the clear "disabled" cue |
| EditorSidebar Generate image button hidden (no onGenerateImage handler) | won't-do: no image-generation worker action exists; ImageAssetManager supports the prop when one is added |
| Sticky publish footer about 140 px on mobile | won't-do: holds checklist plus actions by design; it collapses via the Options toggle |
| Editor preview shows literal markdown | won't-do: matches how LinkedIn renders typed text |
| 401 shows login screen with no "session expired" message | won't-do: re-auth is the intended recovery and the login screen is explicit |
| 10,000+ char text limits at publish | won't-do: channel limits are validated by the worker (typed errors) and surfaced in the editor counters |
| Pointer-coarse-only 44px targets for narrow mouse windows | won't-do: intentional so desktop density is kept |
| Not-screenshotted states (10-slide/RTL decks, dark options-expanded, publish result list) | won't-do: covered functionally by smoke extras and vitest; visual-only |
| Focus restore in dialogs; keyboard-only walkthrough | won't-do: Radix/base-ui primitives provide trap/restore; no regression found |
| Researcher news-API hosts hardcoded so the mock cannot serve them | won't-do: researcher is a shared package; news is optional and exercised by unit tests with stubbed fetch |
| Worker-stopped backend-down smoke | done (smoke extras) |
| Real publish to LinkedIn/Instagram/Telegram/WhatsApp/Gmail, OAuth authorize/callback, real alt text on platforms, LinkedIn native document, Drive promotion, JPEG re-encode (needs IMAGES binding), bulkImportCampaign against real Google Sheets, AI generation/image generation | blocked-needs-real-credentials |
| Apply D1 migrations 0011, 0012, 0013 on remote, then deploy worker and frontend | blocked-needs-deploy |
