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
