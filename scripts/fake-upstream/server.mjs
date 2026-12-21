#!/usr/bin/env node
/**
 * Local fake upstreams for end-to-end runs of the REAL code (worker, generation-worker, Python bot) without any
 * real API keys. One plain node http server, path-prefixed per upstream:
 *
 *   /gemini/v1beta/...            Gemini  (models list + :generateContent, text + multimodal + image generation)
 *   /xai/v1/...                   xAI Grok (OpenAI-style /models + /chat/completions)
 *   /openrouter/api/v1/...        OpenRouter (OpenAI-style)
 *   /linkedin/...                 LinkedIn REST (v2/ugcPosts, rest/posts [needs Linkedin-Version], rest/documents initializeUpload, v2/assets registerUpload, v2/userinfo, v2/me)
 *   /linkedin-oauth/oauth/v2/...  LinkedIn OAuth token endpoint
 *   /github/repos/:o/:r/dispatches GitHub repository_dispatch
 *   /serpapi/search.json          SerpApi (google, google_images, google_news engines)
 *   /newsapi, /gnews, /newsdata   News APIs
 *   /pixazo, /seedance            image generation providers
 *   /tokeninfo                    Google id-token verification (token "valid-<email>" is accepted, everything else 400)
 *   /images/<n>.png               a real PNG so image URLs resolve
 *
 * The LLM fakes inspect the prompt and answer with realistic JSON for every prompt the pipeline sends
 * (pattern finder, 10 enrichment modules, creator groups, selector judge, image relator, content review,
 * Quick Change, 4-Variants). Behaviour can be switched at runtime for negative testing:
 *
 *   POST /__control            {"llm":"ok|invalid-json|prose-json|fenced|truncated|empty|http500|http429|http401|timeout|wrong-shape|blocked",
 *                               "linkedin":"ok|401|403|500", "github":"ok|422", "serpapi":"ok|429|500", "llmDelayMs":0}
 *   POST /__reset              clears recorded requests and restores all modes to "ok"
 *   GET  /__state              {modes, linkedin:{posts,uploads}, github:{dispatches}, llm:{requests}, serpapi:{requests}, ...}
 *
 *   node scripts/fake-upstream/server.mjs            # listens on :9100 (FAKE_UPSTREAM_PORT to override)
 */
import http from 'node:http'
import { fileURLToPath } from 'node:url'

// 1x1 transparent PNG (valid file; enough for "image resolves" checks).
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

const DEFAULT_MODES = () => ({ llm: 'ok', linkedin: 'ok', github: 'ok', serpapi: 'ok', llmDelayMs: 0 })

export const GOOGLE_AUDIENCE = 'fake-client.apps.googleusercontent.com'

// ---------------------------------------------------------------------------------------------------------------------
// Realistic content helpers
// ---------------------------------------------------------------------------------------------------------------------

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim()

/** Pull "Topic: ..." out of a pipeline prompt. */
function topicOf(prompt) {
  const m = /(?:^|\n)\s*-?\s*(?:Topic|TOPIC):\s*(.+)/.exec(prompt)
  return clean(m?.[1]) || 'your craft'
}

function sentenceCase(s) {
  const t = clean(s)
  return t ? t[0].toUpperCase() + t.slice(1) : t
}

const ANGLES = [
  ['Contrarian', (t) => `Most advice about ${t} is wrong.`, 'The teams that win do the unglamorous basics every single day.'],
  ['Story', (t) => `Last year ${t} almost cost us a client.`, 'We fixed it with one small, boring habit, and it changed how we ship.'],
  ['Checklist', (t) => `Three habits that make ${t} work.`, '1. Start small.\n2. Measure what matters.\n3. Share what you learn.'],
  ['Question', (t) => `What if ${t} is the real bottleneck?`, 'I asked ten leaders. Eight gave the same answer, and it was not what I expected.'],
  ['Data', (t) => `${t}: the numbers surprised me.`, 'After 90 days of tracking, the teams that invested early shipped 30 percent faster.'],
  ['Lesson', (t) => `The hardest lesson about ${t}.`, 'You cannot skip the fundamentals. You can only postpone paying for them.'],
  ['Myth', (t) => `Myth: ${t} slows you down.`, 'Reality: it removes the rework that actually slows you down.'],
  ['Playbook', (t) => `My playbook for ${t}.`, 'Define the outcome first. Remove one step. Review weekly and adjust.'],
  ['Mistake', (t) => `I got ${t} wrong for years.`, 'Here is what I would tell my younger self before the first big project.'],
  ['Prediction', (t) => `${t} will look very different in two years.`, 'The winners are already preparing, quietly, while everyone else debates.'],
  ['Framework', (t) => `A simple framework for ${t}.`, 'Clarify. Simplify. Amplify. Repeat it every quarter.'],
  ['Reflection', (t) => `Here is what ${t} taught me.`, 'Progress is rarely loud. It looks like small, repeated, well-chosen steps.'],
]

