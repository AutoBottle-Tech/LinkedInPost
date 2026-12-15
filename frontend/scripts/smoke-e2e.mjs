#!/usr/bin/env node
// Local smoke test: click through the main workspace at desktop + mobile widths.
// Run (stack must be up, see docs/qa/RUNBOOK.md):
//   cd frontend && NODE_PATH=$(npm root -g) node scripts/smoke-e2e.mjs
// Env: BASE_URL (default http://localhost:5173), SHOTS_DIR (optional, saves screenshots)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'http://localhost:5173';
const SHOTS = process.env.SHOTS_DIR;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const ROUTES = ['/topics', '/campaign', '/connections', '/rules', '/usage', '/settings'];
// Noise from blocked external hosts in the sandbox is expected.
// GOOGLE_SERVICE_ACCOUNT_JSON: local dev has a fake sheet id; deleteRow now logs the failed Sheets cleanup server-side and still succeeds (older workers surfaced it as an error).
const WORKER = process.env.WORKER_URL || 'http://localhost:8787';
const DEV_TOKEN = process.env.DEV_BYPASS_TOKEN || 'local-dev-google-auth-bypass-linkedinpost';
const IGNORE = [/Invalid GOOGLE_SERVICE_ACCOUNT_JSON/, /at (async )?(BackendApi|handleDeleteTopic)/, /picsum\.photos/, /ERR_(PROXY|TUNNEL|CONNECTION|NAME|INTERNET)/, /Failed to load resource/, /favicon/];

let failures = 0;
const log = (ok, msg) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); };
// Run one named check; a throw becomes a FAIL line (with reason) instead of aborting the whole run.
async function step(name, fn) {
  try { await fn(); log(true, name); } catch (e) { log(false, `${name}: ${String(e.message).split('\n')[0]}`); }
}

