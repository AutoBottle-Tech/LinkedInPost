/**
 * Negative-path e2e cases shared by BOTH e2e modes:
 *   - mock mode  (smoke.mjs): in-memory mock worker with fault injection (`mockBackend`)
 *   - real mode  (real.mjs):  real local worker + generation-worker against the controllable fake upstreams (`realBackend`)
 *
 * A "backend adapter" hides how a failure is provoked; the cases and their UI assertions are identical:
 *   401 -> sign-in screen -> re-login; REAUTH_REQUIRED -> "Reconnect LinkedIn" CTA; generation failure / LLM invalid
 *   JSON / LLM timeout -> an error dialog (no crash, row not corrupted, retry works once the fault is gone);
 *   variants-preview failure; malformed / partial API payloads and non-JSON gateway errors never reach an uncaught
 *   exception (PageErrorBoundary is the allowed worst case, and the app must stay navigable).
 */
import { confirmIfAsked, generateFourVariants, openAiDraftDialog, openDraftedTopic, waitForEditorHydrated } from './helpers.mjs'

/** Any console.error is expected on these pages (handleFailure logs the error it shows); uncaught page errors are not. */
const EXPECT_ANY_CONSOLE_ERROR = [/./]

/**
 * Adapter for the real stack. `inject(kind)` flips the fake upstream into the matching failure mode.
 * @param {{ stack: any, baseUrl: string }} o
 */
