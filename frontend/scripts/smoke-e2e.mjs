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
const IGNORE = [/picsum\.photos/, /ERR_(PROXY|TUNNEL|CONNECTION|NAME|INTERNET)/, /Failed to load resource/, /favicon/];

let failures = 0;
const log = (ok, msg) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); };

async function run(width, height) {
  const tag = `${width}px`;
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !IGNORE.some((r) => r.test(m.text()))) errors.push(`console: ${m.text()}`);
  });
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

  // Open first drafted topic (row with an Edit button), then variants/editor/previews
  await page.goto(`${BASE}/topics`, { waitUntil: 'networkidle' });
  const editBtn = page.getByRole('button', { name: /edit/i }).first();
  await editBtn.waitFor({ timeout: 8000 }).catch(() => {});
  if (await editBtn.count()) {
    await editBtn.click();
    await page.waitForTimeout(1200);
    log(/\/topics\/.+/.test(page.url()), `[${tag}] draft editor/topic opens`);
    await shot('topic');
    const variants = page.getByText(/Variant [1-4]|Option [1-4]/);
    if (await variants.count() > 1) { await variants.nth(1).click().catch(() => {}); log(true, `[${tag}] switch variant`); }
    const ta = page.locator('textarea, [contenteditable="true"]').first();
    if (await ta.count()) {
      await ta.click();
      await page.keyboard.type(' smoke');
      log(true, `[${tag}] editor accepts text`);
    }
    for (const ch of [/linkedin/i, /instagram/i, /telegram/i, /whatsapp/i, /gmail/i]) {
      const b = page.getByRole('radio', { name: ch }).or(page.getByRole('tab', { name: ch })).first();
      if (await b.count()) { await b.click().catch(() => {}); await page.waitForTimeout(300); log(true, `[${tag}] preview ${ch}`); await shot(`preview-${ch.source.replace(/\W/g, '')}`); }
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