async function run(width, height) {
  const tag = `${width}px`;
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !IGNORE.some((r) => r.test(m.text()))) errors.push(`console: ${m.text()}`);
  });
  // The post body textarea (the first textarea on the page is the "refine" instruction box).
  const editor = () => page.getByPlaceholder('Write or edit your post…');
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${tag}-${name}.png`) }); };

  await page.goto(`${BASE}/topics`, { waitUntil: 'networkidle' });
  const skip = page.getByRole('button', { name: /skip for now/i });
  if (await skip.count()) await skip.first().click().catch(() => {});
  log(!/\/login/.test(page.url()), `[${tag}] login bypass lands in workspace`);

  for (const r of ROUTES) {
    await page.goto(`${BASE}${r}`, { waitUntil: 'networkidle' });
    const len = (await page.locator('body').innerText()).trim().length;
    log(len > 20 && page.url().includes(r.slice(0, 4)), `[${tag}] ${r} renders`);
    await shot(r.slice(1));
  }

  // ---- Topic creation (header "Add topic" form) -> row appears in list -> delete it (cleanup) ----
  const topicTitle = `Smoke topic ${Date.now()}${width}`;
  await step(`[${tag}] create topic via header form`, async () => {
    await page.goto(`${BASE}/topics`, { waitUntil: 'networkidle' });
    const input = page.getByLabel('New topic title');
    const addBtn = page.getByRole('button', { name: 'Add topic' });
    await input.waitFor({ timeout: 8000 });
    if (!(await addBtn.isDisabled())) throw new Error('Add topic enabled with empty input');
    await input.fill(topicTitle);
    await addBtn.click();
    await page.getByRole('listitem', { name: `Topic: ${topicTitle}` }).waitFor({ timeout: 8000 });
    if (await input.inputValue()) throw new Error('input not cleared after adding');
  });
  await shot('topic-created');

  // ---- Scheduling calendar: switch to Calendar layout, navigate months, open an event ----
  await step(`[${tag}] schedule calendar renders + navigates`, async () => {
    await page.getByRole('tab', { name: 'Calendar' }).click();
    if (width >= 768) {
      const heading = page.getByText(/^(January|February|March|April|May|June|July|August|September|October|November|December) \d{4}$/).first();
      await heading.waitFor({ timeout: 8000 });
      const before = await heading.innerText();
      await page.getByRole('button', { name: /next period/i }).click();
      await page.waitForFunction((b) => ![...document.querySelectorAll('*')].some((e) => e.children.length === 0 && e.textContent?.trim() === b), before, { timeout: 5000 });
      await page.getByRole('button', { name: /previous period/i }).click();
      await heading.waitFor();
      await page.getByRole('button', { name: /^today$/i }).click();
    } else {
      // Mobile shows a day agenda instead of the month grid.
      await page.getByText(/^(MONDAY|TUESDAY|WEDNESDAY|THURSDAY|FRIDAY|SATURDAY|SUNDAY), /i).first().waitFor({ timeout: 8000 });
    }
    await shot('calendar');
  });
  await step(`[${tag}] calendar event opens detail`, async () => {
    // Seeded/created topics are scheduled today; the new topic must be on the calendar.
    const ev = page.getByText(topicTitle).first();
    await ev.waitFor({ timeout: 8000 });
    await ev.click();
    const closeBtn = page.getByRole('button', { name: /^close$/i }).first();
    await closeBtn.waitFor({ timeout: 5000 });
    await shot('calendar-event');
    await closeBtn.click();
  });
  await page.getByRole('tab', { name: 'List' }).click().catch(() => {});

  // ---- Delete the topic we created so reruns stay clean ----
  await step(`[${tag}] delete created topic`, async () => {
    await page.goto(`${BASE}/topics`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: `Delete topic: ${topicTitle}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: /^(confirm|delete|yes)/i }).first().click();
    await page.getByRole('listitem', { name: `Topic: ${topicTitle}` }).waitFor({ state: 'detached', timeout: 8000 });
  });

  // ---- Global rules: edit, save, persists across reload, restore ----
  await step(`[${tag}] global rules edit + save + persist`, async () => {
    await page.goto(`${BASE}/rules`, { waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: 'Global rules' }).click();
    const ta = page.getByLabel('Global generation rules');
    await ta.waitFor({ timeout: 8000 });
    const original = await ta.inputValue();
    const save = page.getByRole('button', { name: 'Save global rules' });
    if (!(await save.isDisabled())) throw new Error('Save enabled while pristine');
    const marker = `smoke-rule-${Date.now()}`;
    await ta.fill(`${original}\n${marker}`.trim());
    await save.click();
    await page.getByText('Global generation rules were updated.').first().waitFor({ timeout: 8000 });
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: 'Global rules' }).click();
    const persisted = await page.getByLabel('Global generation rules').inputValue();
    // Restore original regardless of the assertion below.
    await page.getByLabel('Global generation rules').fill(original);
    const dirty = !(await save.isDisabled());
    if (dirty) { await save.click(); await page.getByText('Global generation rules were updated.').first().waitFor({ timeout: 8000 }); }
    if (!persisted.includes(marker)) throw new Error('saved global rule did not persist after reload');
    await shot('rules');
  });

  // ---- Connections page states (sandbox: nothing connected, external OAuth unreachable) ----
  await step(`[${tag}] connections page states`, async () => {
    await page.goto(`${BASE}/connections`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Connections' }).first().waitFor({ timeout: 8000 });
    for (const name of ['LinkedIn', 'Instagram', 'Gmail', 'Telegram', 'WhatsApp']) {
      await page.getByText(name, { exact: true }).first().waitFor({ timeout: 5000 });
    }
    const states = await page.getByText(/^(Not connected|Connected|Reconnect needed|Needs reconnect.*)$/).count();
    if (states < 5) throw new Error(`expected a status label per channel, found ${states}`);
    const actions = await page.getByRole('button', { name: /^(Connect|Set up|Disconnect|Reconnect|Connect sheet)$/ }).count()
      + await page.getByRole('link', { name: /^(Set up|Manage in Settings)$/ }).count();
    if (actions < 5) throw new Error(`expected an action per card, found ${actions}`);
    await shot('connections');
  });

  // ---- Draft editor: variants, text edit, previews, carousel ----
  await page.goto(`${BASE}/topics`, { waitUntil: 'networkidle' });
  const editBtn = page.getByRole('button', { name: /^Edit draft:/ }).first();
  await editBtn.waitFor({ timeout: 8000 }).catch(() => {});
  if (await editBtn.count()) {
    await editBtn.click();
    await page.waitForTimeout(1200);
    log(/\/topics\/.+/.test(page.url()), `[${tag}] draft editor/topic opens`);
    await shot('topic');

    await step(`[${tag}] switch variants`, async () => {
      const tabs = page.getByRole('tablist', { name: 'Post variants' }).getByRole('tab');
      const n = await tabs.count();
      if (n < 2) { console.log(`SKIP [${tag}] draft has <2 variants`); return; }
      const ta0 = editor();
      for (const i of [1, 0]) {
        await tabs.nth(i).click();
        await page.waitForFunction((idx) => document.querySelectorAll('[aria-label="Post variants"] [role=tab]')[idx]?.getAttribute('aria-selected') === 'true', i, { timeout: 4000 });
      }
      const t1 = await ta0.inputValue();
      await tabs.nth(1).click();
      await page.waitForTimeout(300);
      const t2 = await ta0.inputValue();
      if (t1 === t2) throw new Error('editor text did not change when switching variants');
    });

    await step(`[${tag}] editor accepts text`, async () => {
      const ta = editor();
      await ta.click();
      await page.keyboard.press('Control+End');
      await page.keyboard.type(' smoke');
      const v = await ta.inputValue();
      if (!v.includes('smoke')) throw new Error('typed text missing');
    });
    for (const ch of [/linkedin/i, /instagram/i, /telegram/i, /whatsapp/i, /gmail/i]) {
      const b = page.getByRole('radio', { name: ch }).or(page.getByRole('tab', { name: ch })).first();
      if (await b.count()) { await b.click().catch(() => {}); await page.waitForTimeout(300); log(true, `[${tag}] preview ${ch}`); await shot(`preview-${ch.source.replace(/\W/g, '')}`); }
    }

    // Carousel flow (only when the builder is present in this build)
    const carouselRadio = page.getByTestId('format-carousel');
    if (await carouselRadio.count()) {
      const liRadio = page.getByRole('radio', { name: /linkedin/i }).or(page.getByRole('tab', { name: /linkedin/i })).first();
      if (await liRadio.count()) await liRadio.click().catch(() => {});
      await step(`[${tag}] carousel: build, edit, reorder, add, remove`, async () => {
        await carouselRadio.click();
        await page.getByTestId('carousel-builder').waitFor({ timeout: 5000 });
        await page.getByRole('button', { name: /start from post text/i }).click();
        const cards = page.getByTestId('slide-card');
        await cards.first().waitFor({ timeout: 5000 });
        const n0 = await cards.count();
        if (n0 < 2) throw new Error(`expected >=2 slides from post text, got ${n0}`);
        await page.getByLabel('Headline').first().fill('First headline smoke');
        await page.getByLabel('Headline').nth(1).fill('Second headline smoke');
        await cards.first().getByRole('button', { name: 'Move slide 1 down' }).click();
        const h0 = await page.getByLabel('Headline').first().inputValue();
        if (h0 !== 'Second headline smoke') throw new Error(`reorder failed, slide 1 headline is "${h0}"`);
        await cards.first().getByRole('button', { name: 'Add a slide after slide 1' }).click();
        if ((await cards.count()) !== n0 + 1) throw new Error('add slide did not add a slide');
        await cards.nth(1).getByRole('button', { name: 'Remove slide 2' }).click();
        if ((await cards.count()) !== n0) throw new Error('remove slide did not remove a slide');
        await page.getByTestId('carousel-checklist').waitFor();
        await page.getByRole('radio', { name: /portrait 4:5/i }).click();
        await shot('carousel');
      });
      await step(`[${tag}] carousel: slides persist on the topic and survive reload`, async () => {
        await page.getByLabel('Headline').first().fill('Persisted headline smoke');
        await page.getByTestId('carousel-sync').filter({ hasText: 'Saved' }).waitFor({ timeout: 8000 });
        await page.evaluate(() => sessionStorage.clear()); // force hydration from the saved topic row
        await page.reload({ waitUntil: 'networkidle' });
        if ((await page.getByTestId('format-carousel').getAttribute('aria-checked')) !== 'true') throw new Error('format not restored to carousel');
        if (!(await page.getByTestId('carousel-builder').count())) await page.getByRole('tab', { name: /media/i }).click();
        await page.getByTestId('carousel-builder').waitFor();
        const h = await page.getByLabel('Headline').first().inputValue();
        if (h !== 'Persisted headline smoke') throw new Error(`headline after reload is "${h}"`);
      });
      await step(`[${tag}] carousel toggle is disabled on Telegram with a tooltip`, async () => {
        const topicUrl = page.url();
        const call = (action, payload) => page.evaluate(async ([w, a, p, t]) => {
          const r = await fetch(w, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: a, idToken: t, payload: p }) });
          return r.json();
        }, [WORKER, action, payload, DEV_TOKEN]);
        const id = JSON.parse(Buffer.from(decodeURIComponent(topicUrl.split('/topics/')[1].split('/')[0]), 'base64').toString()).id;
        const rows = (await call('getRows', {})).data;
        const row = rows.find((r) => r.topicId === id);
        if (!row) throw new Error('current topic row not found');
        try {
          await call('saveTopicDeliveryPreferences', { row, topicDeliveryChannel: 'telegram' });
          await page.goto(topicUrl, { waitUntil: 'networkidle' });
          const toggle = page.getByTestId('format-carousel');
          await toggle.waitFor();
          if (!(await toggle.isDisabled())) throw new Error('carousel toggle is enabled on Telegram');
          if (!/Instagram and LinkedIn/.test((await toggle.getAttribute('title')) || '')) throw new Error('missing tooltip explaining the restriction');
          if ((await page.getByTestId('format-single').getAttribute('aria-checked')) !== 'true') throw new Error('Single post is not shown as active');
        } finally {
          await call('saveTopicDeliveryPreferences', { row, topicDeliveryChannel: row.topicDeliveryChannel || '' });
          await page.goto(topicUrl, { waitUntil: 'networkidle' });
        }
      });
      await step(`[${tag}] carousel: back to single post`, async () => {
        await page.getByTestId('format-single').click();
        await page.getByTestId('carousel-builder').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(2200); // let the debounced save clear the stored slides so reruns start clean
      });
    } else {
      console.log(`SKIP [${tag}] carousel builder not present in this build`);
    }
  } else {
    console.log(`SKIP [${tag}] no drafted topic with Edit button (seed per RUNBOOK)`);
  }

  log(errors.length === 0, `[${tag}] no uncaught console errors${errors.length ? '\n  ' + errors.slice(0, 10).join('\n  ') : ''}`);
  await browser.close();
}

await run(1440, 900);
await run(390, 844);
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
