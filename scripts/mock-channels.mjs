#!/usr/bin/env node
// Local mock of LinkedIn, Instagram/Facebook Graph, Telegram Bot API and Gemini for UI QA.
// Usage: node scripts/mock-channels.mjs [port]   (default 8799, MOCK_PORT env also works)
// Routing: first path segment is the original host, e.g. /api.linkedin.com/rest/posts.
// Failure injection: header or query `x-mock-fail: 1`, or env MOCK_FAIL=linkedin,instagram,telegram,llm,gmail
import http from 'node:http';

const PORT = Number(process.argv[2] || process.env.MOCK_PORT || 8799);
const FAIL = new Set(String(process.env.MOCK_FAIL || '').split(',').map((s) => s.trim()).filter(Boolean));
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
// Smallest valid-looking JPEG (1x1); served for /img/*.jpg so Instagram's JPEG-only check passes.
const JPG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64',
);
let seq = 1000;
const nextId = (p) => `${p}_${++seq}`;
const log = [];

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}
const MINI_PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 10 10]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  res.writeHead(status, { 'content-type': isBuf ? (body === MINI_PDF ? 'application/pdf' : body === JPG ? 'image/jpeg' : 'image/png') : 'application/json', ...headers });
  res.end(isBuf ? body : JSON.stringify(body));
}

function llmReply(prompt) {
  const topic = (prompt.match(/topic[:"]\s*([^\n"]{3,80})/i) || [])[1] || 'your topic';
  if (/content calendar/i.test(prompt) && /"items"/.test(prompt)) {
    const days = Number((prompt.match(/Days:\s*(\d+)/) || [])[1] || 3);
    const channels = ((prompt.match(/Allowed channels:\s*([^\n(]+)/) || [])[1] || 'linkedin').split(',').map((c) => c.trim()).filter(Boolean);
    const angles = ['story', 'lesson', 'myth-bust', 'how-to', 'behind-the-scenes', 'question', 'recap'];
    return JSON.stringify({ items: Array.from({ length: days }, (_, i) => ({ title: `Mock day ${i + 1}: ${topic}`, angle: angles[i % angles.length], channel: channels[i % channels.length], dayOffset: i })) });
  }
  if (/"variants"/.test(prompt)) {
    return JSON.stringify({
      variants: [1, 2, 3, 4].map((n) => `Mock variant ${n} about ${topic}.\n\nA hook, two useful lines, and a closing question?\n\n#mock #qa`),
    });
  }
  return JSON.stringify({ result: `Mock LLM result about ${topic}.` });
}

