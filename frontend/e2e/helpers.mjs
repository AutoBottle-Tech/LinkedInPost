/**
 * Shared Playwright plumbing for the two e2e modes (mock worker: smoke.mjs, real local worker: real.mjs) and the
 * negative-case library (negative.mjs).
 */
import { createRequire } from 'node:module'
import path from 'node:path'

// Playwright is installed globally in this repo's environments (not a project dependency); resolve it flexibly.
const require = createRequire(import.meta.url)
export function loadPlaywright() {
  for (const id of ['playwright', '@playwright/test', 'playwright-core']) {
    try { return require(id) } catch { /* try next */ }
  }
  throw new Error('Playwright not found. Install it (npm i -D playwright) or set NODE_PATH to a global install.')
}

/** Console noise that is not an app defect (dev-server HMR, favicon, third-party SDKs that need a real Google origin). */
export const IGNORED_CONSOLE = [/favicon/i, /\[vite\]/i, /accounts\.google\.com/i, /gsi\/client/i, /Download the React DevTools/i, /net::ERR_(BLOCKED|FAILED|ABORTED)/i]

/**
 * Small reporter shared by a run: collects failures/warnings, prints `ok`/`FAIL` lines, and builds pages whose
 * uncaught errors and `console.error`s are recorded as failures unless `expectConsoleErrors` allows them.
 */
export function createReporter({ browser, artifactsDir }) {
  const failures = []
  const warnings = []
  const fail = (msg) => { failures.push(msg); console.error(`  FAIL ${msg}`) }
  const pass = (msg) => console.log(`  ok   ${msg}`)

  async function newPage(viewport, label, { expectConsoleErrors = [] } = {}) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: 1 })
    // The Google Identity Services script is served from accounts.google.com, which is unreachable from CI/sandboxes. Without
    // it @react-oauth/google throws "gis is not defined" on the sign-in screen, so answer with a tiny inert stand-in.
    await context.route(/^https:\/\/accounts\.google\.com\//, (route) => route.fulfill({
      status: 200, contentType: 'application/javascript',
      body: 'window.google={accounts:{id:{initialize(){},renderButton(){},prompt(){},cancel(){},disableAutoSelect(){},revoke(){}},oauth2:{initTokenClient(){return{requestAccessToken(){}}},initCodeClient(){return{requestCode(){}}}}}};',
    }))
    // Fail an action quickly instead of burning Playwright's 30 s default per missing element.
    context.setDefaultTimeout(Number(process.env.E2E_ACTION_TIMEOUT_MS || 20_000))
    const page = await context.newPage()
    page.on('pageerror', (e) => fail(`[${label}] uncaught page error: ${e.message}`))
    page.on('console', (m) => {
      if (m.type() !== 'error') return
      const text = m.text()
      if (IGNORED_CONSOLE.some((re) => re.test(text))) return
      if (expectConsoleErrors.some((re) => re.test(text))) return
      fail(`[${label}] console.error: ${text.slice(0, 300)}`)
    })
    return { context, page }
  }
  const shot = (page, name) => page.screenshot({ path: path.join(artifactsDir, name), fullPage: false }).catch(() => {})
  const visible = (page, role, name) => page.getByRole(role, { name }).filter({ visible: true }).first()
  /** Run a named step; a failure is recorded and rethrown (callers decide whether the scenario can continue). */
  const step = async (label, fn) => {
    try { await fn(); pass(label) } catch (e) { fail(`${label}: ${String(e.message).split('\n')[0]}`); throw e }
  }
  /** Like `step`, but swallows the error so independent cases keep running. */
  const check = async (label, fn) => {
    try { await step(label, fn); return true } catch { return false }
  }
  return { failures, warnings, fail, pass, newPage, shot, visible, step, check }
}

/** Poll until `fn` returns truthy (or throw with `label` after `ms`). */
export async function waitUntil(fn, label, ms = 30_000, every = 250) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v } catch (e) { last = e }
    await new Promise((r) => setTimeout(r, every))
  }
  throw new Error(`Timed out waiting for ${label}${last ? `: ${last.message}` : ''}`)
}

/** Base64url payload the topic editor route uses: /topics/<b64({"id": topicId})>. */
export const topicEditorPath = (topicId) => `/topics/${Buffer.from(JSON.stringify({ id: topicId })).toString('base64').replace(/=+$/, '')}`

