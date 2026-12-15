import { afterEach, describe, expect, it, vi } from 'vitest';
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
});