export function realBackend({ stack }) {
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`
  return {
    name: 'real',
    /** Create a row (optionally drafted/approved) directly through the real worker RPC. */
    async seed(topic, { status = 'Pending', variants = [] } = {}) {
      const added = await stack.rpc('addTopic', { topic, date: new Date().toISOString().slice(0, 10) })
      if (!added.ok) throw new Error(`addTopic failed: ${JSON.stringify(added)}`)
      let row = added.data
      if (variants.length) {
        const saved = await stack.rpc('saveDraftVariants', { row, variants })
        if (!saved.ok) throw new Error(`saveDraftVariants failed: ${JSON.stringify(saved)}`)
        row = saved.data
      }
      if (status === 'Approved') {
        const r = await stack.rpc('updateRowStatus', { row, status: 'Approved', selectedText: variants[0] || '', selectedImageId: '', postTime: '' })
        if (!r.ok) throw new Error(`updateRowStatus failed: ${JSON.stringify(r)}`)
      }
      return row
    },
    inject: async (kind) => {
      const modes = {
        reauth: { linkedin: '401' },
        'generation-failure': { llm: 'http500' },
        'generation-rate-limited': { llm: 'http429' },
        'generation-invalid-json': { llm: 'invalid-json' },
        'generation-timeout': { llm: 'timeout' },
        'variants-failure': { llm: 'http500' },
        'variants-invalid-json': { llm: 'invalid-json' },
      }[kind]
      if (!modes) throw new Error(`unknown fault ${kind}`)
      await stack.control(modes)
    },
    clear: async () => { await stack.control({ llm: 'ok', linkedin: 'ok', github: 'ok', serpapi: 'ok', llmDelayMs: 0 }) },
    rowStatus: (topic) => stack.d1(`SELECT status FROM pipeline_state WHERE topic = ${q(topic)}`)[0]?.status,
    /** Back to a brand-new account: no topics, onboarding not completed (the real `users.onboarding_completed` flag). */
    resetWorkspace({ onboardingCompleted = false } = {}) {
      stack.d1('DELETE FROM pipeline_state')
      stack.d1(`UPDATE users SET onboarding_completed = ${onboardingCompleted ? 1 : 0}`)
    },
    rowCount: () => Number(stack.d1('SELECT count(*) AS c FROM pipeline_state')[0].c),
    publishedCount: () => stack.fake.state.linkedin.posts.length,
    /** The real worker validates the Google token through the (fake) tokeninfo endpoint. */
    authIsReal: true,
    /** Real generation does ~15 LLM calls; give the timeout case time to run its retries. */
    generationTimeoutMs: 120_000,
  }
}

/**
 * Adapter for the in-memory mock worker used by `npm run e2e`.
 * @param {{ mock: any }} o
 */
export function mockBackend({ mock }) {
  const err = (status, error, code) => ({ status, body: { ok: false, error, code } })
  return {
    name: 'mock',
    async seed(topic, opts = {}) { return mock.seed(topic, opts) },
    inject: async (kind) => {
      mock.clearFaults()
      const faults = {
        reauth: { publishContent: err(409, 'LinkedIn token expired. Reconnect LinkedIn to continue.', 'REAUTH_REQUIRED') },
        'generation-failure': { callGenerationWorker: err(502, 'The AI service is having trouble right now. Try again in a moment.', 'LLM_UNAVAILABLE') },
        'generation-rate-limited': { callGenerationWorker: err(429, 'The AI provider is rate limiting requests. Wait a minute and try again.', 'LLM_RATE_LIMITED') },
        'generation-invalid-json': { callGenerationWorker: err(502, 'The AI returned a response that could not be used. Try again.', 'LLM_BAD_OUTPUT') },
        'generation-timeout': { callGenerationWorker: err(504, 'The AI request timed out. Try again.', 'LLM_TIMEOUT') },
        'variants-failure': { generateVariantsPreview: err(502, 'The AI service is having trouble right now. Try again in a moment.', 'LLM_UNAVAILABLE') },
        'variants-invalid-json': { generateVariantsPreview: err(502, 'The AI returned a response that could not be used. Try again.', 'LLM_BAD_OUTPUT') },
      }[kind]
      if (!faults) throw new Error(`unknown fault ${kind}`)
      Object.assign(mock.faults, faults)
    },
    clear: async () => { mock.clearFaults() },
    rowStatus: (topic) => mock.rows.find((r) => r.topic === topic)?.status,
    resetWorkspace({ onboardingCompleted = false } = {}) {
      mock.rows.length = 0
      mock.state.onboardingCompleted = onboardingCompleted
    },
    rowCount: () => mock.rows.length,
    publishedCount: () => mock.rows.filter((r) => r.status === 'Published').length,
    authIsReal: true,
    generationTimeoutMs: 15_000,
  }
}

/** Rewrite the idToken of every worker RPC so the backend sees an expired/invalid Google token (real 401 path). */
async function breakAuth(page, workerOrigin) {
  await page.route(`${workerOrigin}/**`, async (route) => {
    const req = route.request()
    if (req.method() !== 'POST') return route.continue()
    let body
    try { body = JSON.parse(req.postData() || '{}') } catch { return route.continue() }
    body.idToken = 'expired-google-token'
    return route.continue({ postData: JSON.stringify(body) })
  })
}

/** Answer worker RPCs for one action with a canned response (malformed shape, gateway HTML, ...). */
async function stubAction(page, workerOrigin, action, respond) {
  await page.route(`${workerOrigin}/**`, async (route) => {
    const req = route.request()
    if (req.method() !== 'POST') return route.continue()
    let body = {}
    try { body = JSON.parse(req.postData() || '{}') } catch { /* fall through */ }
    if (body.action !== action) return route.continue()
    return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, ...respond })
  })
}

/**
 * @param {{ backend: ReturnType<typeof realBackend>, baseUrl: string, rep: ReturnType<import('./helpers.mjs').createReporter>, workerOrigin: string }} ctx
 */
