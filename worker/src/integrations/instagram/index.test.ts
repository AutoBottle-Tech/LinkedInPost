import { afterEach, describe, expect, it, vi } from 'vitest';
import { InstagramAuthError, publishInstagramPost } from './index';

type Call = { url: string; body: Record<string, unknown> | null };

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function setup(opts: { statusFor?: (id: string, n: number) => Record<string, unknown>; failChild?: number } = {}) {
  const calls: Call[] = [];
  const polls: Record<string, number> = {};
  let childCount = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'HEAD') {
        return new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': '1000' } });
      }
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        calls.push({ url, body });
        if (url.endsWith('/media_publish')) return json({ id: 'POST1' });
        if (body.is_carousel_item) {
          childCount += 1;
          if (opts.failChild === childCount) return json({ error: { message: 'bad', code: 100 } }, 400);
          return json({ id: `child-${(body.image_url as string).split('/').pop()}` });
        }
        return json({ id: body.media_type === 'CAROUSEL' ? 'PARENT' : 'SINGLE' });
      }
      const id = decodeURIComponent(url.split('?')[0]!.split('/').pop()!);
      polls[id] = (polls[id] || 0) + 1;
      return json(opts.statusFor ? opts.statusFor(id, polls[id]!) : { status_code: 'FINISHED' });
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const base = { accessToken: 't', instagramUserId: 'u1', caption: 'Hello world. More text #a #b' };

describe('publishInstagramPost', () => {
  it('publishes a single image with derived alt text', async () => {
    const calls = setup();
    const res = await publishInstagramPost({ ...base, imageUrl: 'https://x.test/a.jpg' });
    expect(res.postId).toBe('POST1');
    expect(calls[0]!.body).toMatchObject({ image_url: 'https://x.test/a.jpg', alt_text: 'Hello world.' });
  });

  it('uses per-slide alt texts for carousel children, falling back to the shared alt', async () => {
    const calls = setup();
    await publishInstagramPost({
      ...base,
      altText: 'shared',
      altTexts: ['one', '', 'three'],
      imageUrls: ['https://x.test/1.jpg', 'https://x.test/2.jpg', 'https://x.test/3.jpg'],
    });
    const children = calls.filter((c) => c.body?.is_carousel_item).sort((a, b) => String(a.body!.image_url).localeCompare(String(b.body!.image_url)));
    expect(children.map((c) => c.body!.alt_text)).toEqual(['one', 'shared', 'three']);
  });

  it('keeps carousel child order and passes alt_text', async () => {
    const calls = setup();
    await publishInstagramPost({ ...base, altText: 'custom', imageUrls: ['https://x.test/1.jpg', 'https://x.test/2.jpg', 'https://x.test/3.jpg'] });
    const parent = calls.find((c) => c.body?.media_type === 'CAROUSEL')!;
    expect(parent.body!.children).toBe('child-1.jpg,child-2.jpg,child-3.jpg');
    expect(calls.filter((c) => c.body?.is_carousel_item).every((c) => c.body!.alt_text === 'custom')).toBe(true);
  });

  it('surfaces a child container ERROR with the slide number', async () => {
    setup({ statusFor: (id) => (id === 'child-2.jpg' ? { status_code: 'ERROR' } : { status_code: 'FINISHED' }) });
    await expect(
      publishInstagramPost({ ...base, imageUrls: ['https://x.test/1.jpg', 'https://x.test/2.jpg'] }),
    ).rejects.toThrow(/Slide 2: Instagram could not process the media/);
  });

  it('throws when the container never finishes', async () => {
    vi.useFakeTimers();
    setup({ statusFor: () => ({ status_code: 'IN_PROGRESS' }) });
    const p = publishInstagramPost({ ...base, imageUrl: 'https://x.test/a.jpg' });
    const assertion = expect(p).rejects.toThrow('Instagram is still processing the media, retry shortly');
    await vi.advanceTimersByTimeAsync(40_000);
    await assertion;
  });

  it('enforces limits before any network call', async () => {
    const calls = setup();
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const eleven = Array.from({ length: 11 }, (_, i) => `https://x.test/${i}.jpg`);
    await expect(publishInstagramPost({ ...base, imageUrls: eleven })).rejects.toThrow('Instagram allows up to 10 images');
    await expect(publishInstagramPost({ ...base, imageUrls: [] })).rejects.toThrow('Add at least one image');
    await expect(publishInstagramPost({ ...base, caption: 'x'.repeat(2201), imageUrl: 'https://x.test/a.jpg' })).rejects.toThrow(/caption is too long/);
    const tags = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ');
    await expect(publishInstagramPost({ ...base, caption: tags, imageUrl: 'https://x.test/a.jpg' })).rejects.toThrow(/up to 30 hashtags/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it('rejects PNG slides early', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200, headers: { 'content-type': 'image/png' } })));
    await expect(
      publishInstagramPost({ ...base, imageUrls: ['https://x.test/1.jpg', 'https://x.test/2.png'] }),
    ).rejects.toThrow('Slide 1 is a PNG; Instagram needs JPEG');
  });

  it('maps Meta code 190 to InstagramAuthError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_u: unknown, init?: RequestInit) =>
        init?.method === 'HEAD' ? new Response(null, { status: 405 }) : json({ error: { message: 'x', code: 190 } }, 400),
      ),
    );
    await expect(publishInstagramPost({ ...base, imageUrl: 'https://x.test/a.jpg' })).rejects.toBeInstanceOf(InstagramAuthError);
  });
});
