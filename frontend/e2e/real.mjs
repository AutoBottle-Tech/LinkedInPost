/**
 * Real-stack e2e (see scripts/run-e2e-real.mjs): the same core loop as smoke.mjs, but the backend is the REAL worker +
 * generation-worker running under `wrangler dev --local` with local D1, talking to local fake upstreams. Nothing here
 * is mocked: the pattern finder, enrichment modules, creators, selector and review all run, and we assert on
 *   - the fake LLM (which pipeline stages were requested),
 *   - the fake LinkedIn (did it receive the post?),
 *   - the local D1 databases (what was persisted?).
 * Negative cases (401, REAUTH_REQUIRED, LLM failures, malformed payloads) live in negative.mjs and run against this
 * backend too.
 */
import { confirmIfAsked, createReporter, loadPlaywright, openAiDraftDialog, generateFourVariants, openDraftedTopic, topicEditorPath, topicRow, variantTab, waitUntil, waitForTopicRow } from './helpers.mjs'
import { realBackend, runNegativeCases } from './negative.mjs'
import { runOnboardingCases } from './onboarding.mjs'

const VIEWPORT = { name: 'desktop', width: 1440, height: 900 }
const q = (s) => `'${String(s).replace(/'/g, "''")}'`

/**
 * Local YYYY-MM-DDTHH:mm for a datetime-local input, `minutes` from now rounded UP to the next whole minute. The Worker only arms
 * the alarm for a Post Time more than 60 s ahead (anything sooner publishes immediately), so callers need >= 2 minutes to leave
 * room for the UI round trips.
 */