export function makePost(topic, n, flavour = '') {
  const [name, hook, body] = ANGLES[n % ANGLES.length]
  const t = clean(topic).replace(/[.?!]+$/, '')
  const text =
    `${hook(t)}\n\n${body}\n\nWhat would you add? Share your experience in the comments.\n\n` +
    `#leadership #engineering${flavour ? ` #${flavour}` : ''}`
  return { label: `Variant — ${name} angle`, text, hookType: ['question', 'stat', 'contrarian', 'story-open'][n % 4] }
}

function modelsListJson() {
  return {
    models: [
      { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.0-flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-1.5-pro', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] },
    ],
  }
}

/**
 * Answer a pipeline prompt with a realistic JSON value (object). Returns `{ json }`. The classifier keys off the
 * distinctive opening line of every prompt the code sends.
 */
export function answerPrompt(prompt, ctx = {}) {
  const topic = topicOf(prompt)
  const p = String(prompt)

  if (p.includes('expert LinkedIn ghostwriter')) {
    // /internal/github-automation-generate-variants (what `linkedin_bot.py draft` sends): flat variant1..4 + image queries.
    const t = clean(/about the topic: "((?:[^"\\]|\\.)*)"/.exec(p)?.[1]?.replace(/\\(.)/g, '$1')) || topic
    const bare = t.replace(/[.?!]+$/, '')
    const [q1, q2, q3] = [`${bare} team office`.split(' ').slice(0, 5).join(' '), 'team meeting whiteboard', 'laptop desk workspace']
    return { kind: 'ghostwriter-variants', json: {
      variant1: `Story: last quarter our team tried ${bare} and it changed how we work.\n\nWhat surprised us most was how small the first step was.\n\n#linkedin`,
      variant2: `Data point: teams that get ${bare} right report fewer handoffs and faster cycle times.\n\nThree numbers worth tracking this month.\n\n#linkedin`,
      variant3: `${sentenceCase(bare)}: stop overcomplicating it.\n\nStart small. Measure. Repeat.\n\n#linkedin`,
      variant4: `What is the one thing you would change about ${bare} in your team tomorrow?\n\nI will go first in the comments.\n\n#linkedin`,
      imageSearchQuery1: q1, imageSearchQuery2: q2, imageSearchQuery3: q3,
    } }
  }
  if (p.includes('You are generating four distinct LinkedIn draft options')) {
    const draft = /Draft:\n([\s\S]*?)(?:\n\nExternal news context|$)/.exec(p)?.[1] || ''
    const base = clean(draft.split('\n')[0]) || topic
    return { kind: '4-variants', json: { variants: [0, 1, 2, 3].map((i) => makePost(topic || base, i * 2 + 1).text) } }
  }
  if (p.includes('You are editing a LinkedIn draft')) {
    const draft = /(?:Draft|Full draft):\n([\s\S]*?)(?:\n\nSelected segment:|\n\nExternal news context|$)/.exec(p)?.[1] || ''
    return { kind: 'quick-change', json: { result: `${clean(draft).slice(0, 400)}\n\nTightened for clarity.` } }
  }
  if (p.includes('You are a content strategy expert. Given the requirements below')) {
    const arr = /PATTERN CANDIDATES \(compact summaries\):\n(\[[\s\S]*?\n\])\n\nReturn JSON/.exec(p)?.[1]
    let ids = []
    try { ids = JSON.parse(arr).map((x) => x.id) } catch { /* ignore */ }
    return { kind: 'pattern-finder', json: { primaryId: ids[0] || '', runnerUpId: ids[1] || ids[0] || '', rationale: `Best tag overlap for "${topic}".`, confidence: 0.86 } }
  }
  if (p.includes('generate a detailed persona signal')) {
    return { kind: 'persona', json: {
      id: 'engineering-leader', name: 'Engineering Leader',
      concerns: ['Delivery speed', 'Quality', 'Team morale', 'Hiring', 'Tech debt'],
      ambitions: ['Scale the team', 'Ship reliably', 'Grow managers', 'Reduce incidents', 'Be strategic'],
      currentFocus: 'Keeping velocity high while quality does not slip.',
      habits: ['Reads newsletters', 'Weekly 1:1s', 'Reviews metrics', 'Mentors', 'Scans LinkedIn'],
      language: 'Practical, direct, light on buzzwords.',
      decisionDrivers: ['Evidence', 'Peer proof', 'Cost', 'Risk', 'Time'],
      painPoints: ['Context switching', 'Unclear priorities', 'Slow reviews', 'Burnout', 'Legacy code'],
    } }
  }
  if (p.includes('specializing in emotional resonance')) {
    return { kind: 'emotion', json: { primaryEmotion: 'curiosity', secondaryEmotion: 'hope', intensity: 6, arc: 'curiosity-to-insight', emotionalHook: `What if ${topic} is the lever you are missing?` } }
  }
  if (p.includes('persuasion strategist selecting the optimal framework')) {
    return { kind: 'persuasion', json: { framework: 'PAS', frameworkSteps: ['Problem', 'Agitate', 'Solve'], principles: ['social proof', 'authority'], objectionPreempt: 'It sounds like extra work, but it saves time.', proofType: 'data' } }
  }
  if (p.includes('specializing in vocabulary and language calibration')) {
    return { kind: 'vocabulary', json: { industryTerms: ['velocity', 'cycle time', 'tech debt', 'on-call', 'roadmap'], powerPhrases: ['ship it', 'small batches', 'ruthless clarity'], avoidWords: ['synergy', 'leverage', 'disrupt'], registerLevel: 'professional', toneWords: ['clear', 'direct', 'warm'], jargonBudget: 4 } }
  }
  if (p.includes('visual content strategist for LinkedIn')) {
    return { kind: 'image-strategy', json: { visualStyle: 'human-centered', composition: 'rule-of-thirds', subjectMatter: 'A small team collaborating at a whiteboard in a bright office.', searchQueries: ['team whiteboard meeting', 'engineers collaborating', 'code review pair'], generationPrompt: 'A bright, candid photo of engineers reviewing code together', textOverlayZone: 'none' } }
  }
  if (p.includes('You are a trend analyst for content creation')) {
    return { kind: 'trending', json: { trendingTopics: ['AI pair programming', 'platform engineering', 'developer experience'], buzzwords: ['DevEx', 'shift-left'], genZSlang: ['no cap'], culturalReferences: ['The Pragmatic Programmer'], timelySuggestion: 'Tie it to how AI assistants change review load.', trendConfidence: 6 } }
  }
  if (p.includes('content psychology strategist')) {
    return { kind: 'psychology', json: { maslowLevel: 'esteem', primaryBias: 'loss-aversion', secondaryBias: 'social-proof', motivationType: 'competence', behavioralTrigger: 'curiosity-gap', psychologicalFrame: 'Frame the habit as protecting the team from costly rework.' } }
  }
  if (p.includes('senior LinkedIn copywriter selecting the optimal hook')) {
    return { kind: 'copywriting', json: { hookType: 'question', hookExample: `What if ${topic} is your real bottleneck?`, powerWords: ['proven', 'simple', 'overlooked'], ctaStyle: 'engage', ctaPhrase: 'What would you add?', readabilityTarget: 'grade 8', sentenceRhythm: 'short-medium-short' } }
  }
  if (p.includes('story strategy expert')) {
    return { kind: 'storytelling', json: { structure: 'before-after', protagonist: 'An engineering lead at a growing startup', devices: ['contrast', 'specific number'], tensionPoint: 'The week the release slipped twice.', resolution: 'A small recurring habit restored trust and speed.' } }
  }
  if (p.includes('You are a viral content analyst')) {
    return { kind: 'viral', json: { matchedPatterns: ['Contrarian Take', 'Relatable Struggle'], engagementPredictors: ['Hook question', 'Specific number'], shareabilityScore: 7, commentBaitScore: 8, platformAlgoFit: 8 } }
  }
  if (p.includes('Write 3 post variants using the enrichment signals') || p.includes('Write 4 comparable post variants')) {
    const count = p.includes('Write 3 post variants') ? 3 : 4
    const group = /GROUP EMPHASIS: (.{0,24})/.exec(p)?.[1] || ''
    const offset = ['Lead with emotional', 'Lead with the persuasion', 'Optimize for engagement', 'Even weighting'].findIndex((s) => group.startsWith(s))
    const start = Math.max(0, offset) * 3
    return { kind: count === 3 ? 'creator-group' : 'creator-legacy', json: { variants: Array.from({ length: count }, (_, i) => makePost(topic, start + i)) } }
  }
  if (p.includes('You are a content evaluation expert')) {
    const idx = [...p.matchAll(/(?:^|\n)\[(\d+)\] /g)].map((m) => Number(m[1]))
    return { kind: 'selector', json: { scores: idx.map((variantIndex, k) => ({ variantIndex, stickiness: 9 - (k % 5), viralPotential: 8 - (k % 4), personaFit: 7, emotionalImpact: 7, rationale: 'Clear hook and a concrete takeaway.' })) } }
  }
  if (p.includes('You are a visual content strategist. Given a LinkedIn post')) {
    return { kind: 'image-relator', json: { visualBrief: 'A candid photo of a team reviewing work together; warm light, no text overlays.', searchKeywords: ['team code review', 'engineers collaboration', 'whiteboard planning', 'pull request', 'developer team'], genPrompts: ['A candid photo of engineers reviewing code together, warm light', 'Minimal flat illustration of two people reviewing a document'] } }
  }
  if (p.includes('for content policy compliance')) {
    return { kind: 'text-review', json: { guardrailsOk: true, doubleMeanings: [], severityTier: 'none', summary: 'Compliant and professional.', verdict: 'pass', verdictReason: 'No issues found.' } }
  }
  if (p.includes('relevance and timeliness')) {
    return { kind: 'relevance', json: { topicRelevant: true, factsConsistent: true, timeliness: 'current', concerns: [], summary: 'On topic.', verdict: 'pass', verdictReason: 'Relevant.' } }
  }
  if (/image/i.test(p) && /verdict/i.test(p)) {
    return { kind: 'image-review', json: { relevant: true, safe: true, concerns: [], summary: 'Image suits the post.', verdict: 'pass', verdictReason: 'Fine.' } }
  }
  ctx.unknownPrompts?.push(p.slice(0, 160))
  return { kind: 'unknown', json: { result: 'ok', variants: [makePost(topic, 0).text, makePost(topic, 1).text, makePost(topic, 2).text, makePost(topic, 3).text] } }
}