function route(host, path, url, method, headers, bodyBuf) {
  if (host === 'img' && /\.jpe?g$/i.test(path)) return [200, JPG];
  let json = null;
  try { json = JSON.parse(bodyBuf.toString('utf8')); } catch { /* not json */ }
  const fail = headers['x-mock-fail'] === '1' || url.searchParams.get('x-mock-fail') === '1';
  const failFor = (name) => fail || FAIL.has(name);

  if (host === 'img') return [200, PNG];
  if (host === 'pdf') return [200, MINI_PDF];

  if (host.endsWith('linkedin.com')) {
    if (failFor('linkedin')) return [401, { message: 'Mock: invalid access token', status: 401 }];
    if (path === '/v2/userinfo') return [200, { sub: 'mock-user', name: 'Mock User' }];
    if (path === '/v2/me') return [200, { id: 'mock-user', localizedFirstName: 'Mock', localizedLastName: 'User' }];
    if (path === '/oauth/v2/accessToken') return [200, { access_token: 'mock-li-token', expires_in: 5184000, refresh_token: 'mock-li-refresh' }];
    if (path === '/rest/documents') {
      const id = nextId('mockdoc');
      return [200, { value: { uploadUrl: `http://localhost:${PORT}/upload.linkedin.mock/${id}`, document: `urn:li:document:${id}`, uploadUrlExpiresAt: Date.now() + 3600e3 } }];
    }
    if (path === '/v2/assets') {
      const id = nextId('mockasset');
      return [200, { value: {
        asset: `urn:li:digitalmediaAsset:${id}`,
        uploadMechanism: { 'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest': { uploadUrl: `http://localhost:${PORT}/upload.linkedin.mock/${id}` } },
      } }];
    }
    if (path === '/rest/posts' || path === '/v2/ugcPosts') {
      const id = `urn:li:share:${nextId('mock')}`;
      return [201, { id }, { 'x-restli-id': id }];
    }
  }
  if (host === 'upload.linkedin.mock') return [201, {}];
  if (host === 'gmail.googleapis.com') {
    if (failFor('gmail')) return [401, { error: { code: 401, message: 'Mock: invalid Gmail credentials' } }];
    return [200, { id: nextId('gmail'), threadId: nextId('thread'), labelIds: ['SENT'] }];
  }
  // Google OAuth (Gmail connect): token exchange/refresh and userinfo.
  if (host === 'oauth2.googleapis.com' && path === '/token') {
    if (failFor('gmail')) return [400, { error: 'invalid_grant', error_description: 'Mock: bad code' }];
    return [200, { access_token: 'mock-gmail-token', refresh_token: 'mock-gmail-refresh', expires_in: 3600, token_type: 'Bearer' }];
  }
  if (host === 'www.googleapis.com' && path === '/oauth2/v3/userinfo') return [200, { email: 'mock.sender@example.com', sub: 'mock-google-sub' }];
  // Instagram Business Login short-lived token exchange (long-lived + /me are served by the graph.instagram.com block).
  if (host === 'api.instagram.com' && path === '/oauth/access_token') {
    if (failFor('instagram')) return [400, { error_type: 'OAuthException', error_message: 'Mock: invalid code' }];
    return [200, { access_token: 'mock-ig-short-token', user_id: '17841400000000000' }];
  }

  if (host === 'graph.instagram.com' || host === 'graph.facebook.com') {
    if (failFor('instagram')) return [400, { error: { message: 'Mock: Invalid OAuth access token.', type: 'OAuthException', code: 190 } }];
    if (/\/access_token$|\/refresh_access_token$/.test(path)) return [200, { access_token: 'mock-ig-token', token_type: 'bearer', expires_in: 5184000 }];
    if (/\/me$/.test(path)) return [200, { user_id: '17841400000000000', username: 'mock_ig', id: '17841400000000000' }];
    if (/\/messages$/.test(path)) {
      // Simulate a closed 24h window: MOCK_WA_WINDOW_CLOSED=1 rejects every non-template message with 131047.
      if (process.env.MOCK_WA_WINDOW_CLOSED === '1' && json?.type !== 'template') {
        return [400, { error: { message: 'Re-engagement message', type: 'OAuthException', code: 131047 } }];
      }
      return [200, { messaging_product: 'whatsapp', messages: [{ id: nextId('wamid') }] }];
    }
    if (/\/messages$/.test(path)) return [200, { messaging_product: 'whatsapp', messages: [{ id: nextId('wamid') }] }];
    if (/\/media_publish$/.test(path)) return [200, { id: nextId('igpost') }];
    if (/\/media$/.test(path)) return [200, { id: nextId('igcontainer') }];
    if (/\/v[\d.]+\/[^/]+$/.test(path)) return [200, { id: path.split('/').pop(), status_code: 'FINISHED' }]; // container status poll
  }

  if (host === 'api.telegram.org') {
    if (failFor('telegram')) return [400, { ok: false, error_code: 400, description: 'Bad Request: chat not found' }];
    const m = path.split('/').pop();
    if (m === 'getChat') return [200, { ok: true, result: { id: -1001, type: 'channel', title: 'Mock Channel' } }];
    if (m === 'sendMediaGroup') return [200, { ok: true, result: [{ message_id: ++seq }, { message_id: ++seq }] }];
    return [200, { ok: true, result: { message_id: ++seq, chat: { id: -1001 } } }];
  }

  if (host === 'generativelanguage.googleapis.com') {
    if (failFor('llm')) return [500, { error: { message: 'Mock LLM failure' } }];
    if (/\/models$/.test(path)) return [200, { models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] }];
    if (/:generateContent$/.test(path)) {
      const prompt = (json?.contents ?? []).flatMap((c) => c.parts ?? []).map((p) => p.text ?? '').join('\n')
        + String(json?.systemInstruction?.parts?.[0]?.text ?? '');
      return [200, { candidates: [{ content: { role: 'model', parts: [{ text: llmReply(prompt) }] }, finishReason: 'STOP' }] }];
    }
  }

  return [404, { error: `mock: no route for ${method} ${host}${path}` }];
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const segs = url.pathname.split('/').filter(Boolean);
  if (url.pathname === '/__log') return send(res, 200, log.slice(-200));
  if (url.pathname === '/__reset') { log.length = 0; return send(res, 200, { ok: true }); }
  if (url.pathname === '/__health') return send(res, 200, { ok: true });
  const host = (segs.shift() || '').toLowerCase();
  const path = '/' + segs.join('/');
  const body = await readBody(req);
  const [status, payload, headers] = route(host, path, url, req.method, req.headers, body);
  log.push({ t: new Date().toISOString(), method: req.method, host, path, status, body: body.length && body.length < 4000 && !/multipart/.test(req.headers['content-type'] || '') ? body.toString('utf8') : undefined });
  console.log(`${req.method} ${host}${path} -> ${status}`);
  send(res, status, payload, headers);
}).listen(PORT, 'localhost', () => console.log(`mock-channels listening on http://localhost:${PORT}`));