export async function runNegativeCases({ backend, baseUrl, rep, workerOrigin }) {
  const { newPage, shot, visible, check: rawCheck } = rep
  const VIEWPORT = { width: 1440, height: 900 }
  const tag = backend.name
  let n = 0
  const uniq = (label) => `${label} ${tag} ${Date.now().toString(36)}${n++}`

  const check = rawCheck

  async function freshPage(label) {
    const { context, page } = await newPage(VIEWPORT, `neg-${tag}-${label}`, { expectConsoleErrors: EXPECT_ANY_CONSOLE_ERROR })
    // Always leave a screenshot of the final state of the case (the evidence for a failure, or the recovered UI).
    const close = context.close.bind(context)
    context.close = async () => { await shot(page, `neg-${tag}-final-${label}.png`); await close() }
    await backend.clear()
    return { context, page }
  }

  const dialogText = (page) => page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({ visible: true }).first()

  // ---- 401 -> sign-in screen -> re-login ------------------------------------------------------------------------
  await check(`[${tag}] 401 mid-session sends the user back to sign-in ("session expired") and re-login recovers`, async () => {
    const { context, page } = await freshPage('401-midsession')
    try {
      await page.goto(`${baseUrl}/topics`, { waitUntil: 'networkidle' })
      await visible(page, 'button', /Add topic/).waitFor()
      // The Google token "expires" while the app is open: every following RPC is answered 401 by the backend.
      await breakAuth(page, workerOrigin)
      await visible(page, 'button', /Refresh/).click()
      await page.getByText(/Your Google session expired/i).first().waitFor({ timeout: 20_000 })
      await shot(page, `neg-${tag}-401-midsession.png`)
      if (await page.evaluate(() => Object.keys(localStorage).some((k) => /token/i.test(k) && localStorage.getItem(k)))) throw new Error('the expired token was kept in localStorage')
      await page.unroute(`${workerOrigin}/**`)
      await visible(page, 'button', /Continue with dev bypass/i).click()
      await visible(page, 'button', /Add topic/).waitFor({ timeout: 20_000 })
    } finally { await context.close() }
  })

  await check(`[${tag}] 401 on page load shows the sign-in screen with an error and re-login recovers`, async () => {
    const { context, page } = await freshPage('401-load')
    try {
      await page.goto(`${baseUrl}/topics`, { waitUntil: 'networkidle' })
      await visible(page, 'button', /Add topic/).waitFor()
      await breakAuth(page, workerOrigin)
      await page.reload({ waitUntil: 'networkidle' })
      await visible(page, 'button', /Continue with dev bypass/i).waitFor({ timeout: 20_000 })
      await page.getByText(/expired|invalid|sign in again/i).first().waitFor({ timeout: 5_000 })
      await shot(page, `neg-${tag}-401-load.png`)
      await page.unroute(`${workerOrigin}/**`)
      await visible(page, 'button', /Continue with dev bypass/i).click()
      await visible(page, 'button', /Add topic/).waitFor({ timeout: 20_000 })
    } finally { await context.close() }
  })

  // ---- REAUTH_REQUIRED -> "Reconnect LinkedIn" CTA --------------------------------------------------------------
  await check(`[${tag}] expired LinkedIn token offers a "Reconnect LinkedIn" CTA (and does not mark the row Published)`, async () => {
    const topic = uniq('Reauth topic')
    const before = backend.publishedCount()
    await backend.seed(topic, { status: 'Approved', variants: ['Reconnect flow post one.', 'Reconnect flow post two.', 'Reconnect flow post three.', 'Reconnect flow post four.'] })
    const { context, page } = await freshPage('reauth')
    try {
      await backend.inject('reauth')
      await page.goto(`${baseUrl}/topics`, { waitUntil: 'networkidle' })
      await openDraftedTopic(page, topic)
      await page.getByRole('button', { name: /Publish to LinkedIn/ }).click()
      await confirmIfAsked(page)
      await page.getByText('Reconnection required').first().waitFor({ timeout: 30_000 })
      await shot(page, `neg-${tag}-reauth.png`)
      const cta = page.getByRole('button', { name: 'Reconnect LinkedIn' })
      await cta.waitFor({ timeout: 5_000 })
      if (backend.publishedCount() !== before) throw new Error('a post was published despite the expired token')
      if (backend.rowStatus(topic) === 'Published') throw new Error('row was marked Published')
      await cta.click()
      await page.waitForURL(/\/connections/, { timeout: 10_000 })
    } finally { await context.close(); await backend.clear() }
  })

  // ---- generation failures --------------------------------------------------------------------------------------
  const generationCases = [
    ['generation-failure', 'provider outage (HTTP 500)', /trouble|unavailable|try again|failed/i],
    ['generation-rate-limited', 'provider rate limit (HTTP 429)', /rate|limit|wait|try again|failed/i],
    ['generation-invalid-json', 'LLM returns invalid JSON', /response|usable|could not|invalid|try again|failed/i],
    ['generation-timeout', 'LLM times out', /time|try again|failed/i],
  ]
  for (const [fault, label, expected] of generationCases) {
    await check(`[${tag}] AI draft failure (${label}) shows an error dialog, leaves the row intact, retry works`, async () => {
      const topic = uniq('Gen failure')
      await backend.seed(topic)
      const { context, page } = await freshPage(fault)
      try {
        await backend.inject(fault)
        await page.goto(`${baseUrl}/topics`, { waitUntil: 'networkidle' })
        await openAiDraftDialog(page, topic)
        await visible(page, 'button', 'Generate Draft').click()
        const dialog = page.getByRole('dialog').filter({ hasText: /Something went wrong/ }).first()
        await dialog.waitFor({ timeout: backend.generationTimeoutMs })
        const text = (await dialog.innerText()).replace(/\s+/g, ' ')
        if (!expected.test(text)) throw new Error(`error dialog text was not a helpful message: "${text.slice(0, 200)}"`)
        if (/\{"|Generation worker error \d+|Error:|stack|at \w+\./.test(text)) throw new Error(`error dialog leaks raw internals: "${text.slice(0, 200)}"`)
        await shot(page, `neg-${tag}-${fault}.png`)
        await dialog.getByRole('button', { name: 'OK' }).click()
        const status = backend.rowStatus(topic)
        if (status !== 'Pending') throw new Error(`failed generation changed the row status to ${status}`)

        // The fault goes away -> the very same action succeeds.
        await backend.clear()
        await page.reload({ waitUntil: 'networkidle' })
        // wrangler dev's workerd occasionally drops the first request over a socket it reused from the previous (failed) call
        // ("Network connection lost" -> "Could not reach the generation service"). That is a local-runtime flake, not the
        // behaviour under test, so a single "could not reach" answer is retried once; anything else still fails the case.
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          await openAiDraftDialog(page, topic)
          await visible(page, 'button', 'Generate Draft').click()
          const ok = page.getByText('Draft generated').first()
          const unreachable = page.getByRole('dialog').filter({ hasText: /Could not reach the generation service/ }).first()
          await ok.or(unreachable).waitFor({ timeout: 90_000 })
          if (await ok.count()) break
          if (attempt === 2) throw new Error('generation service unreachable twice in a row after the fault was cleared')
          rep.warnings.push(`[${tag}] ${fault}: first retry hit "Could not reach the generation service" (local runtime flake); retried once`)
          await unreachable.getByRole('button', { name: 'OK' }).click()
        }
      } finally { await context.close(); await backend.clear() }
    })
  }

  // ---- variants preview failure ---------------------------------------------------------------------------------
  for (const [fault, label] of [['variants-failure', 'provider outage'], ['variants-invalid-json', 'LLM invalid JSON']]) {
    await check(`[${tag}] 4 Variants failure (${label}) is reported and keeps the editor text`, async () => {
      const topic = uniq('Variants failure')
      const row = await backend.seed(topic, { status: 'Drafted', variants: ['Draft one for variants failure.', 'Draft two.', 'Draft three.', 'Draft four.'] })
      const { context, page } = await freshPage(fault)
      try {
        await page.goto(`${baseUrl}/topics`, { waitUntil: 'networkidle' })
        await openDraftedTopic(page, topic)
        const editor = await waitForEditorHydrated(page) // hydrated from the row; a late sync must not overwrite what we type
        const typed = 'My carefully typed unsaved post text.'
        await editor.fill(typed)
        await backend.inject(fault)
        await generateFourVariants(page)
        const dialog = page.getByRole('dialog').filter({ hasText: /Something went wrong|Could not generate/i }).first()
        await dialog.waitFor({ timeout: 90_000 })
        const text = (await dialog.innerText()).replace(/\s+/g, ' ')
        if (/\{"|Error:/.test(text)) throw new Error(`error dialog leaks raw internals: "${text.slice(0, 200)}"`)
        await shot(page, `neg-${tag}-${fault}.png`)
        await dialog.getByRole('button', { name: 'OK' }).click()
        const after = await editor.inputValue()
        if (after !== typed) throw new Error(`the unsaved editor text was lost (now: ${JSON.stringify(after.slice(0, 80))})`)
        if (await page.getByTestId('unsaved-preview-badge').count()) throw new Error('previews appeared despite the failure')
        void row
      } finally { await context.close(); await backend.clear() }
    })
  }

  // ---- malformed / partial API shapes and gateway errors -----------------------------------------------------------
  const malformed = [
    ['getRows returns an object instead of a list', { status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { rows: 'nope' } }) }],
    ['getRows returns null', { status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: null }) }],
    ['getRows rows have wrong field types', { status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: [null, 5, { topic: { x: 1 }, status: 42, topicId: 7, variant1: [1, 2] }, { topic: 'Partial only' }] }) }],
    ['getRows answers with an HTML gateway error', { status: 502, contentType: 'text/html', body: '<html><body>502 Bad Gateway</body></html>' }],
    ['getRows answers with truncated JSON', { status: 200, contentType: 'application/json', body: '{"ok":true,"data":[{"topic":"cut of' }],
    ['getRows answers {ok:false} without an error message', { status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false }) }],
  ]
  for (const [label, response] of malformed) {
    await check(`[${tag}] ${label}: no uncaught exception and the app stays usable`, async () => {
      const { context, page } = await freshPage('malformed')
      try {
        await page.goto(`${baseUrl}/topics`, { waitUntil: 'networkidle' })
        const origin = workerOrigin
        await stubAction(page, origin, 'getRows', response)
        await page.reload({ waitUntil: 'networkidle' })
        await page.waitForTimeout(800)
        const body = (await page.innerText('body')).trim()
        if (body.length < 20) throw new Error('the page went blank')
        const boundary = await page.getByTestId('page-error-boundary').count()
        // Either the page degraded gracefully (alert/empty list) or the route error boundary caught it; both must offer a way on.
        await shot(page, `neg-${tag}-malformed-${label.replace(/\W+/g, '-').slice(0, 40)}.png`)
        const alert = dialogText(page)
        if (await alert.isVisible().catch(() => false)) {
          const ok = alert.getByRole('button', { name: /OK|Not now|Cancel/ })
          if (await ok.count()) await ok.first().click()
        }
        await page.unroute(`${origin}/**`)
        await page.goto(`${baseUrl}/campaign`, { waitUntil: 'networkidle' })
        if (await page.getByTestId('page-error-boundary').count()) throw new Error(`error boundary still showing on a healthy route (first page boundary=${boundary})`)
        if ((await page.innerText('body')).trim().length < 20) throw new Error('could not navigate away from the failure')
      } finally { await context.close() }
    })
  }

  await check(`[${tag}] malformed variants preview payload does not crash the editor`, async () => {
    const topic = uniq('Malformed preview')
    await backend.seed(topic, { status: 'Drafted', variants: ['Malformed one.', 'Two.', 'Three.', 'Four.'] })
    const { context, page } = await freshPage('malformed-preview')
    try {
      await page.goto(`${baseUrl}/topics`, { waitUntil: 'networkidle' })
      const origin = workerOrigin
      await openDraftedTopic(page, topic)
      const editor = await waitForEditorHydrated(page)
      await editor.fill('Some text to expand into variants.')
      await stubAction(page, origin, 'generateVariantsPreview', {
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, data: { scope: 'whole-post', variants: [null, { id: 3 }, { replacementText: { a: 1 } }, 'text'] } }),
      })
      await generateFourVariants(page)
      await page.waitForTimeout(1500)
      if ((await page.innerText('body')).trim().length < 20) throw new Error('the page went blank')
      await shot(page, `neg-${tag}-malformed-preview.png`)
      if (await page.getByTestId('page-error-boundary').count()) {
        // Contained by PageErrorBoundary (not an uncaught crash), but the editor should have rejected the payload instead.
        rep.warnings.push(`[${tag}] FRONTEND: a partial generateVariantsPreview payload (variants with missing/wrong-typed fields) throws during render and is only caught by PageErrorBoundary; the preview mapper should validate/skip bad variants (frontend/src/features/review)`)
        await page.goto(`${baseUrl}/topics`, { waitUntil: 'networkidle' })
        if (await page.getByTestId('page-error-boundary').count()) throw new Error('the error boundary did not recover after navigating away')
      }
    } finally { await context.close() }
  })

}
