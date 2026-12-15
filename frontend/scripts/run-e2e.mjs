#!/usr/bin/env node
/**
 * One-command e2e smoke: starts the in-memory mock worker and the Vite dev server (dev auth bypass on, pointed at
 * the mock), runs frontend/e2e/smoke.mjs in headless Chromium, then tears everything down.
 *
 *   npm run e2e                          # from the repo root
 *   E2E_ARTIFACTS_DIR=/some/dir npm run e2e   # where screenshots go (default: <os tmp>/linkedinpost-e2e)
 *   E2E_HEADED=1 npm run e2e             # watch it run
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createMockWorker } from './mock-worker.mjs'
import { runSmoke } from '../e2e/smoke.mjs'

const frontendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const artifactsDir = path.resolve(process.env.E2E_ARTIFACTS_DIR || path.join(os.tmpdir(), 'linkedinpost-e2e'))

/** Ports are picked dynamically so a developer's own :5174 / :8787 servers never collide with the test run. */
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer()
  s.once('error', reject)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) })
})

async function waitForHttp(url, ms = 60_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try { if ((await fetch(url)).ok) return } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Timed out waiting for ${url}`)
}

let vite = null
let mock = null
const cleanup = () => { try { vite?.kill('SIGTERM') } catch { /* already gone */ } try { mock?.server.close() } catch { /* already closed */ } }
process.on('SIGINT', () => { cleanup(); process.exit(130) })
process.on('SIGTERM', () => { cleanup(); process.exit(143) })

let exitCode = 1
try {
  fs.mkdirSync(artifactsDir, { recursive: true })
  const [mockPort, vitePort] = [await freePort(), await freePort()]
  mock = createMockWorker({ validToken: 'e2e-bypass-secret' })
  await new Promise((resolve) => mock.server.listen(mockPort, '127.0.0.1', resolve))

  const viteBin = path.join(frontendDir, 'node_modules/vite/bin/vite.js')
  const secret = 'e2e-bypass-secret'
  vite = spawn(process.execPath, [viteBin, '--port', String(vitePort), '--host', '127.0.0.1'], {
    cwd: frontendDir,
    env: {
      ...process.env,
      VITE_DEV_GOOGLE_AUTH_BYPASS: 'true',
      VITE_DEV_GOOGLE_AUTH_BYPASS_SECRET: secret,
      VITE_WORKER_URL: `http://127.0.0.1:${mockPort}`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let viteLog = ''
  vite.stdout.on('data', (d) => { viteLog += d })
  vite.stderr.on('data', (d) => { viteLog += d })
  vite.on('exit', (code) => { if (code) console.error(`[e2e] vite exited early (${code})\n${viteLog}`) })

  const baseUrl = `http://127.0.0.1:${vitePort}`
  await waitForHttp(baseUrl)
  console.log(`[e2e] app ${baseUrl}  mock worker :${mockPort}  artifacts ${artifactsDir}`)

  const result = await runSmoke({ baseUrl, mock, workerOrigin: `http://127.0.0.1:${mockPort}`, artifactsDir, headed: process.env.E2E_HEADED === '1' })
  exitCode = result.failures.length === 0 ? 0 : 1
} catch (error) {
  console.error('[e2e] runner failed:', error)
} finally {
  cleanup()
}
process.exit(exitCode)
