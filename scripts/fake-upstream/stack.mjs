#!/usr/bin/env node
/**
 * Boots the REAL backend stack against local fake upstreams, with zero real credentials:
 *
 *   fake upstream (node http)  <-  generation-worker (`wrangler dev --local`, local D1)
 *                              <-  worker           (`wrangler dev --local --env local`, local D1/KV/DO, dev bypass auth)
 *
 * Every provider base URL (Gemini / xAI / OpenRouter / LinkedIn / GitHub / SerpApi / news / image providers /
 * Google tokeninfo) is pointed at the fake through the `*_BASE_URL` env overrides, so the production code paths
 * run unchanged.
 *
 *   node scripts/fake-upstream/stack.mjs            # boot and keep running (prints URLs), Ctrl+C to stop
 *
 * Programmatic:  const stack = await startStack(); ...; await stack.stop()
 */
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createFakeUpstream, GOOGLE_AUDIENCE } from './server.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const wranglerBin = path.join(repoRoot, 'node_modules/wrangler/bin/wrangler.js')

export const BYPASS_SECRET = 'e2e-bypass-secret'
export const BYPASS_EMAIL = 'dev-bypass@local.invalid'
export const GEN_SECRET = 'gen-secret'
export const SCHEDULER_SECRET = 'sched-secret'
export const LINKEDIN_TOKEN = 'fake-li-token'
export const LINKEDIN_URN = 'urn:li:person:fakeMember1'

export const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer()
  s.once('error', reject)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) })
})

async function waitFor(fn, label, ms = 120_000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v } catch (e) { last = e }
    await new Promise((r) => setTimeout(r, 400))
  }
  throw new Error(`Timed out waiting for ${label}${last ? `: ${last.message}` : ''}`)
}

function wranglerEnv() {
  return {
    ...process.env,
    WRANGLER_SEND_METRICS: 'false',
    CI: '1',
    // Local-only: never talk to Cloudflare. (Wrangler tries to fetch Request.cf; failure is harmless and logged.)
    NODE_OPTIONS: [process.env.NODE_OPTIONS, '--use-system-ca'].filter(Boolean).join(' '),
  }
}

function runWrangler(cwd, args, { allowFail = false } = {}) {
  const r = spawnSync(process.execPath, [wranglerBin, ...args], { cwd, env: wranglerEnv(), encoding: 'utf8' })
  if (r.status !== 0 && !allowFail) {
    throw new Error(`wrangler ${args.slice(0, 3).join(' ')} failed (${r.status}):\n${r.stdout}\n${r.stderr}`)
  }
  return r
}

/**
 * @param {object} [opts]
 * @param {string} [opts.workDir]      where local D1/KV/DO state and logs go (default: fresh tmp dir)
 * @param {boolean} [opts.keepLogs]
 * @param {Record<string,string>} [opts.workerVars]  extra worker vars (override defaults)
 * @param {Record<string,string>} [opts.genVars]     extra generation-worker vars
 */
