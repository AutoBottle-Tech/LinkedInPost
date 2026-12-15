#!/usr/bin/env node
/**
 * `npm run verify`: everything that can be checked OFFLINE (no real API keys, no Cloudflare/Google/LinkedIn account),
 * in order, fail-fast. This is the same set of checks CI runs (.github/workflows/ci.yml), so green here means green there.
 *
 *   npm run verify                         # all steps
 *   npm run verify -- --list               # show the steps and exit
 *   npm run verify -- --only e2e,tests     # just these steps (names from --list)
 *   npm run verify -- --skip e2e-real      # everything except these steps
 *   VERIFY_SKIP=e2e-real,python npm run verify
 *   npm run verify -- --keep-going         # run every step, report all failures at the end (exit code still non-zero)
 *
 * Needs: `npm ci` at the repo root and in frontend/, `pip install -r requirements-dev.txt`, Playwright chromium
 * (`npx playwright install chromium`). The e2e steps start their own servers on free ports and stop them again.
 * Exits with the failing step's code (1 when the step was killed) on the first failure.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const GENERATED = ['worker/src/generated/features.ts', 'frontend/src/generated/features.ts']
const PY_SOURCES = ['linkedin_bot.py', 'linkedin_d1.py', 'scheduler/cloudflare_publish_scheduler.py', 'setup.py', 'scripts/generate_features.py']

/** A step is either a command (`cmd` + `args`) or an in-process function (`run`, resolves to an exit code). */
const STEPS = [
  { name: 'typecheck', title: 'Typecheck (worker, generation worker, packages, frontend)', cmd: 'npm', args: ['run', 'typecheck'] },
  { name: 'lint', title: 'ESLint (frontend, --max-warnings 0)', cmd: 'npm', args: ['run', 'lint'] },
  { name: 'features', title: 'Generated feature flags are up to date', run: checkGeneratedFeatures },
  { name: 'tests', title: 'Unit + integration tests (vitest)', cmd: 'npm', args: ['test'] },
  { name: 'python-lint', title: 'Python compile + ruff', run: () => runAll([
    ['python3', ['-m', 'py_compile', ...PY_SOURCES]],
    ['python3', ['-m', 'ruff', 'check', '.']],
  ]) },
  { name: 'python', title: 'pytest (unit, offline e2e against fakes, real Worker contract)', cmd: 'python3', args: ['-m', 'pytest', '-q', 'tests/python'] },
  { name: 'e2e', title: 'Browser e2e against the mock worker', cmd: 'npm', args: ['run', 'e2e'] },
  { name: 'e2e-real', title: 'Browser e2e against the real worker + generation worker (wrangler dev --local, fake upstreams)', cmd: 'npm', args: ['run', 'e2e:real'] },
  { name: 'e2e-bot-images', title: 'Python bot image publishing against the fake LinkedIn', cmd: 'npm', args: ['run', 'e2e:bot-images'] },
]

const argv = process.argv.slice(2)
const flagValue = (flag) => {
  const i = argv.indexOf(flag)
  return i >= 0 ? String(argv[i + 1] || '') : ''
}
const csv = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean)

if (argv.includes('--list') || argv.includes('-l')) {
  for (const s of STEPS) console.log(`${s.name.padEnd(16)} ${s.title}`)
  process.exit(0)
}

const only = csv(flagValue('--only'))
const skip = new Set([...csv(flagValue('--skip')), ...csv(process.env.VERIFY_SKIP)])
const keepGoing = argv.includes('--keep-going')
const unknown = [...only, ...skip].filter((n) => !STEPS.some((s) => s.name === n))
if (unknown.length) {
  console.error(`[verify] unknown step(s): ${unknown.join(', ')} (see --list)`)
  process.exit(2)
}

let current = null
const stopCurrent = (signal) => {
  if (current?.pid) { try { process.kill(-current.pid, signal) } catch { /* already gone */ } }
}
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { stopCurrent('SIGTERM'); process.exit(sig === 'SIGINT' ? 130 : 143) })
}

/** Run one command in its own process group (so a Ctrl+C or an abort also stops grandchildren like wrangler/workerd). */
function run(cmd, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: repoRoot, stdio: 'inherit', detached: true, env: process.env, ...options })
    current = child
    child.on('error', (error) => { console.error(`[verify] could not start ${cmd}: ${error.message}`); resolve(127) })
    child.on('exit', (code, signal) => {
      current = null
      // Whatever the step left running (an e2e that crashed before its own cleanup) must not survive it.
      try { process.kill(-child.pid, 'SIGTERM') } catch { /* nothing left */ }
      resolve(code ?? (signal ? 1 : 0))
    })
  })
}

async function runAll(commands) {
  for (const [cmd, args] of commands) {
    console.log(`[verify] $ ${cmd} ${args.join(' ')}`)
    const code = await run(cmd, args)
    if (code !== 0) return code
  }
  return 0
}

async function checkGeneratedFeatures() {
  const read = (f) => { try { return fs.readFileSync(path.join(repoRoot, f), 'utf8') } catch { return null } }
  const before = GENERATED.map(read)
  const code = await run('python3', ['scripts/generate_features.py'])
  if (code !== 0) return code
  const stale = GENERATED.filter((f, i) => read(f) !== before[i])
  if (stale.length) {
    console.error(`[verify] generated feature flags were out of date and have been regenerated: ${stale.join(', ')}\n[verify] commit them (features.yaml is the source of truth).`)
    return 1
  }
  return 0
}

const selected = STEPS.filter((s) => (only.length ? only.includes(s.name) : true) && !skip.has(s.name))
const results = []
const started = Date.now()
for (const [i, step] of selected.entries()) {
  console.log(`\n[verify] (${i + 1}/${selected.length}) ${step.name}: ${step.title}`)
  const t0 = Date.now()
  const code = step.run ? await step.run() : await run(step.cmd, step.args)
  const seconds = Math.round((Date.now() - t0) / 1000)
  results.push({ name: step.name, code, seconds })
  if (code !== 0) {
    console.error(`\n[verify] FAILED at step "${step.name}" (exit ${code}, ${seconds}s)`)
    if (!keepGoing) break
  } else {
    console.log(`[verify] ok: ${step.name} (${seconds}s)`)
  }
}

const failed = results.filter((r) => r.code !== 0)
console.log(`\n[verify] summary (${Math.round((Date.now() - started) / 1000)}s):`)
for (const r of results) console.log(`  ${r.code === 0 ? 'ok  ' : 'FAIL'} ${r.name.padEnd(16)} ${r.seconds}s`)
const notRun = selected.filter((s) => !results.some((r) => r.name === s.name))
for (const s of notRun) console.log(`  skip ${s.name.padEnd(16)} (not run: an earlier step failed)`)
if (failed.length) {
  console.error('[verify] FAILED')
  process.exit(failed[0].code || 1)
}
console.log('[verify] ALL OFFLINE CHECKS PASSED')
