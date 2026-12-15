/**
 * Playwright smoke test guarding the core loop: add topic -> open editor -> 4 Variants -> save one -> approve -> publish,
 * plus "every route renders without console/page errors" at desktop (1440) and mobile (390) widths.
 * Invoked by scripts/run-e2e.mjs (which provides the app URL and the in-memory mock worker).
 */
import { createReporter, loadPlaywright } from './helpers.mjs'
import { mockBackend, runNegativeCases } from './negative.mjs'
import { runOnboardingCases } from './onboarding.mjs'

const ROUTES = ['/topics', '/campaign', '/rules', '/usage', '/connections', '/settings', '/terms', '/privacy-policy']
const VIEWPORTS = [{ name: 'desktop', width: 1440, height: 900 }, { name: 'mobile', width: 390, height: 844 }]
export async function runSmoke({ baseUrl, mock, workerOrigin, artifactsDir, headed = false }) {
  const { chromium } = loadPlaywright()
  const browser = await chromium.launch({ headless: !headed })
  const rep = createReporter({ browser, artifactsDir })
  const { failures, warnings, fail, pass, newPage, shot, visible, step } = rep

  try {
    // 0) First run: onboarding skip -> "Create your first post" CTA -> editor draft; generation failure stays on Topics.
    await runOnboardingCases({ backend: mockBackend({ mock }), baseUrl, rep })

    // 1) Routes render at both widths (route-level error boundary must not show; page must have content).
    for (const vp of VIEWPORTS) {
      const label = `routes@${vp.width}`
      const { context, page } = await newPage(vp, label)
      for (const route of ROUTES) {
        try {
          await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' })
          await page.locator('body').waitFor()
          const text = (await page.innerText('body')).trim()
          if (text.length < 20) fail(`[${label}] ${route} rendered almost nothing`)
          else if (await page.getByTestId('page-error-boundary').count()) fail(`[${label}] ${route} shows the error boundary`)
          else pass(`${label} ${route}`)
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
          if (overflow > 1) warnings.push(`[${label}] ${route} overflows horizontally by ${overflow}px`)
          await shot(page, `route-${vp.name}-${route.replace(/\W+/g, '') || 'home'}.png`)
        } catch (e) { fail(`[${label}] ${route}: ${String(e.message).split('\n')[0]}`) }
      }
      await context.close()
    }

    // 2) Core loop on desktop, then the editor on mobile.
    const topic = 'Why code review matters'
    const { context, page } = await newPage(VIEWPORTS[0], 'core-loop')
    try {
      await step('add topic', async () => {
        await page.goto(`${baseUrl}/topics`, { waitUntil: 'networkidle' })
        await page.getByPlaceholder(/Add a topic/i).fill(topic)
        await visible(page, 'button', 'Add topic').click()
        await visible(page, 'button', new RegExp(`^Open: ${topic}`)).waitFor()
        if (!mock.rows.some((r) => r.topic === topic)) throw new Error('topic was not stored by the worker')
      })
      await step('open editor and generate 4 variants', async () => {
        await visible(page, 'button', new RegExp(`^Open: ${topic}`)).click()
        await page.getByPlaceholder('Write or edit your post…').fill('Code review is the cheapest quality gate a team has.')
        await visible(page, 'button', '4 Variants').click()
        await page.getByText('Unsaved preview').first().waitFor()
        const previews = await page.getByTestId('unsaved-preview-badge').count()
        if (previews < 4) throw new Error(`expected 4 previews, saw ${previews}`)
      })
      await shot(page, 'core-1-variants.png')
      await step('save a variant and open it in the editor', async () => {
        await page.getByRole('button', { name: 'Save', exact: true }).first().click()
        await page.locator('button:visible', { hasText: 'Open in editor' }).first().click()
        await page.waitForURL(/\/editor\/\d/)
      })
      await shot(page, 'core-2-editor.png')
      await step('approve', async () => {
        await page.getByRole('button', { name: 'Approve', exact: true }).click()
        await page.waitForURL(/\/topics$/)
        await page.getByText(/^approved$/i).first().waitFor()
        const row = mock.rows.find((r) => r.topic === topic && r.status === 'Approved')
        if (!row || !row.selectedText) throw new Error('worker has no Approved row with selectedText')
      })
      await shot(page, 'core-3-approved.png')
      await step('publish to LinkedIn', async () => {
        await visible(page, 'button', new RegExp(`^Edit: ${topic}`)).click()
        await page.getByRole('button', { name: /Publish to LinkedIn/ }).click()
        // a confirmation dialog may precede the publish; accept it when present
        const confirm = page.getByRole('dialog').getByRole('button', { name: /Publish|Confirm|Yes/i })
        if (await confirm.first().isVisible({ timeout: 1500 }).catch(() => false)) await confirm.first().click()
        for (let i = 0; i < 40 && !mock.rows.some((r) => r.status === 'Published'); i += 1) await page.waitForTimeout(250)
        if (!mock.rows.some((r) => r.status === 'Published')) throw new Error('worker never received publishContent')
      })
      await shot(page, 'core-4-published.png')
    } catch { /* the failing step is already recorded */ }
    await context.close()

    // 3) The editor and list on a phone-sized screen.
    const mobile = await newPage(VIEWPORTS[1], 'mobile-editor')
    try {
      await mobile.page.goto(`${baseUrl}/topics`, { waitUntil: 'networkidle' })
      await shot(mobile.page, 'mobile-topics.png')
      const open = mobile.page.getByRole('button', { name: /^(Edit|Open|Review): / }).filter({ visible: true }).first()
      if (await open.count()) {
        await open.click()
        await mobile.page.waitForTimeout(800)
        await shot(mobile.page, 'mobile-editor.png')
        const overflow = await mobile.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        if (overflow > 1) warnings.push(`[mobile-editor] editor overflows horizontally by ${overflow}px`)
      }
    } finally { await mobile.context.close() }

    // 4) Negative paths (401 re-login, REAUTH_REQUIRED CTA, generation/LLM failures, malformed payloads).
    mock.clearFaults()
    await runNegativeCases({ backend: mockBackend({ mock }), baseUrl, rep, workerOrigin })
  } finally {
    await browser.close()
  }

  const unknown = [...mock.unknownActions]
  if (unknown.length) warnings.push(`mock worker answered unknown actions with {}: ${unknown.join(', ')}`)
  for (const w of warnings) console.warn(`  warn ${w}`)
  console.log(failures.length ? `\n[e2e] FAILED (${failures.length})` : '\n[e2e] PASSED')
  return { failures, warnings }
}
