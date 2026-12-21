import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureIntegrationBases } from './config';
import { configureImageFetch } from './media';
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
  // The image/document SSRF guard is https + public hosts only; the local mock is http://localhost (ALLOW_LOCAL_IMAGE_URLS).
  configureImageFetch({ allowLocalUrls: true });
  configureIntegrationBases({
    INSTAGRAM_GRAPH_BASE: `${MOCK}/graph.instagram.com`,
    LINKEDIN_API_BASE: `${MOCK}/api.linkedin.com`,
    TELEGRAM_API_BASE: `${MOCK}/api.telegram.org`,
    WHATSAPP_GRAPH_BASE: `${MOCK}/graph.facebook.com`,
  });
}, 15000);

afterAll(() => {
  configureImageFetch({});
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

  it('instagram single image publish', async () => {
    const r = await publishInstagramPost({
      accessToken: 't', instagramUserId: '1784', caption: 'cap', imageUrl: `${MOCK}/img/a.jpg`,
    });
    expect(r.postId).toMatch(/^igpost_/);
  }, 20000);
});