// ---------------------------------------------------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------------------------------------------------

export function createFakeUpstream({ publicUrl = '' } = {}) {
  const state = {
    modes: DEFAULT_MODES(),
    llm: { requests: [] },
    linkedin: { posts: [], uploads: [], documents: [], registrations: 0, tokenExchanges: 0 },
    github: { dispatches: [] },
    serpapi: { requests: [] },
    news: { requests: [] },
    images: { generated: 0 },
    tokeninfo: { requests: 0 },
    unknownPrompts: [],
  }
  let nextShare = 1000
  const resetState = () => {
    state.modes = DEFAULT_MODES()
    state.llm.requests.length = 0
    state.linkedin.posts.length = 0
    state.linkedin.uploads.length = 0
    state.linkedin.documents.length = 0
    state.linkedin.registrations = 0
    state.linkedin.tokenExchanges = 0
    state.github.dispatches.length = 0
    state.serpapi.requests.length = 0
    state.news.requests.length = 0
    state.images.generated = 0
    state.tokeninfo.requests = 0
    state.unknownPrompts.length = 0
  }

  const server = http.createServer(async (req, res) => {
    const base = publicUrl || `http://${req.headers.host}`
    const url = new URL(req.url || '/', base)
    const path = url.pathname
    const chunks = []
    for await (const c of req) chunks.push(c)
    const raw = Buffer.concat(chunks)
    const text = raw.toString('utf8')
    let body = {}
    try { body = text ? JSON.parse(text) : {} } catch { body = {} }

    const send = (status, payload, headers = {}) => {
      const isBuf = Buffer.isBuffer(payload)
      res.writeHead(status, { 'Content-Type': isBuf ? 'image/png' : 'application/json', ...headers })
      res.end(isBuf ? payload : payload === undefined ? '' : typeof payload === 'string' ? payload : JSON.stringify(payload))
    }
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

    try {
      // ---- control plane -------------------------------------------------------------------------------------------
      if (path === '/__control' && req.method === 'POST') {
        Object.assign(state.modes, body)
        return send(200, state.modes)
      }
      if (path === '/__reset' && req.method === 'POST') { resetState(); return send(200, { ok: true }) }
      if (path === '/__state') return send(200, { modes: state.modes, ...state })
      if (path === '/__health') return send(200, { ok: true })

      // ---- images --------------------------------------------------------------------------------------------------
      if (path.startsWith('/images/')) return send(200, PNG, { 'Cache-Control': 'no-store' })

      // ---- Google tokeninfo ----------------------------------------------------------------------------------------
      if (path === '/tokeninfo') {
        state.tokeninfo.requests += 1
        const tok = url.searchParams.get('id_token') || ''
        if (!tok.startsWith('valid-')) return send(400, { error: 'invalid_token', error_description: 'Invalid Value' })
        const email = `${tok.slice('valid-'.length) || 'user'}@example.test`
        return send(200, { email, email_verified: 'true', aud: GOOGLE_AUDIENCE, name: 'Fake User', picture: '' })
      }

      // ---- LLM: shared handler ------------------------------------------------------------------------------------
      const llmRoute = (provider, prompt, model, shape) => {
        const answer = answerPrompt(prompt, state)
        state.llm.requests.push({ provider, model, kind: answer.kind, promptHead: prompt.slice(0, 80), at: Date.now(), multimodal: shape === 'gemini-mm' })
        return answer
      }
      const llmReply = async (provider, prompt, model, wrap, errorWrap) => {
        if (state.modes.llmDelayMs) await sleep(Number(state.modes.llmDelayMs))
        const mode = state.modes.llm
        const answer = llmRoute(provider, prompt, model)
        if (mode === 'http500') return send(500, { error: { message: 'Internal error from fake upstream', status: 'INTERNAL' } })
        if (mode === 'http429') return send(429, { error: { message: 'Quota exceeded (fake)', status: 'RESOURCE_EXHAUSTED' } })
        if (mode === 'http401') return send(401, { error: { message: 'API key not valid (fake)', status: 'UNAUTHENTICATED' } })
        if (mode === 'timeout') { await sleep(120_000); return send(504, { error: 'timeout' }) }
        if (mode === 'blocked') return send(200, errorWrap?.() ?? { promptFeedback: { blockReason: 'SAFETY' } })
        let out
        const j = JSON.stringify(answer.json)
        if (mode === 'invalid-json') out = 'Sure! Here are the options: {"variants": [oops this is not json'
        else if (mode === 'prose-json') out = `Here is the JSON you asked for:\n${j}\nHope that helps!`
        else if (mode === 'fenced') out = '```json\n' + j + '\n```'
        else if (mode === 'truncated') out = j.slice(0, Math.max(10, Math.floor(j.length / 2)))
        else if (mode === 'empty') out = ''
        else if (mode === 'wrong-shape') out = JSON.stringify({ unexpected: true, items: [1, 2, 3] })
        else out = j
        return send(200, wrap(out))
      }

      // ---- Gemini --------------------------------------------------------------------------------------------------
      if (path === '/gemini/v1beta/models' && req.method === 'GET') {
        if (state.modes.llm === 'http401') return send(400, { error: { message: 'API key not valid' } })
        return send(200, modelsListJson())
      }
      const gem = /^\/gemini\/v1beta\/models\/([^:]+):generateContent$/.exec(path)
      if (gem && req.method === 'POST') {
        const model = decodeURIComponent(gem[1])
        // Image generation (responseModalities IMAGE)
        if (body?.generationConfig?.responseModalities) {
          state.images.generated += 1
          return send(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: PNG.toString('base64') } }] } }] })
        }
        const parts = body?.contents?.[0]?.parts || []
        const prompt = parts.map((x) => x.text || '').join('\n')
        return llmReply('gemini', prompt, model, (out) => ({ candidates: [{ content: { parts: [{ text: out }] } }] }))
      }

      // ---- xAI + OpenRouter (OpenAI-style) -------------------------------------------------------------------------
      for (const [prefix, provider] of [['/xai/v1', 'grok'], ['/openrouter/api/v1', 'openrouter']]) {
        if (path === `${prefix}/models` && req.method === 'GET') {
          return send(200, { data: provider === 'grok'
            ? [{ id: 'grok-3' }, { id: 'grok-3-mini' }]
            : [{ id: 'openai/gpt-4o-mini', name: 'GPT-4o Mini', architecture: { modality: 'text->text' } }] })
        }
        if (path === `${prefix}/chat/completions` && req.method === 'POST') {
          const prompt = (body.messages || []).map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n')
          return llmReply(provider, prompt, body.model, (out) => ({ choices: [{ message: { role: 'assistant', content: out } }] }),
            () => ({ error: { message: 'content blocked (fake)' } }))
        }
      }

      // ---- LinkedIn ------------------------------------------------------------------------------------------------
      if (path.startsWith('/linkedin/')) {
        const auth = String(req.headers.authorization || '')
        const li = state.modes.linkedin
        if (path === '/linkedin/v2/userinfo') return send(200, { sub: 'fakeMember1', name: 'Fake Member' })
        if (path === '/linkedin/v2/me') return send(200, { id: 'fakeMember1' })
        if (li === '401') return send(401, { status: 401, code: 'REVOKED_ACCESS_TOKEN', message: 'The token used in the request has been revoked by the user.' })
        if (li === '403') return send(403, { status: 403, message: 'Not enough permissions to access: ugcPosts.CREATE' })
        if (li === '500') return send(500, { status: 500, message: 'Internal Server Error (fake)' })
        if (!/^Bearer \S+/.test(auth) && !path.startsWith('/linkedin/upload/')) return send(401, { status: 401, message: 'Empty or missing bearer token' })
        if (path === '/linkedin/v2/assets' && req.method === 'POST') {
          state.linkedin.registrations += 1
          const id = `img${state.linkedin.registrations}`
          return send(200, { value: { asset: `urn:li:digitalmediaAsset:${id}`, uploadMechanism: { 'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest': { uploadUrl: `${base}/linkedin/upload/${id}` } } } })
        }
        if (path.startsWith('/linkedin/upload/') && req.method === 'PUT') {
          state.linkedin.uploads.push({ id: path.split('/').pop(), bytes: raw.length, contentType: req.headers['content-type'] })
          return send(201, '')
        }
        // LinkedIn Documents API (PDF carousels): initializeUpload reserves a document URN + upload URL; bytes arrive by PUT.
        if (path === '/linkedin/rest/documents' && req.method === 'POST' && url.searchParams.get('action') === 'initializeUpload') {
          if (!req.headers['linkedin-version']) return send(400, { status: 400, message: 'Missing Linkedin-Version header' })
          state.linkedin.registrations += 1
          const id = `doc${state.linkedin.registrations}`
          state.linkedin.documents.push({ id, owner: body?.initializeUploadRequest?.owner })
          return send(200, { value: { uploadUrl: `${base}/linkedin/upload/${id}`, document: `urn:li:document:${id}`, uploadUrlExpiresAt: Date.now() + 3_600_000 } })
        }
        if (path === '/linkedin/rest/posts' && req.method === 'POST' && !req.headers['linkedin-version']) {
          return send(400, { status: 400, code: 'NONEXISTENT_VERSION', message: 'Missing Linkedin-Version header (rest/posts requires a versioned API call)' })
        }
        if ((path === '/linkedin/v2/ugcPosts' || path === '/linkedin/rest/posts') && req.method === 'POST') {
          const id = `urn:li:share:${(nextShare += 1)}`
          const commentary = body?.specificContent?.['com.linkedin.ugc.ShareContent']?.shareCommentary?.text ?? body?.commentary ?? ''
          state.linkedin.posts.push({ id, endpoint: path, author: body.author, text: commentary, lifecycleState: body.lifecycleState, media: JSON.stringify(body.specificContent?.['com.linkedin.ugc.ShareContent']?.media ?? body.content ?? null), content: JSON.stringify(body.content ?? null), at: new Date().toISOString() })
          return send(201, { id }, { 'x-restli-id': id })
        }
        return send(404, { message: `fake linkedin: no route ${req.method} ${path}` })
      }
      if (path === '/linkedin-oauth/oauth/v2/accessToken' && req.method === 'POST') {
        state.linkedin.tokenExchanges += 1
        return send(200, { access_token: `fake-li-token-${state.linkedin.tokenExchanges}`, expires_in: 5184000 })
      }

      // ---- GitHub --------------------------------------------------------------------------------------------------
      const gh = /^\/github\/repos\/([^/]+\/[^/]+)\/dispatches$/.exec(path)
      if (gh && req.method === 'POST') {
        if (!/^Bearer \S+/.test(String(req.headers.authorization || ''))) return send(401, { message: 'Bad credentials' })
        if (state.modes.github === '422') return send(422, { message: 'Validation Failed (fake)' })
        state.github.dispatches.push({ repo: gh[1], event_type: body.event_type, client_payload: body.client_payload, at: new Date().toISOString() })
        return send(204, undefined)
      }

      // ---- SerpApi + news APIs -------------------------------------------------------------------------------------
      if (path === '/serpapi/search.json') {
        const engine = url.searchParams.get('engine') || 'google'
        const q = url.searchParams.get('q') || ''
        state.serpapi.requests.push({ engine, q })
        if (state.modes.serpapi === '429') return send(429, { error: 'Your account has run out of searches.' })
        if (state.modes.serpapi === '500') return send(500, { error: 'serpapi down' })
        if (engine === 'google_images') {
          return send(200, { images_results: [1, 2, 3].map((n) => ({ original: `${base}/images/${encodeURIComponent(q).slice(0, 20)}-${n}.png`, thumbnail: `${base}/images/t${n}.png`, title: `${q} ${n}` })) })
        }
        if (engine === 'google_news') {
          return send(200, { news_results: [1, 2].map((n) => ({ title: `${q}: industry update ${n}`, link: `https://news.example.test/${n}`, source: 'Example News', date: new Date().toISOString(), snippet: `A short summary about ${q}.` })) })
        }
        return send(200, { organic_results: [1, 2, 3].map((n) => ({ title: `Trend ${n} for ${q}`, snippet: `Why ${q} matters now (${n}).` })) })
      }
      if (path === '/newsapi/v2/everything') {
        state.news.requests.push({ provider: 'newsapi', q: url.searchParams.get('q') })
        return send(200, { status: 'ok', articles: [{ title: 'NewsAPI story', url: 'https://news.example.test/na1', description: 'desc', publishedAt: new Date().toISOString(), source: { name: 'NA' } }] })
      }
      if (path === '/gnews/api/v4/search') {
        state.news.requests.push({ provider: 'gnews', q: url.searchParams.get('q') })
        return send(200, { articles: [{ title: 'GNews story', url: 'https://news.example.test/gn1', description: 'desc', publishedAt: new Date().toISOString(), source: { name: 'GN' } }] })
      }
      if (path === '/newsdata/api/1/news') {
        state.news.requests.push({ provider: 'newsdata', q: url.searchParams.get('q') })
        return send(200, { status: 'success', results: [{ title: 'NewsData story', link: 'https://news.example.test/nd1', description: 'desc', pubDate: new Date().toISOString().replace('T', ' ').slice(0, 19), source_id: 'nd' }] })
      }

      // ---- image generation providers ------------------------------------------------------------------------------
      if (path === '/pixazo/getImage/v1/getSDXLImage' && req.method === 'POST') {
        state.images.generated += 1
        return send(200, { imageUrl: `${base}/images/pixazo-${state.images.generated}.png` })
      }
      if (path === '/seedance/api/v3/images/generations' && req.method === 'POST') {
        state.images.generated += 1
        return send(200, { data: [{ url: `${base}/images/seedance-${state.images.generated}.png` }] })
      }

      return send(404, { error: `fake upstream: no route ${req.method} ${path}` })
    } catch (e) {
      return send(500, { error: `fake upstream crashed: ${e?.message || e}` })
    }
  })
  return { server, state, resetState }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.FAKE_UPSTREAM_PORT || 9100)
  const { server } = createFakeUpstream()
  server.listen(port, '127.0.0.1', () => console.log(`[fake-upstream] listening on http://127.0.0.1:${port}`))
}
