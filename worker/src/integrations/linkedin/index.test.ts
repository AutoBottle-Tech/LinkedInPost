import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../media')>()),
  fetchImageAsset: vi.fn(async () => ({ bytes: new Uint8Array([1]), contentType: 'image/png' })),
}));

import {
  LinkedInAuthError,
  escapeLinkedInCommentary,
  initializeLinkedInDocumentUpload,
  publishLinkedInPost,
} from './index';
import { configureIntegrationBases } from '../config';

afterEach(() => {
  vi.unstubAllGlobals();
  configureIntegrationBases({});
});

describe('escapeLinkedInCommentary', () => {
  it('escapes reserved characters and keeps hashtags', () => {
    expect(escapeLinkedInCommentary('Hi (a) [b] {c} <d> @e | ~ _ * \\ #Tag')).toBe(
      'Hi \\(a\\) \\[b\\] \\{c\\} \\<d\\> \\@e \\| \\~ \\_ \\* \\\\ #Tag',
    );
  });
});

describe('publishLinkedInPost', () => {
  it('validates length and image count', async () => {
    const req = { accessToken: 't', personUrn: 'urn:li:person:1' };
    await expect(publishLinkedInPost({ ...req, text: 'x'.repeat(3001) })).rejects.toThrow(/3000 characters/);
    await expect(
      publishLinkedInPost({ ...req, text: 'ok', imageUrls: Array.from({ length: 21 }, (_, i) => `https://x/${i}.jpg`) }),
    ).rejects.toThrow(/1 to 20 images/);
  });

  it('throws LinkedInAuthError on 401 and escapes commentary', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ message: 'expired' }), { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(publishLinkedInPost({ accessToken: 't', personUrn: 'u', text: 'a_b' })).rejects.toBeInstanceOf(LinkedInAuthError);
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.commentary).toBe('a\\_b');
  });

  it('uses per-slide alt text for multi-image posts and falls back to derived text', async () => {
    let n = 0;
    const posts: Array<Record<string, any>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('registerUpload')) {
          n += 1;
          return new Response(
            JSON.stringify({ value: { asset: `urn:asset:${n}`, uploadMechanism: { 'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest': { uploadUrl: 'https://up.test/u' } } } }),
          );
        }
        if (url === 'https://up.test/u') return new Response('', { status: 201 });
        posts.push(JSON.parse(String(init!.body)));
        return new Response('{}', { headers: { 'x-restli-id': 'p1' } });
      }),
    );
    await publishLinkedInPost({
      accessToken: 't',
      personUrn: 'u',
      text: 'Hello world. More.',
      imageUrls: ['https://x/1.png', 'https://x/2.png'],
      altTexts: ['Slide one', ''],
    });
    const images = posts[0]!.content.multiImage.images;
    expect(images.map((i: { altText: string }) => i.altText)).toEqual(['Slide one', 'Hello world.']);
  });
});

describe('rest/posts migration', () => {
  it('posts a single image via rest/posts media with alt text (no ugcPosts)', async () => {
    const calls: Array<{ url: string; body?: Record<string, any> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        calls.push({ url, body });
        if (url.includes('registerUpload')) {
          return new Response(
            JSON.stringify({ value: { asset: 'urn:asset:1', uploadMechanism: { 'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest': { uploadUrl: 'https://up.test/u' } } } }),
          );
        }
        if (url === 'https://up.test/u') return new Response('', { status: 201 });
        return new Response('{}', { headers: { 'x-restli-id': 'urn:li:share:9' } });
      }),
    );
    const res = await publishLinkedInPost({ accessToken: 't', personUrn: 'u', text: 'Hello. Bye.', imageUrl: 'https://x/1.png', altTexts: ['A cat'] });
    expect(res.postId).toBe('urn:li:share:9');
    const post = calls.find((c) => c.url.endsWith('/rest/posts'))!;
    expect(post.body!.content).toEqual({ media: { id: 'urn:asset:1', altText: 'A cat' } });
    expect(calls.some((c) => c.url.includes('ugcPosts'))).toBe(false);
  });

  it('posts text-only without content', async () => {
    const f = vi.fn(async () => new Response('{}', { headers: { 'x-restli-id': 'p' } }));
    vi.stubGlobal('fetch', f);
    await publishLinkedInPost({ accessToken: 't', personUrn: 'u', text: 'plain' });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.linkedin.com/rest/posts');
    expect(JSON.parse(String(init.body)).content).toBeUndefined();
  });
});

describe('LinkedIn documents API', () => {
  it('initializes, uploads bytes and posts with the document urn', async () => {
    const calls: Array<{ url: string; method?: string; body?: unknown }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, method: init?.method, body: init?.body });
        if (url === 'https://docs.test/deck.pdf') return new Response(new Uint8Array([37, 80, 68, 70]), { headers: { 'content-type': 'application/pdf' } });
        if (url.includes('rest/documents?action=initializeUpload')) {
          return new Response(JSON.stringify({ value: { uploadUrl: 'https://up.test/doc', document: 'urn:li:document:D1' } }));
        }
        if (url === 'https://up.test/doc') return new Response('', { status: 201 });
        return new Response('{}', { headers: { 'x-restli-id': 'urn:li:share:77' } });
      }),
    );
    const res = await publishLinkedInPost({
      accessToken: 't',
      personUrn: 'urn:li:person:1',
      text: 'My deck',
      documentUrl: 'https://docs.test/deck.pdf',
      documentTitle: 'Deck',
    });
    expect(res.postId).toBe('urn:li:share:77');
    expect(calls.map((c) => c.url)).toEqual([
      'https://docs.test/deck.pdf',
      'https://api.linkedin.com/rest/documents?action=initializeUpload',
      'https://up.test/doc',
      'https://api.linkedin.com/rest/posts',
    ]);
    expect(JSON.parse(String(calls[1]!.body))).toEqual({ initializeUploadRequest: { owner: 'urn:li:person:1' } });
    expect(calls[2]!.method).toBe('PUT');
    expect(JSON.parse(String(calls[3]!.body)).content).toEqual({ media: { title: 'Deck', id: 'urn:li:document:D1' } });
  });

  it('maps 401 on initialize to LinkedInAuthError and honours LINKEDIN_API_BASE', async () => {
    configureIntegrationBases({ LINKEDIN_API_BASE: 'http://mock.local/api.linkedin.com/' });
    const f = vi.fn(async () => new Response('{}', { status: 401 }));
    vi.stubGlobal('fetch', f);
    await expect(initializeLinkedInDocumentUpload('t', 'u')).rejects.toBeInstanceOf(LinkedInAuthError);
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe('http://mock.local/api.linkedin.com/rest/documents?action=initializeUpload');
  });

  it('rejects a non-PDF document url', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { headers: { 'content-type': 'text/html' } })));
    await expect(
      publishLinkedInPost({ accessToken: 't', personUrn: 'u', text: 'x', documentUrl: 'https://files.example.com/y' }),
    ).rejects.toThrow(/did not return a PDF/);
  });
});