function localInputValue(minutes) {
  const d = new Date(Math.ceil((Date.now() + minutes * 60_000) / 60_000) * 60_000)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

export async function runReal({ baseUrl, stack, artifactsDir, headed = false, skipSchedule = false, skipNegative = false, onlySchedule = false }) {
  const { chromium } = loadPlaywright()
  const browser = await chromium.launch({ headless: !headed })
  const rep = createReporter({ browser, artifactsDir })
  const { fail, pass, newPage, shot, visible, step, check, warnings, failures } = rep

  const rows = () => stack.d1('SELECT * FROM pipeline_state ORDER BY created_at')
  const rowFor = (topic) => stack.d1(`SELECT * FROM pipeline_state WHERE topic = ${q(topic)}`)[0]
  const llmKinds = () => new Set(stack.fake.state.llm.requests.map((r) => r.kind))
  const publishConfirm = (page) => confirmIfAsked(page)

  /** Add a topic through the UI and wait for the real worker to have stored it. */
  async function addTopic(page, topic) {
    await page.goto(`${baseUrl}/topics`, { waitUntil: 'networkidle' })
    await page.getByPlaceholder(/Add a topic/i).fill(topic)
    await visible(page, 'button', 'Add topic').click()
    await waitForTopicRow(page, topic)
    await waitUntil(() => rowFor(topic), 'topic in D1', 10_000)
  }

  /** "AI Draft" -> "Generate Draft" -> real pipeline -> toast + Drafted row (the row then offers Review / Edit draft). */
  async function aiDraft(page, topic) {
    await openAiDraftDialog(page, topic)
    await visible(page, 'button', 'Generate Draft').click()
    await page.getByText('Draft generated').first().waitFor({ timeout: 60_000 })
    await visible(page, 'button', new RegExp(`^(Review|Edit draft): ${topic}`)).waitFor()
  }

  try {
    // 0) First run, through the UI against the real worker: a brand new user (onboarding_completed=0, no topics) skips
    // onboarding, uses the "Create your first post" CTA (real generation pipeline) and, on a generation failure, lands in the
    // topic's empty editor with the topic kept. Leaves the workspace empty and onboarded.
    await runOnboardingCases({ backend: realBackend({ stack, baseUrl }), baseUrl, rep })

    // The real worker reports onboardingCompleted=false for a brand new user, which (correctly) blocks the UI behind
    // the onboarding modal. Finish it through the API like a user would (idempotent after the UI flow above).
    const onboard = await stack.rpc('completeOnboarding', {})
    if (!onboard.ok) fail(`completeOnboarding failed: ${JSON.stringify(onboard)}`)
    const boot = await stack.rpc('bootstrap')
    if (boot.data?.onboardingCompleted !== true) fail(`onboarding not marked complete: ${JSON.stringify(boot.data).slice(0, 200)}`)

    // (E2E_ONLY_SCHEDULE=1 jumps straight to the scheduled-publish case below; handy while debugging it.)
    if (!onlySchedule) {
    // 1) Every route renders against real data without console/page errors.
    {
      const { context, page } = await newPage(VIEWPORT, 'routes')
      for (const route of ['/topics', '/campaign', '/rules', '/usage', '/connections', '/settings']) {
        await check(`route ${route}`, async () => {
          await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' })
          const text = (await page.innerText('body')).trim()
          if (text.length < 20) throw new Error('rendered almost nothing')
          if (await page.getByTestId('page-error-boundary').count()) throw new Error('shows the error boundary')
        })
      }
      await context.close()
    }

    // 2) Core loop: topic -> AI draft (real pipeline) -> edit -> 4 variants -> save -> approve.
    const topic = 'Why code review matters'
    const { context, page } = await newPage(VIEWPORT, 'core-loop')
    let topicId = ''
    try {
      await step('add topic (stored in real D1)', async () => {
        await addTopic(page, topic)
        const row = rowFor(topic)
        topicId = row.topic_id
        if (row.status !== 'Pending') throw new Error(`expected Pending, got ${row.status}`)
      })

      await step('AI draft runs the real generation pipeline', async () => {
        stack.fake.state.llm.requests.length = 0
        await aiDraft(page, topic)
        const kinds = llmKinds()
        const need = ['pattern-finder', 'creator-group', 'selector']
        const missing = need.filter((k) => !kinds.has(k))
        if (missing.length) throw new Error(`pipeline stages never reached the LLM: ${missing.join(', ')} (saw ${[...kinds].join(', ')})`)
        const row = rowFor(topic)
        if (row.status !== 'Drafted') throw new Error(`expected Drafted, got ${row.status}`)
        const variants = [row.variant1, row.variant2, row.variant3, row.variant4]
        if (variants.some((v) => !String(v || '').trim())) throw new Error('a variant slot is empty in D1')
        if (new Set(variants).size < 4) throw new Error('variants are not distinct')
        if (!row.generation_run_id) throw new Error('generation_run_id was not recorded on the row')
        if (!row.pattern_id) throw new Error('pattern_id was not recorded on the row')
        const runs = stack.genD1(`SELECT run_id, pattern_id FROM generation_runs WHERE topic = ${q(topic)}`)
        if (!runs.length) throw new Error('generation-worker persisted no generation_runs row')
        if (runs[0].run_id !== row.generation_run_id) throw new Error(`row.generation_run_id ${row.generation_run_id} does not match the persisted run ${runs[0].run_id}`)
        if (stack.fake.state.unknownPrompts?.length) throw new Error(`fake LLM saw unknown prompts: ${stack.fake.state.unknownPrompts.length}`)
      })
      await shot(page, 'real-1-drafted.png')

      await step('open the editor; variants + review verdicts render', async () => {
        await openDraftedTopic(page, topic)
        await page.waitForURL(/\/topics\//)
        await page.getByPlaceholder('Write or edit your post…').waitFor()
        for (const n of [1, 2, 3, 4]) await variantTab(page, n).waitFor()
      })
      await shot(page, 'real-2-editor.png')

      const edited = 'Code review is the cheapest quality gate a team has.\n\nShip smaller PRs and review within a day.'
      await step('edit the post and generate 4 real variants (preview)', async () => {
        await page.getByPlaceholder('Write or edit your post…').fill(edited)
        stack.fake.state.llm.requests.length = 0
        await generateFourVariants(page)
        await page.getByText('Unsaved preview').first().waitFor({ timeout: 60_000 })
        const previews = await page.getByTestId('unsaved-preview-badge').count()
        if (previews < 4) throw new Error(`expected 4 previews, saw ${previews}`)
        if (!llmKinds().has('4-variants')) throw new Error(`variants preview never reached the LLM (saw ${[...llmKinds()].join(', ')})`)
      })
      await shot(page, 'real-3-variants.png')

      await step('save a preview variant', async () => {
        await page.getByRole('button', { name: 'Save', exact: true }).first().click()
        await waitUntil(() => {
          const r = rowFor(topic)
          return r && r.status === 'Drafted' && r.generation_run_id && r.pattern_id
        }, 'saved row keeps pipeline metadata', 15_000)
      })

      // Carousel builder (slides from the post text, edit, reorder, add/remove, persistence on the real topic row, channel gating).
      // Plan slides (generation worker) is not clicked here: the fake LLM has no carousel-plan answer; "Start from post text" is
      // the local path. Non-fatal: it must not stop the core loop below.
      await check('carousel builder: build from post text, edit, reorder, add/remove, survives reload (persisted in D1)', async () => {
        const toggle = page.getByTestId('format-carousel')
        if (!(await toggle.count())) { warnings.push('carousel builder not present in this build; skipped'); return }
        await toggle.click()
        await page.getByTestId('carousel-builder').waitFor({ timeout: 10_000 })
        await page.getByRole('button', { name: /start from post text/i }).click()
        const cards = page.getByTestId('slide-card')
        await cards.first().waitFor({ timeout: 10_000 })
        const n0 = await cards.count()
        if (n0 < 2) throw new Error(`expected >=2 slides from the post text, got ${n0}`)
        await page.getByLabel('Headline').first().fill('First headline e2e')
        await page.getByLabel('Headline').nth(1).fill('Second headline e2e')
        await cards.first().getByRole('button', { name: 'Move slide 1 down' }).click()
        if ((await page.getByLabel('Headline').first().inputValue()) !== 'Second headline e2e') throw new Error('reorder did not move the slide')
        await cards.first().getByRole('button', { name: 'Add a slide after slide 1' }).click()
        if ((await cards.count()) !== n0 + 1) throw new Error('add slide did not add a slide')
        await cards.nth(1).getByRole('button', { name: 'Remove slide 2' }).click()
        if ((await cards.count()) !== n0) throw new Error('remove slide did not remove a slide')
        await page.getByLabel('Headline').first().fill('Persisted headline e2e')
        await page.getByTestId('carousel-sync').filter({ hasText: 'Saved' }).waitFor({ timeout: 15_000 })
        const stored = await waitUntil(() => rowFor(topic)?.carousel_plans_json, 'carousel plans stored on the row (carousel_plans_json)', 10_000)
        if (!String(stored).includes('Persisted headline e2e')) throw new Error('D1 carousel_plans_json does not contain the edited headline')
        await page.evaluate(() => sessionStorage.clear()) // force hydration from the saved topic row, not the session cache
        await page.reload({ waitUntil: 'networkidle' })
        if ((await page.getByTestId('format-carousel').getAttribute('aria-checked')) !== 'true') throw new Error('format not restored to carousel after reload')
        if (!(await page.getByTestId('carousel-builder').count())) await page.getByRole('tab', { name: /media/i }).click()
        await page.getByTestId('carousel-builder').waitFor()
        if ((await page.getByLabel('Headline').first().inputValue()) !== 'Persisted headline e2e') throw new Error('headline did not survive the reload')
        await shot(page, 'real-3b-carousel.png')
        await page.getByTestId('format-single').click() // back to a single post for the rest of the loop
        await page.waitForTimeout(2200) // let the debounced save clear the stored slides
      })

      await step('approve (selected text persisted)', async () => {
        const button = page.getByRole('button', { name: 'Approve', exact: true })
        if (!(await button.count())) await page.locator('button:visible', { hasText: 'Open in editor' }).first().click()
        await page.getByRole('button', { name: 'Approve', exact: true }).click()
        await page.waitForURL(/\/topics$/)
        await page.getByText(/^approved$/i).first().waitFor()
        const row = rowFor(topic)
        if (row.status !== 'Approved') throw new Error(`expected Approved, got ${row.status}`)
        if (!String(row.selected_text || '').trim()) throw new Error('Approved row has no selected_text')
      })
      await shot(page, 'real-4-approved.png')

      await step('publish to the (fake) LinkedIn', async () => {
        stack.fake.state.linkedin.posts.length = 0
        await openDraftedTopic(page, topic)
        await page.getByRole('button', { name: /Publish to LinkedIn/ }).click()
        await publishConfirm(page)
        await waitUntil(() => stack.fake.state.linkedin.posts.length > 0, 'fake LinkedIn to receive the post', 30_000)
        const row = await waitUntil(() => { const r = rowFor(topic); return r.status === 'Published' ? r : null }, 'D1 row Published', 15_000)
        const received = JSON.stringify(stack.fake.state.linkedin.posts[0])
        const selected = String(row.selected_text).split('\n').find((l) => l.trim().length > 12)?.trim().slice(0, 40)
        if (selected && !received.includes(selected.replace(/"/g, '\\"').slice(0, 30))) throw new Error('fake LinkedIn post body does not contain the approved text')
        if (stack.fake.state.linkedin.posts.length !== 1) throw new Error(`expected exactly 1 LinkedIn post, got ${stack.fake.state.linkedin.posts.length}`)
      })
      await shot(page, 'real-5-published.png')
    } catch { await shot(page, 'real-failed.png') /* the failing step is already recorded */ }
    await context.close()

    // 2b) Image publishing through the real worker: register -> fetch the image -> upload bytes -> post (every post goes
    // through rest/posts: a single image as content.media, 2+ images as content.multiImage). Drives the worker RPC directly (the image picker UI is covered by
    // smoke.mjs); everything the worker does is real, LinkedIn is the fake.
    {
      const publishWithImages = async (topicText, imageCount) => {
        const added = await stack.rpc('addTopic', { topic: topicText })
        if (!added.ok) throw new Error(`addTopic failed: ${JSON.stringify(added).slice(0, 200)}`)
        const base = { ...added.data, status: 'Approved', selectedText: `${topicText}: a post with a picture.\n\nImages matter on LinkedIn.` }
        const imageUrls = Array.from({ length: imageCount }, (_, i) => `${stack.fakeUrl}/images/e2e-${topicText.length}-${i + 1}.png`)
        stack.fake.state.linkedin.posts.length = 0
        stack.fake.state.linkedin.uploads.length = 0
        stack.fake.state.linkedin.registrations = 0
        const res = await stack.rpc('publishContent', { row: base, channel: 'linkedin', imageUrls })
        if (!res.ok) throw new Error(`publishContent failed: ${JSON.stringify(res).slice(0, 300)}`)
        if (res.data?.mediaMode !== 'image') throw new Error(`expected mediaMode image, got ${res.data?.mediaMode}`)
        const li = stack.fake.state.linkedin
        if (li.registrations !== imageCount) throw new Error(`expected ${imageCount} image registrations, got ${li.registrations}`)
        if (li.uploads.length !== imageCount) throw new Error(`expected ${imageCount} uploads, got ${li.uploads.length}`)
        if (li.uploads.some((u) => !(u.bytes > 0) || !/^image\//.test(String(u.contentType)))) throw new Error(`bad upload: ${JSON.stringify(li.uploads)}`)
        if (li.posts.length !== 1) throw new Error(`expected exactly 1 post, got ${li.posts.length}`)
        const post = li.posts[0]
        const assets = (post.media.match(/urn:li:digitalmediaAsset:img\d+/g) || [])
        if (assets.length !== imageCount) throw new Error(`post references ${assets.length} assets, expected ${imageCount}: ${post.media}`)
        if (post.endpoint !== '/linkedin/rest/posts') throw new Error(`expected /linkedin/rest/posts, got ${post.endpoint}`)
        const wantShape = imageCount > 1 ? '"multiImage"' : '"media"'
        if (!post.content?.includes(wantShape)) throw new Error(`expected ${wantShape} content, got ${post.content}`)
        const row = await waitUntil(() => { const r = rowFor(topicText); return r?.status === 'Published' ? r : null }, 'image post row Published', 15_000)
        if (!row) throw new Error('row not Published')
      }
      await check('publish with 1 image uploads it to (fake) LinkedIn and posts via rest/posts media', () => publishWithImages('Image post one', 1))
      await check('publish with 3 images uploads all and posts a multiImage post', () => publishWithImages('Image post many', 3))
      await check('an unreachable image URL fails the publish and leaves the row unpublished', async () => {
        const added = await stack.rpc('addTopic', { topic: 'Image post broken' })
        const base = { ...added.data, status: 'Approved', selectedText: 'Broken image post body text here.' }
        stack.fake.state.linkedin.posts.length = 0
        const res = await stack.rpc('publishContent', { row: base, channel: 'linkedin', imageUrls: ['http://127.0.0.1:9/nope.png'] })
        if (res.ok) throw new Error('publish unexpectedly succeeded')
        if (stack.fake.state.linkedin.posts.length) throw new Error('a post was sent despite the image failing')
        if (rowFor('Image post broken')?.status === 'Published') throw new Error('row wrongly marked Published')
      })
    }

    }

    // 3) Scheduled publish: the Durable Object alarm must fire and publish without any browser involvement.
    if (skipSchedule) {
      warnings.push('scheduled publish skipped (E2E_SKIP_SCHEDULE=1)')
    } else {
      const sched = 'Scheduling beats remembering'
      const s = await newPage(VIEWPORT, 'schedule')
      try {
        await step('schedule a draft for ~2 minutes from now', async () => {
          const at = async (what, fn) => { try { return await fn() } catch (e) { throw new Error(`${what}: ${String(e.message).split('\n')[0]}`) } }
          await at('add topic', () => addTopic(s.page, sched))
          await at('AI draft', () => aiDraft(s.page, sched))
          await at('open drafted topic', () => openDraftedTopic(s.page, sched))
          await s.page.getByPlaceholder('Write or edit your post…').waitFor()
          await at('approve', async () => {
            await s.page.getByRole('button', { name: 'Approve', exact: true }).click()
            await s.page.waitForURL(/\/topics$/)
          })
          await at('re-open approved topic', async () => {
            // wait for the list to settle on the Approved row (it re-renders after the approve), then open it
            await topicRow(s.page, sched).getByText(/^approved$/i).waitFor()
            await openDraftedTopic(s.page, sched)
          })
          stack.fake.state.linkedin.posts.length = 0
          await at('fill schedule time', () => s.page.locator('#review-post-time-input').fill(localInputValue(2)))
          await at('click schedule', () => s.page.getByRole('button', { name: /^Schedule (post|for)/ }).click())
          await publishConfirm(s.page)
          const row = await waitUntil(() => { const r = rowFor(sched); return r.post_time ? r : null }, 'post_time stored', 15_000)
          if (stack.fake.state.linkedin.posts.length) throw new Error('post was published immediately instead of being scheduled')
          if (row.status === 'Published') throw new Error('row is already Published')
        })
        await shot(s.page, 'real-6-scheduled.png')
        await step('alarm publishes the scheduled post', async () => {
          await waitUntil(() => stack.fake.state.linkedin.posts.length > 0, 'scheduled post to reach fake LinkedIn', 5 * 60_000, 2000)
          await waitUntil(() => rowFor(sched).status === 'Published', 'scheduled row Published', 30_000)
        })
      } catch { await shot(s.page, 'real-schedule-failed.png') /* recorded */ }
      await s.context.close()
    }

    // 4) Negative cases against the real backend.
    if (!skipNegative && !onlySchedule) {
      await runNegativeCases({ backend: realBackend({ stack, baseUrl }), baseUrl, rep, workerOrigin: stack.workerUrl })
    }
  } finally {
    await browser.close()
  }

  for (const w of warnings) console.warn(`  warn ${w}`)
  console.log(failures.length ? `\n[e2e:real] FAILED (${failures.length})` : '\n[e2e:real] PASSED')
  return { failures, warnings }
}
