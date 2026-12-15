#!/usr/bin/env node
/**
 * In-memory stand-in for the Cloudflare Worker RPC API (POST {action,idToken,payload}) used by the e2e smoke test.
 * Covers the create -> variants -> approve -> publish loop; unknown actions answer ok:true with `{}` and are logged.
 *   node frontend/scripts/mock-worker.mjs            # listens on :8787 (MOCK_WORKER_PORT to override)
 */
import http from 'node:http'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const ROW_KEYS = ['topic', 'date', 'status', 'variant1', 'variant2', 'variant3', 'variant4', 'imageLink1', 'imageLink2', 'imageLink3', 'imageLink4',
  'selectedText', 'selectedImageId', 'selectedImageUrlsJson', 'postTime', 'emailTo', 'emailCc', 'emailBcc', 'emailSubject', 'topicGenerationRules', 'generationTemplateId']
const GEMINI = [{ value: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash', provider: 'gemini' }]
const GOOD = (n, topic) => `${topic}: lesson ${n} most teams miss\n\nHere is the practical takeaway for variant ${n}.\n\nWhat would you add?`

/**
 * @param {{ validToken?: string }} [opts]  when set, any request whose idToken differs gets the real worker's 401 UNAUTHORIZED
 */
export function createMockWorker({ validToken } = {}) {
  const rows = []
  const calls = []
  /** Mutable server-side user state (the real worker keeps `onboarding_completed` on the users row). */
  const state = { onboardingCompleted: true }
  const unknownActions = new Set()
  /**
   * Fault injection for the negative e2e cases: `faults[action] = { status, body }` makes that action answer with exactly
   * that HTTP status/JSON body (e.g. a 409 REAUTH_REQUIRED on publishContent) until `clearFaults()`. Matches the shapes
   * the real worker produces (`{ ok:false, error, code }`).
   */
  const faults = {}
  const clearFaults = () => { for (const k of Object.keys(faults)) delete faults[k] }
  /** Insert a ready-made row (optionally already drafted/approved) without going through the UI. */
  const seed = (topic, { status = 'Pending', variants = [] } = {}) => {
    const r = newRow(topic, new Date().toISOString().slice(0, 10))
    variants.forEach((v, i) => { r[`variant${i + 1}`] = v })
    r.status = status
    if (status === 'Approved') r.selectedText = variants[0] || ''
    rows.push(r)
    return r
  }
  const newRow = (topic, date) => ({
    rowIndex: rows.length + 2, sourceSheet: 'Topics', topicId: randomUUID(), ...Object.fromEntries(ROW_KEYS.map((k) => [k, ''])), topic, date, status: 'Pending',
  })
  const find = (p) => rows.find((r) => r.topicId === p?.row?.topicId || r.topicId === p?.topicId)

  const handlers = {
    bootstrap: () => ({
      email: 'dev-bypass@local.invalid', isAdmin: true, onboardingCompleted: state.onboardingCompleted, integrations: [],
      config: { spreadsheetId: '', googleModel: 'gemini-2.0-flash', allowedGoogleModels: ['gemini-2.0-flash'], defaultChannel: 'linkedin', hasLinkedInAccessToken: true, hasGenerationWorker: true, linkedinAuthAvailable: true, linkedinPersonUrn: 'urn:li:person:TEST' },
    }),
    getRows: () => rows,
    completeOnboarding: () => { state.onboardingCompleted = true; return { success: true } },
    callGenerationWorker: (p) => ({
      runId: 'mock-run', primaryPatternId: 'week-in-review', variants: [1, 2, 3, 4].map((n) => ({ id: `g${n}`, text: GOOD(n, p?.topic || 'Topic') })),
      warnings: [], imageCandidates: [], perVariantImageCandidates: [],
    }),
    addTopic: (p) => { const r = newRow(String(p.topic || '').trim(), p.date || new Date().toISOString().slice(0, 10)); rows.push(r); return r },
    listPostTemplates: () => [{ id: 'tpl-1', name: 'Thought leadership', rules: 'Open with a strong hook.' }],
    listLlmModels: (p) => (p.provider === 'gemini' ? GEMINI : []),
    getGoogleModels: () => GEMINI,
    getLlmProviderCatalog: () => ({ providers: [{ id: 'gemini', name: 'Gemini', models: GEMINI }], staticFallbacks: { gemini: GEMINI, grok: [], openrouter: [] } }),
    getSpreadsheetStatus: () => ({ accessible: false, title: '' }),
    getUsageSummaryByRange: () => [],
    getUsageSummary: () => [],
    getGenerationRulesHistory: () => ({ versions: [], current: '' }),
    generateVariantsPreview: (p) => ({
      scope: 'whole-post', model: 'gemini-2.0-flash', llmProvider: 'gemini', selection: null,
      variants: [1, 2, 3, 4].map((n) => ({ id: `v${n}`, label: `Variant ${n}`, replacementText: GOOD(n, p.row?.topic || 'Topic'), fullText: GOOD(n, p.row?.topic || 'Topic'),
        review: { status: n === 4 ? 'flag' : 'pass', issues: n === 4 ? [{ code: 'hook_too_long', severity: 'info', message: 'Hook is long' }] : [] }, warnings: [] })),
    }),
    saveDraftVariants: (p) => { const r = find(p); if (!r) throw new Error('Row not found'); (p.variants || []).forEach((v, i) => { r[`variant${i + 1}`] = v }); r.status = 'Drafted'; if (p.previewSelection) Object.assign(r, p.previewSelection); return r },
    updateRowStatus: (p) => { const r = find(p); if (!r) throw new Error('Row not found'); Object.assign(r, { status: p.status, selectedText: p.selectedText || '', selectedImageId: p.selectedImageId || '', postTime: p.postTime || '' }); return { success: true } },
    publishContent: (p) => { const r = find(p); if (!r) throw new Error('Row not found'); r.status = 'Published'; r.publishedAt = new Date().toISOString(); return { success: true, channel: p.channel || 'linkedin', recipientId: null, messageId: 'urn:li:share:mock', deliveryMode: 'sent', mediaMode: 'text' } },
    deleteRow: (p) => { const i = rows.findIndex((r) => r.topicId === p?.row?.topicId); if (i >= 0) rows.splice(i, 1); return { success: true } },
  }

  const server = http.createServer((req, res) => {
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end() }
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      const send = (status, body) => { res.writeHead(status, { ...CORS, 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
      try {
        const { action, payload = {}, idToken } = JSON.parse(raw || '{}')
        calls.push({ action, payload })
        if (validToken && idToken !== validToken) return send(401, { ok: false, error: 'Invalid or expired Google token', code: 'UNAUTHORIZED' })
        if (faults[action]) return send(faults[action].status ?? 500, faults[action].body ?? { ok: false, error: 'Injected fault', code: 'INJECTED' })
        if (!handlers[action]) { unknownActions.add(action); return send(200, { ok: true, data: {} }) }
        send(200, { ok: true, data: handlers[action](payload) ?? {} })
      } catch (e) { send(400, { ok: false, error: e.message, code: 'MOCK_ERROR' }) }
    })
  })
  return { server, rows, calls, unknownActions, faults, clearFaults, seed, state }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.MOCK_WORKER_PORT || 8787)
  createMockWorker().server.listen(port, () => console.log(`[mock-worker] listening on http://localhost:${port}`))
}
