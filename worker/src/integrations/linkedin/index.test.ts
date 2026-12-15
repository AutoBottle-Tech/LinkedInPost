import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../media', () => ({
  fetchImageAsset: vi.fn(async () => ({ bytes: new Uint8Array([1]), contentType: 'image/png' })),
}));

import { LinkedInAuthError, escapeLinkedInCommentary, publishLinkedInPost } from './index';

afterEach(() => vi.unstubAllGlobals());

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
    expect(body.specificContent['com.linkedin.ugc.ShareContent'].shareCommentary.text).toBe('a\\_b');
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