/**
 * Topic-list helpers. The dashboard list has changed shape between revisions (a per-row "Open: / Review: / Edit:" button and a
 * "More actions" menu, versus always-visible icon actions plus a right rail), so every helper accepts either shape and only
 * relies on stable accessible names: the row (`listitem` named `Topic: <topic>`) and the `... for/: <topic>` action labels.
 */
export const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const topicRow = (page, topic) => page.getByRole('listitem', { name: new RegExp(`^Topic: ${escapeRe(topic)}`) }).filter({ visible: true }).first()
export const waitForTopicRow = (page, topic, timeout) => topicRow(page, topic).waitFor({ timeout })

/** Open the editor of a topic that already has a draft ("Review: x" / "Edit draft: x" / "Edit schedule or content: x" / "Edit: x"). */
export async function openDraftedTopic(page, topic) {
  const name = new RegExp(`^(Review|Edit draft|Edit schedule or content|Edit|Open): ${escapeRe(topic)}`)
  const button = page.getByRole('button', { name }).filter({ visible: true }).first()
  if (await button.count()) { await button.click(); return }
  await topicRow(page, topic).click()
  await page.getByRole('button', { name: 'Open editor' }).filter({ visible: true }).first().click()
}

/**
 * Open the editor of a topic that has no draft yet. Older list layouts had an "Open: x" button for it; the current one has none
 * (a pending topic is drafted with AI Draft), so fall back to the topic's editor route with the id the backend stored.
 */
export async function openPendingTopic(page, { baseUrl, topic, topicId }) {
  const button = page.getByRole('button', { name: new RegExp(`^Open: ${escapeRe(topic)}`) }).filter({ visible: true }).first()
  if (await button.count()) { await button.click(); return }
  if (!topicId) throw new Error(`no "Open: ${topic}" button and no topicId to navigate to`)
  await page.goto(`${baseUrl}${topicEditorPath(topicId)}`, { waitUntil: 'networkidle' })
}

/** "AI Draft" dialog for a pending topic: a direct button or the row's "More actions" menu. Ends with the dialog open. */
export async function openAiDraftDialog(page, topic) {
  const direct = page.getByRole('button', { name: `AI generate draft for ${topic}` }).filter({ visible: true }).first()
  if (await direct.count()) { await direct.click(); return }
  await page.getByRole('button', { name: `More actions for ${topic}` }).first().click()
  await page.getByText('AI Draft…').first().click()
}

/** The i-th variant tab of the editor (title "Variant 1: <snippet>" in the current UI, visible text "Variant 1" in older ones). */
export const variantTab = (page, n) => page.getByTitle(new RegExp(`^Variant ${n}\\b`)).or(page.getByText(`Variant ${n}`, { exact: true })).first()

/** Wait until the editor textarea exists and has been filled from the row, so a late sync cannot overwrite what a test types. */
export async function waitForEditorHydrated(page) {
  const editor = page.getByPlaceholder('Write or edit your post…')
  await editor.waitFor()
  await waitUntil(async () => (await editor.inputValue()).trim().length > 0, 'editor text hydrated from the row', 15_000)
  return editor
}

/**
 * Click "4 Variants". The current editor only enables it once a "Rewrite direction" is entered, so fill that when the field exists.
 */
export async function generateFourVariants(page, direction = 'Make the hook stronger and keep it concise.') {
  const field = page.getByPlaceholder(/Examples: make the hook stronger/i).filter({ visible: true }).first()
  if (await field.count()) await field.fill(direction)
  await page.getByRole('button', { name: '4 Variants' }).filter({ visible: true }).first().click()
}

/**
 * Accept the confirmation dialog that may follow "Publish to LinkedIn" / "Schedule for …" ("Publish to LinkedIn now?" -> "Publish now").
 * `isVisible({ timeout })` ignores its timeout, so wait explicitly and carry on when no dialog shows up.
 */
export async function confirmIfAsked(page, name = /^(Publish now|Publish|Confirm|Yes|Schedule)/i) {
  const button = page.getByRole('dialog').or(page.getByRole('alertdialog')).getByRole('button', { name }).filter({ visible: true }).first()
  try { await button.waitFor({ state: 'visible', timeout: 4000 }) } catch { return false }
  await button.click()
  return true
}