export async function startStack(opts = {}) {
  const workDir = opts.workDir || fs.mkdtempSync(path.join(os.tmpdir(), 'linkedinpost-stack-'))
  fs.mkdirSync(workDir, { recursive: true })
  const persistGen = path.join(workDir, 'gen-state')
  const persistWorker = path.join(workDir, 'worker-state')
  fs.rmSync(persistGen, { recursive: true, force: true })
  fs.rmSync(persistWorker, { recursive: true, force: true })

  const [fakePort, genPort, workerPort, genInspector, workerInspector] = await Promise.all([freePort(), freePort(), freePort(), freePort(), freePort()])
  const fakeUrl = `http://127.0.0.1:${fakePort}`
  const genUrl = `http://127.0.0.1:${genPort}`
  const workerUrl = `http://127.0.0.1:${workerPort}`

  const fake = createFakeUpstream({ publicUrl: fakeUrl })
  await new Promise((resolve) => fake.server.listen(fakePort, '127.0.0.1', resolve))

  // Local D1 migrations (the same SQL files production uses).
  runWrangler(path.join(repoRoot, 'generation-worker'), ['d1', 'migrations', 'apply', 'linkedin-gen-worker-db', '--local', '--persist-to', persistGen])
  runWrangler(path.join(repoRoot, 'worker'), ['d1', 'migrations', 'apply', 'linkedin-pipeline-db', '--local', '--env', 'local', '--persist-to', persistWorker])

  const varArgs = (vars) => Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])

  const genVars = {
    GEMINI_API_KEY: 'fake-gemini-key',
    XAI_API_KEY: 'fake-xai-key',
    OPENROUTER_API_KEY: 'fake-openrouter-key',
    GEMINI_API_BASE_URL: `${fakeUrl}/gemini/v1beta`,
    XAI_API_BASE_URL: `${fakeUrl}/xai/v1`,
    OPENROUTER_API_BASE_URL: `${fakeUrl}/openrouter/api/v1`,
    SERPAPI_API_KEY: 'fake-serp-key',
    SERPAPI_BASE_URL: `${fakeUrl}/serpapi`,
    NEWSAPI_KEY: 'fake-newsapi',
    NEWSAPI_BASE_URL: `${fakeUrl}/newsapi`,
    GNEWS_API_KEY: 'fake-gnews',
    GNEWS_BASE_URL: `${fakeUrl}/gnews`,
    NEWSDATA_API_KEY: 'fake-newsdata',
    NEWSDATA_BASE_URL: `${fakeUrl}/newsdata`,
    PIXAZO_API_KEY: 'fake-pixazo',
    PIXAZO_BASE_URL: `${fakeUrl}/pixazo`,
    SEEDANCE_API_KEY: 'fake-seedance',
    SEEDANCE_BASE_URL: `${fakeUrl}/seedance`,
    WORKER_SHARED_SECRET: GEN_SECRET,
    LLM_REQUEST_TIMEOUT_MS: '5000',
    ...(opts.genVars || {}),
  }
  const workerVars = {
    DEV_GOOGLE_AUTH_BYPASS_SECRET: BYPASS_SECRET,
    ADMIN_EMAILS: BYPASS_EMAIL,
    GOOGLE_CLIENT_ID: GOOGLE_AUDIENCE,
    CORS_ALLOWED_ORIGINS: '*',
    GEMINI_API_KEY: 'fake-gemini-key',
    XAI_API_KEY: 'fake-xai-key',
    GEMINI_API_BASE_URL: `${fakeUrl}/gemini/v1beta`,
    GEMINI_BASE: `${fakeUrl}/gemini`,
    XAI_API_BASE_URL: `${fakeUrl}/xai/v1`,
    OPENROUTER_API_BASE_URL: `${fakeUrl}/openrouter/api/v1`,
    LLM_REQUEST_TIMEOUT_MS: '5000',
    GENERATION_WORKER_URL: genUrl,
    GENERATION_WORKER_SECRET: GEN_SECRET,
    WORKER_SCHEDULER_SECRET: SCHEDULER_SECRET,
    LINKEDIN_ACCESS_TOKEN: LINKEDIN_TOKEN,
    LINKEDIN_PERSON_URN: LINKEDIN_URN,
    ALLOW_LOCAL_IMAGE_URLS: 'true', // the fake image server is plain http on loopback (blocked by the production SSRF guard)
    LINKEDIN_API_BASE_URL: `${fakeUrl}/linkedin`,
    // Main's env-driven integration bases (worker/src/integrations/config.ts) use these names; both spellings are set so
    // whichever the worker reads lands on the fake (the Instagram / Telegram / WhatsApp fakes live in scripts/mock-channels.mjs).
    LINKEDIN_API_BASE: `${fakeUrl}/linkedin`,
    GEMINI_BASE: `${fakeUrl}/gemini`,
    LINKEDIN_OAUTH_BASE_URL: `${fakeUrl}/linkedin-oauth`,
    LINKEDIN_CLIENT_ID: 'fake-li-client',
    LINKEDIN_CLIENT_SECRET: 'fake-li-secret',
    GITHUB_API_BASE_URL: `${fakeUrl}/github`,
    SERPAPI_API_KEY: 'fake-serp-key',
    SERPAPI_BASE_URL: `${fakeUrl}/serpapi`,
    NEWSAPI_KEY: 'fake-newsapi',
    NEWSAPI_BASE_URL: `${fakeUrl}/newsapi`,
    GNEWS_API_KEY: 'fake-gnews',
    NEWSDATA_API_KEY: 'fake-newsdata',
    GNEWS_BASE_URL: `${fakeUrl}/gnews`,
    NEWSDATA_BASE_URL: `${fakeUrl}/newsdata`,
    GOOGLE_TOKENINFO_URL: `${fakeUrl}/tokeninfo`,
    // 32 bytes, base64: encrypts the GitHub / provider tokens saved through saveConfig (required by those actions)
    GITHUB_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    ...(opts.workerVars || {}),
  }

  const logs = { gen: path.join(workDir, 'generation-worker.log'), worker: path.join(workDir, 'worker.log') }
  const children = []
  const spawnWrangler = (name, cwd, args) => {
    const out = fs.openSync(logs[name], 'w')
    const child = spawn(process.execPath, [wranglerBin, ...args], { cwd, env: wranglerEnv(), stdio: ['ignore', out, out], detached: true })
    children.push(child)
    child.on('exit', (code) => { if (code && !stopping) console.error(`[stack] ${name} exited early (${code}); see ${logs[name]}`) })
    return child
  }
  let stopping = false

  spawnWrangler('gen', path.join(repoRoot, 'generation-worker'), [
    'dev', '--local', '--port', String(genPort), '--inspector-port', String(genInspector), '--persist-to', persistGen, ...varArgs(genVars),
  ])
  spawnWrangler('worker', path.join(repoRoot, 'worker'), [
    'dev', '--env', 'local', '--local', '--port', String(workerPort), '--inspector-port', String(workerInspector), '--persist-to', persistWorker, ...varArgs(workerVars),
  ])

  const rpc = async (action, payload = {}, { token = BYPASS_SECRET } = {}) => {
    const res = await fetch(workerUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, idToken: token, payload }),
    })
    const json = await res.json().catch(() => null)
    return { status: res.status, ...json }
  }

  // Last-resort sync cleanup so a crash/early exit never leaves wrangler/workerd grandchildren behind.
  process.on('exit', () => { for (const c of children) { try { process.kill(-c.pid, 'SIGKILL') } catch { /* gone */ } } })

  try {
  await waitFor(async () => (await fetch(`${genUrl}/v1/patterns`, { headers: { Authorization: `Bearer ${GEN_SECRET}` } })).ok, 'generation-worker')
  await waitFor(async () => (await rpc('bootstrap')).ok === true, 'worker bootstrap')
  } catch (error) {
    stopping = true
    for (const c of children) { try { process.kill(-c.pid, 'SIGKILL') } catch { /* gone */ } }
    fake.server.closeAllConnections?.()
    fake.server.close()
    throw error
  }

  /** Run SQL against the worker's local D1 (the REAL database the worker writes to). */
  const d1 = (sql) => {
    const r = runWrangler(path.join(repoRoot, 'worker'), ['d1', 'execute', 'linkedin-pipeline-db', '--local', '--env', 'local', '--persist-to', persistWorker, '--json', '--command', sql])
    const parsed = JSON.parse(r.stdout.slice(r.stdout.indexOf('[')))
    return parsed[0]?.results ?? []
  }
  const genD1 = (sql) => {
    const r = runWrangler(path.join(repoRoot, 'generation-worker'), ['d1', 'execute', 'linkedin-gen-worker-db', '--local', '--persist-to', persistGen, '--json', '--command', sql])
    const parsed = JSON.parse(r.stdout.slice(r.stdout.indexOf('[')))
    return parsed[0]?.results ?? []
  }
  const control = (modes) => fetch(`${fakeUrl}/__control`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(modes) }).then((r) => r.json())
  const reset = () => fetch(`${fakeUrl}/__reset`, { method: 'POST' }).then((r) => r.json())

  const stop = async () => {
    stopping = true
    // wrangler spawns grandchildren (wrangler-dist/cli.js, workerd): signal the whole process group of each child
    // (they are spawned detached, so each child leads its own group) and wait until the group is really gone.
    const signalGroup = (c, sig) => { try { process.kill(-c.pid, sig) } catch { /* gone */ } }
    const groupAlive = (c) => { try { process.kill(-c.pid, 0); return true } catch { return false } }
    for (const c of children) signalGroup(c, 'SIGTERM')
    const end = Date.now() + 5000
    while (Date.now() < end && children.some(groupAlive)) await new Promise((r) => setTimeout(r, 100))
    for (const c of children) if (groupAlive(c)) signalGroup(c, 'SIGKILL')
    try { fake.server.closeAllConnections?.() } catch { /* ignore */ }
    await new Promise((resolve) => fake.server.close(resolve))
    if (!opts.keepLogs && !opts.workDir) fs.rmSync(workDir, { recursive: true, force: true })
  }

  return { workDir, logs, fake, fakeUrl, genUrl, workerUrl, rpc, d1, genD1, control, reset, stop, secrets: { BYPASS_SECRET, GEN_SECRET, SCHEDULER_SECRET } }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const stack = await startStack({ keepLogs: true })
  console.log(`[stack] fake upstream ${stack.fakeUrl}\n[stack] generation-worker ${stack.genUrl}\n[stack] worker ${stack.workerUrl}\n[stack] state/logs ${stack.workDir}`)
  const bye = async () => { await stack.stop(); process.exit(0) }
  process.on('SIGINT', bye)
  process.on('SIGTERM', bye)
}
