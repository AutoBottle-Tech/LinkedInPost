#!/usr/bin/env node
/**
 * Boots scripts/fake-upstream/stack.mjs' real Worker + generation-worker for the Python tests and puts a thin Gemini shim
 * in front of the fake upstream so the GitHub-automation "ghostwriter" prompt (what `linkedin_bot.py draft` sends through
 * /internal/github-automation-generate-variants) is answered with the JSON shape the Worker validates. Every other
 * request is forwarded untouched to the fake upstream, including its failure modes (POST /__control {"llm": "http500"}).
 *
 * Prints the same `[stack] ...` lines as stack.mjs; stops cleanly on SIGINT/SIGTERM.
 */
import http from 'node:http'
import { startStack } from '../../../scripts/fake-upstream/stack.mjs'

let fakeUrl = ''

const topicOf = (prompt) => /about the topic: "((?:[^"\\]|\\.)*)"/.exec(prompt)?.[1]?.replace(/\\(.)/g, '$1') || 'your craft'

function ghostwriterJson(topic) {
  const t = topic.replace(/\s+/g, ' ').trim()
  return {
    variant1: `Story: last quarter our team tried ${t} and it changed how we work.\n\nWhat surprised us most was how small the first step was.\n\n#linkedin`,
    variant2: `Data point: teams that get ${t} right report fewer handoffs and faster cycle times.\n\nThree numbers worth tracking this month.\n\n#linkedin`,
    variant3: `${t}: stop overcomplicating it.\n\nStart small. Measure. Repeat.\n\n#linkedin`,
    variant4: `What is the one thing you would change about ${t} in your team tomorrow?\n\nI will go first in the comments.\n\n#linkedin`,
    imageSearchQuery1: `${t} team office`.split(/\s+/).slice(0, 5).join(' '),
    imageSearchQuery2: 'team meeting whiteboard',
    imageSearchQuery3: 'laptop desk workspace',
  }
}

async function readBody(req) {
  const chunks = []
  for await (const c of req) chunks.push(c)
  return Buffer.concat(chunks)
}

const shim = http.createServer(async (req, res) => {
  const raw = await readBody(req)
  try {
    if (req.method === 'POST' && /:generateContent(\?|$)/.test(req.url || '')) {
      const body = JSON.parse(raw.toString('utf8') || '{}')
      const prompt = (body?.contents?.[0]?.parts || []).map((p) => p.text || '').join('\n')
      if (prompt.includes('expert LinkedIn ghostwriter')) {
        const state = await (await fetch(`${fakeUrl}/__state`)).json()
        if (state.modes.llm === 'ok') {
          const out = JSON.stringify(ghostwriterJson(topicOf(prompt)))
          res.writeHead(200, { 'Content-Type': 'application/json' })
          return res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: out }] } }] }))
        }
      }
    }
    const upstream = await fetch(`${fakeUrl}${req.url}`, {
      method: req.method,
      headers: { 'content-type': req.headers['content-type'] || 'application/json' },
      body: ['GET', 'HEAD'].includes(req.method || 'GET') ? undefined : raw,
    })
    const buf = Buffer.from(await upstream.arrayBuffer())
    res.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') || 'application/json' })
    res.end(buf)
  } catch (err) {
    res.writeHead(502, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: { message: `shim: ${err instanceof Error ? err.message : String(err)}` } }))
  }
})
await new Promise((resolve) => shim.listen(0, '127.0.0.1', resolve))
const shimUrl = `http://127.0.0.1:${shim.address().port}`

const stack = await startStack({
  keepLogs: true,
  workerVars: { GEMINI_API_BASE_URL: `${shimUrl}/gemini/v1beta` },
})
fakeUrl = stack.fakeUrl
console.log(`[stack] fake upstream ${stack.fakeUrl}\n[stack] generation-worker ${stack.genUrl}\n[stack] worker ${stack.workerUrl}\n[stack] state/logs ${stack.workDir}`)
const bye = async () => { await stack.stop(); shim.close(); process.exit(0) }
process.on('SIGINT', bye)
process.on('SIGTERM', bye)
