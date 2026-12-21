#!/usr/bin/env node
/**
 * Real-stack e2e: drives the real frontend (Vite dev server, dev auth bypass) through Playwright against the REAL
 * local backend, with no real credentials:
 *
 *   Playwright -> vite -> worker (`wrangler dev --local`, local D1/KV/DO) -> generation-worker (`wrangler dev --local`)
 *                                  \-> fake upstreams (Gemini/xAI/OpenRouter, LinkedIn, GitHub, SerpApi, news)
 *
 * It asserts on the fake LinkedIn (did it receive the post?), the fake LLM (which pipeline stages ran?), and the
 * local D1 databases (what was persisted?).
 *
 *   npm run e2e:real                              # from the repo root (~3-4 minutes: includes a real scheduled-publish alarm)
 *   E2E_ARTIFACTS_DIR=/some/dir npm run e2e:real  # where screenshots + backend logs go
 *   E2E_HEADED=1 npm run e2e:real                 # watch it run
 *   E2E_SKIP_SCHEDULE=1 npm run e2e:real          # skip the (slow) real alarm-driven scheduled publish
 *   E2E_ONLY_SCHEDULE=1 npm run e2e:real          # run only that scheduled-publish case (debugging)
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startStack, freePort, BYPASS_SECRET } from '../../scripts/fake-upstream/stack.mjs'
import { runReal } from '../e2e/real.mjs'

const frontendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const artifactsDir = path.resolve(process.env.E2E_ARTIFACTS_DIR || path.join(os.tmpdir(), 'linkedinpost-e2e-real'))

async function waitForHttp(url, ms = 60_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try { if ((await fetch(url)).ok) return } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Timed out waiting for ${url}`)
}

let vite = null
let stopping = false
let stack = null
const cleanup = async () => {
  stopping = true
  if (vite?.pid) { try { process.kill(-vite.pid, 'SIGTERM') } catch { /* already gone */ } }
  try { await stack?.stop() } catch { /* already stopped */ }
}
process.on('SIGINT', () => { cleanup().finally(() => process.exit(130)) })
process.on('SIGTERM', () => { cleanup().finally(() => process.exit(143)) })

let exitCode = 1
try {
  fs.mkdirSync(artifactsDir, { recursive: true })
  console.log('[e2e:real] booting fake upstreams + generation-worker + worker (wrangler dev --local) ...')
  stack = await startStack({ workDir: path.join(artifactsDir, 'stack'), keepLogs: true })
  console.log(`[e2e:real] fake ${stack.fakeUrl}  generation-worker ${stack.genUrl}  worker ${stack.workerUrl}`)

  const vitePort = await freePort()
  const viteBin = path.join(frontendDir, 'node_modules/vite/bin/vite.js')
  vite = spawn(process.execPath, [viteBin, '--port', String(vitePort), '--host', '127.0.0.1'], {
    cwd: frontendDir,
    env: {
      ...process.env,
      VITE_DEV_GOOGLE_AUTH_BYPASS: 'true',
      VITE_DEV_GOOGLE_AUTH_BYPASS_SECRET: BYPASS_SECRET,
      VITE_WORKER_URL: stack.workerUrl,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  })
  let viteLog = ''
  vite.stdout.on('data', (d) => { viteLog += d })
  vite.stderr.on('data', (d) => { viteLog += d })
  vite.on('exit', (code) => { if (code && !stopping) console.error(`[e2e:real] vite exited early (${code})\n${viteLog}`) })

  const baseUrl = `http://127.0.0.1:${vitePort}`
  await waitForHttp(baseUrl)
  console.log(`[e2e:real] app ${baseUrl}  artifacts ${artifactsDir}`)

  const result = await runReal({
    baseUrl,
    stack,
    artifactsDir,
    headed: process.env.E2E_HEADED === '1',
    skipSchedule: process.env.E2E_SKIP_SCHEDULE === '1',
    onlySchedule: process.env.E2E_ONLY_SCHEDULE === '1',
  })
  exitCode = result.failures.length === 0 ? 0 : 1
  if (exitCode !== 0) console.error(`[e2e:real] backend logs: ${stack.logs.worker} ${stack.logs.gen}`)
} catch (error) {
  console.error('[e2e:real] runner failed:', error)
} finally {
  await cleanup()
}
process.exit(exitCode)
