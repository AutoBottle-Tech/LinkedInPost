#!/usr/bin/env node
/**
 * Runs the REAL Python bot's LinkedIn image path (download -> registerUpload -> PUT bytes -> ugcPosts / rest/posts
 * multiImage) against the fake LinkedIn, and asserts what the fake received.
 *
 *   node scripts/fake-upstream/bot-images.mjs        (npm run e2e:bot-images)
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createFakeUpstream } from './server.mjs'
import { freePort } from './stack.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const port = await freePort()
const url = `http://127.0.0.1:${port}`
const fake = createFakeUpstream({ publicUrl: url })
await new Promise((r) => fake.server.listen(port, '127.0.0.1', r))

const code = `
import sys, linkedin_bot as b
bad = 0
for n in (1, 3):
    r = b.post_to_linkedin('Bot post with images', [f'${url}/images/bot-%d.png' % i for i in range(n)])
    print('RESULT', n, r.outcome)
    bad += r.outcome != 'posted'
sys.exit(bad)
`
const child = spawn('python3', ['-c', code], {
  cwd: repoRoot,
  env: { ...process.env, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', HTTP_PROXY: '', HTTPS_PROXY: '', http_proxy: '', https_proxy: '', LINKEDIN_API_BASE_URL: `${url}/linkedin`, LINKEDIN_ACCESS_TOKEN: 'tok', LINKEDIN_PERSON_URN: 'urn:li:person:x' },
})
let out = ''
child.stdout.on('data', (d) => { out += d })
child.stderr.on('data', (d) => { out += d })
const rc = await new Promise((r) => child.on('close', r))
const li = fake.state.linkedin
const problems = []
if (rc !== 0) problems.push(`python exited ${rc}`)
if (li.registrations !== 4) problems.push(`expected 4 registrations, got ${li.registrations}`)
if (li.uploads.length !== 4 || li.uploads.some((u) => !(u.bytes > 0))) problems.push(`bad uploads ${JSON.stringify(li.uploads)}`)
if (li.posts.map((p) => p.endpoint).join() !== '/linkedin/v2/ugcPosts,/linkedin/rest/posts') problems.push(`unexpected endpoints ${li.posts.map((p) => p.endpoint)}`)
fake.server.closeAllConnections?.()
fake.server.close()
if (problems.length) { console.error(out, '\n[bot-images] FAILED\n- ' + problems.join('\n- ')); process.exit(1) }
console.log('[bot-images] PASSED (python bot uploaded 1 + 3 images and posted via ugcPosts and rest/posts)')
