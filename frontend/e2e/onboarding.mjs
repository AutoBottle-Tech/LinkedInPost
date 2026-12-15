/**
 * First-run scenario shared by BOTH e2e modes (mock worker: `npm run e2e`, real local worker: `npm run e2e:real`):
 *
 *   brand-new account -> onboarding modal -> "Skip for now" -> empty Topics page shows the "Create your first post" CTA
 *   -> type a topic -> topic is added + a draft is generated -> the editor opens with that draft
 *
 *   and the failure path: generation fails -> an error dialog -> the topic is kept (exactly one Pending row) and the user
 *   is not stranded (Topics page listing the topic, or that topic's editor).
 *
 * The backend adapter (negative.mjs `mockBackend` / `realBackend`) provides `resetWorkspace`, `rowCount`, `inject`, `clear`.
 */
const EXPECT_ANY_CONSOLE_ERROR = [/./]

/**
 * @param {{ backend: any, baseUrl: string, rep: ReturnType<import('./helpers.mjs').createReporter> }} ctx
 */
export async function runOnboardingCases({ backend, baseUrl, rep }) {
  const { newPage, shot, check } = rep
  const tag = backend.name

  /** Walk the onboarding modal the way a user who wants to "do it later" would. */
  async function skipOnboarding(page) {
    const modal = page.getByRole('dialog').filter({ hasText: /Connect your accounts/ }).first()
    await modal.waitFor({ timeout: 20_000 })
    await modal.getByRole('button', { name: /Skip for now|Continue/ }).click()
    const confirm = page.getByRole('dialog').first()
    await confirm.getByRole('button', { name: /Skip, I'll add later/ }).click()
    await confirm.waitFor({ state: 'hidden', timeout: 10_000 })
  }

  async function openFreshAccount(page) {
    await page.goto(`${baseUrl}/topics`, { waitUntil: 'networkidle' })
    await skipOnboarding(page)
    const cta = page.getByTestId('first-post-cta')
    await cta.waitFor({ timeout: 20_000 })
    return cta
  }

  for (const vp of [{ name: 'desktop', width: 1440, height: 900 }, { name: 'mobile', width: 390, height: 844 }]) {
    await check(`[${tag}] first run @${vp.width}: onboarding skip -> "Create your first post" CTA -> editor opens with a draft`, async () => {
      await backend.clear()
      await backend.resetWorkspace({ onboardingCompleted: false })
      const { context, page } = await newPage(vp, `onboarding-${tag}-${vp.name}`)
      try {
        const cta = await openFreshAccount(page)
        const button = cta.getByRole('button', { name: 'Create your first post' })
        if (!(await button.isDisabled())) throw new Error('the CTA button must be disabled until a topic is typed')
        await shot(page, `onboarding-${tag}-${vp.name}-1-cta.png`)
        await cta.getByLabel('Your first topic').fill('Why small teams ship faster')
        await button.click()
        await page.waitForURL(/\/topics\/[A-Za-z0-9_-]+|\/editor\//, { timeout: 120_000 })
        const editor = page.getByPlaceholder('Write or edit your post…')
        await editor.waitFor({ timeout: 20_000 })
        const deadline = Date.now() + 20_000
        while ((await editor.inputValue()).trim().length <= 20) {
          if (Date.now() > deadline) throw new Error('the editor opened without a generated draft')
          await page.waitForTimeout(250)
        }
        await shot(page, `onboarding-${tag}-${vp.name}-2-editor.png`)
        const n = backend.rowCount()
        if (n !== 1) throw new Error(`expected exactly 1 topic row, found ${n}`)
        if (backend.rowStatus('Why small teams ship faster') !== 'Drafted') throw new Error('the topic row is not Drafted')
        // The onboarding flag is persisted: a reload must not show the modal again.
        await page.goto(`${baseUrl}/topics`, { waitUntil: 'networkidle' })
        if (await page.getByRole('dialog').filter({ hasText: /Connect your accounts/ }).count()) throw new Error('onboarding modal came back after being skipped')
      } finally { await context.close() }
    })
  }

  await check(`[${tag}] first run: generation failure keeps the topic, shows an error and leaves the user on a usable page (Topics or the topic editor)`, async () => {
    await backend.clear()
    await backend.resetWorkspace({ onboardingCompleted: false })
    await backend.inject('generation-failure')
    const { context, page } = await newPage({ width: 1440, height: 900 }, `onboarding-${tag}-failure`, { expectConsoleErrors: EXPECT_ANY_CONSOLE_ERROR })
    try {
      const cta = await openFreshAccount(page)
      await cta.getByLabel('Your first topic').fill('Failure topic')
      await cta.getByRole('button', { name: 'Create your first post' }).click()
      const dialog = page.getByRole('dialog').filter({ hasText: /Something went wrong|Failed/ }).first()
      await dialog.waitFor({ timeout: backend.generationTimeoutMs })
      const text = (await dialog.innerText()).replace(/\s+/g, ' ')
      if (/\{"|Generation worker error \d+|Error:|stack|at \w+\./.test(text)) throw new Error(`error dialog leaks raw internals: "${text.slice(0, 200)}"`)
      await shot(page, `onboarding-${tag}-failure-1-dialog.png`)
      await dialog.getByRole('button', { name: 'OK' }).click()
      await page.waitForTimeout(1_000)
      await shot(page, `onboarding-${tag}-failure-2-after.png`)
      const n = backend.rowCount()
      if (n !== 1) throw new Error(`the topic must be kept exactly once, found ${n} rows`)
      if (backend.rowStatus('Failure topic') !== 'Pending') throw new Error(`failed generation changed the row status to ${backend.rowStatus('Failure topic')}`)
      // Not stranded: either still on the Topics page with the topic listed, or in that topic's (empty) editor where the
      // user can write the post by hand. Anything else (blank page, sign-in, error boundary) is a failure.
      const path = new URL(page.url()).pathname
      if (/\/topics\/?$/.test(path)) await page.getByText('Failure topic').first().waitFor({ timeout: 10_000 })
      else if (/^\/(topics|editor)\/./.test(path)) await page.getByPlaceholder('Write or edit your post…').waitFor({ timeout: 10_000 })
      else throw new Error(`user was left somewhere unexpected: ${page.url()}`)
      if (await page.getByTestId('page-error-boundary').count()) throw new Error('the page shows the error boundary')
    } finally { await context.close(); await backend.clear() }
  })

  // Leave a clean, already-onboarded workspace behind for the cases that follow.
  await backend.resetWorkspace({ onboardingCompleted: true })
}
