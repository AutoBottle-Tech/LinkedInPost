import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureIntegrationBases, integrationBase } from './config';
import { sendGmailTestMessage } from './gmail';
import { publishInstagramPost } from './instagram';
import { publishLinkedInPost } from './linkedin';
import { sendTelegramMessage } from './telegram';
import { sendWhatsAppMessage } from './whatsapp';

// Runs scripts/mock-channels.mjs and points every integration at it through the env base URLs.
const PORT = 18799 + Math.floor(Math.random() * 500);
const MOCK = `http://localhost:${PORT}`;
let child;

async function mockLog() {
  return (await fetch(`${MOCK}/__log`)).json();
}

beforeAll(async () => {
  child = spawn('node', [path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../scripts/mock-channels.mjs'), String(PORT)], {
    env: { ...process.env, MOCK_WA_WINDOW_CLOSED: '1' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i += 1) {
    try {
      if ((await fetch(`${MOCK}/__health`)).ok) break;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  configureIntegrationBases({
    INSTAGRAM_GRAPH_BASE: `${MOCK}/graph.instagram.com`,
    LINKEDIN_API_BASE: `${MOCK}/api.linkedin.com`,
    TELEGRAM_API_BASE: `${MOCK}/api.telegram.org`,
    WHATSAPP_GRAPH_BASE: `${MOCK}/graph.facebook.com`,
    GMAIL_API_BASE: `${MOCK}/gmail.googleapis.com`,
    GOOGLE_OAUTH_BASE: `${MOCK}/oauth2.googleapis.com`,
    GOOGLE_API_BASE: `${MOCK}/www.googleapis.com`,
    INSTAGRAM_OAUTH_BASE: `${MOCK}/api.instagram.com`,
    LINKEDIN_OAUTH_BASE: `${MOCK}/www.linkedin.com`,
    META_GRAPH_BASE: `${MOCK}/graph.facebook.com`,
  });
}, 15000);

afterAll(() => {
  configureIntegrationBases({});
  child?.kill();
});

describe('integrations against mock-channels', () => {
  it('telegram text send', async () => {
    const r = await sendTelegramMessage({ botToken: '1:abc', chatId: '-1001', text: 'hello' });
    expect(r.messageId).toBeTruthy();
  });

  it('whatsapp falls back to the template when the window is closed', async () => {
    const r = await sendWhatsAppMessage({
      accessToken: 't', phoneNumberId: '123', to: '491700000', text: 'hi',
      template: { name: 'post_alert', bodyParams: ['hi'] },
    });
    expect(r.messageId).toMatch(/^wamid_/);
    const wa = (await mockLog()).filter((l) => l.path.endsWith('/messages'));
    expect(wa.map((l) => l.status)).toEqual([400, 200]);
  });

  it('linkedin document post (fetches a PDF, init, upload, post)', async () => {
    const r = await publishLinkedInPost({
      accessToken: 't', personUrn: 'urn:li:person:1', text: 'deck',
      documentUrl: `${MOCK}/pdf/deck.pdf`, documentTitle: 'Deck',
    });
    expect(r.postId).toMatch(/urn:li:share:/);
    const log = await mockLog();
    const post = log.filter((l) => l.path === '/rest/posts').pop();
    expect(JSON.parse(post.body).content.media.id).toMatch(/^urn:li:document:/);
  });

  it('gmail send goes through GMAIL_API_BASE', async () => {
    const r = await sendGmailTestMessage({ accessToken: 't', to: 'someone@example.com' });
    expect(r.messageId).toMatch(/^gmail_/);
  });

  it('OAuth token/userinfo hosts resolve through the env bases and are served by the mock', async () => {
    const google = await (await fetch(`${integrationBase('GOOGLE_OAUTH_BASE')}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code: 'c' }) })).json();
    expect(google.access_token).toBe('mock-gmail-token');
    const info = await (await fetch(`${integrationBase('GOOGLE_API_BASE')}/oauth2/v3/userinfo`)).json();
    expect(info.email).toContain('@');
    const li = await (await fetch(`${integrationBase('LINKEDIN_OAUTH_BASE')}/oauth/v2/accessToken`, { method: 'POST' })).json();
    expect(li.access_token).toBe('mock-li-token');
    const ig = await (await fetch(`${integrationBase('INSTAGRAM_OAUTH_BASE')}/oauth/access_token`, { method: 'POST' })).json();
    expect(ig.access_token).toBe('mock-ig-short-token');
    const meta = await (await fetch(`${integrationBase('META_GRAPH_BASE')}/v22.0/oauth/access_token?code=c`)).json();
    expect(meta.access_token).toBe('mock-ig-token');
  });

  it('instagram single image publish', async () => {
    const r = await publishInstagramPost({
      accessToken: 't', instagramUserId: '1784', caption: 'cap', imageUrl: `${MOCK}/img/a.jpg`,
    });
    expect(r.postId).toMatch(/^igpost_/);
  }, 20000);
});
