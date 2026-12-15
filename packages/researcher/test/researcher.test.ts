import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalizeUrl, dedupeArticles } from '../src/dedupe';
import { collectEnabledRssUrls, normalizeNewsResearchStored } from '../src/config';
import { fetchRssFeed, decodeEntities } from '../src/providers/rss';
import { fetchNewsApiEverything, fetchNewsDataIo, inWindow } from '../src/providers/newsApis';
import { runNewsResearch } from '../src/search';
import { trimForPrompt } from '../src/trim';
import { httpTuning, MAX_RSS_BYTES } from '../src/http';
import { beforeEach } from 'vitest';
import type { ResearchArticle } from '../src/types';

const art = (o: Partial<ResearchArticle>): ResearchArticle => ({
  title: 't', url: 'https://a.com/x', source: 's', publishedAt: '2026-01-02T10:00:00Z', snippet: '', provider: 'rss', ...o,
});

function stubFetch(map: (url: string) => { status?: number; body: string }) {
  vi.stubGlobal('fetch', vi.fn(async (u: string) => {
    const r = map(String(u));
    return new Response(r.body, { status: r.status ?? 200 });
  }));
}
beforeEach(() => { httpTuning.baseDelayMs = 0; httpTuning.maxDelayMs = 0; });
afterEach(() => vi.unstubAllGlobals());

describe('dedupe', () => {
  it('canonicalizes tracking params, www, trailing slash, hash', () => {
    expect(canonicalizeUrl('https://www.A.com/p/?utm_source=x&id=1#frag')).toBe('https://a.com/p?id=1');
  });
  it('dedupes by url and by title+day', () => {
    const { articles, removed } = dedupeArticles([
      art({ url: 'https://a.com/x?utm_medium=z' }),
      art({ url: 'https://www.a.com/x/' }),
      art({ url: 'https://b.com/y', title: 'Hello, World!' }),
      art({ url: 'https://c.com/z', title: 'hello world' }),
    ]);
    expect(articles).toHaveLength(2);
    expect(removed).toBe(2);
  });
});

describe('config', () => {
  it('normalizes garbage', () => {
    expect(normalizeNewsResearchStored(null).rssFeeds).toEqual([]);
    const n = normalizeNewsResearchStored({ enabled: true, rssFeeds: [{ id: '1', url: 'https://x.com/f' }, { id: '', url: 'u' }] });
    expect(n.rssFeeds).toHaveLength(1);
    expect(n.rssFeeds[0].enabled).toBe(true);
  });
  it('rejects non-http feed urls and merges env', () => {
    const stored = normalizeNewsResearchStored({ rssFeeds: [{ id: '1', url: 'file:///etc/passwd' }, { id: '2', url: 'https://x.com/f' }] });
    const urls = collectEnabledRssUrls(stored, { RESEARCHER_RSS_FEEDS: '["https://y.com/f","javascript:1"]' });
    expect(urls).toEqual(['https://x.com/f', 'https://y.com/f']);
  });
});

describe('rss', () => {
  it('decodes entities and encoded markup', () => {
    expect(decodeEntities('a &amp; b &#8217; &#x41;')).toBe('a & b ’ A');
  });
  it('parses RSS2 with entity-encoded description', async () => {
    stubFetch(() => ({ body: `<rss><channel><title>Feed</title><item><title>A &amp; B</title><link>https://x.com/1</link><pubDate>Fri, 02 Jan 2026 10:00:00 GMT</pubDate><description>&lt;p&gt;Hi &amp;amp; bye&lt;/p&gt;</description></item></channel></rss>` }));
    const [a] = await fetchRssFeed('https://x.com/f', 'f');
    expect(a.title).toBe('A & B');
    expect(a.snippet).toBe('Hi & bye');
    expect(a.source).toBe('Feed');
    expect(a.publishedAt).toBe('2026-01-02T10:00:00.000Z');
  });
  it('parses Atom with single-quoted xmlns and prefers alternate link', async () => {
    stubFetch(() => ({ body: `<?xml version="1.0"?><feed xmlns='http://www.w3.org/2005/Atom'><title>AF</title><entry><title>T</title><link rel="self" href="https://x.com/self"/><link href="https://x.com/alt" rel="alternate"/><published>2026-01-02T00:00:00Z</published><updated>2026-02-01T00:00:00Z</updated></entry></feed>` }));
    const [a] = await fetchRssFeed('https://x.com/f', 'f');
    expect(a.url).toBe('https://x.com/alt');
    expect(a.publishedAt).toBe('2026-01-02T00:00:00.000Z');
  });
  it('throws on HTTP error', async () => {
    stubFetch(() => ({ status: 500, body: 'x' }));
    await expect(fetchRssFeed('https://x.com/f', 'f')).rejects.toThrow('RSS HTTP 500');
  });
});

describe('news apis', () => {
  it('inWindow treats invalid bounds as open', () => {
    expect(inWindow('2026-01-02T00:00:00Z', NaN, NaN)).toBe(true);
    expect(inWindow('2026-01-02T00:00:00Z', Date.parse('2026-02-01'), NaN)).toBe(false);
  });
  it('NewsAPI normalizes dates and throws on error', async () => {
    stubFetch(() => ({ body: JSON.stringify({ articles: [{ title: 'T', url: 'https://n.com/1', publishedAt: 'garbage' }, { title: '', url: 'u' }] }) }));
    const out = await fetchNewsApiEverything({ NEWSAPI_KEY: 'k' }, 'q', '2020-01-01T00:00:00Z', '2099-01-01T00:00:00Z');
    expect(out).toHaveLength(1);
    expect(Number.isNaN(Date.parse(out[0].publishedAt))).toBe(false);
    stubFetch(() => ({ status: 429, body: 'slow down' }));
    await expect(fetchNewsApiEverything({ NEWSAPI_KEY: 'k' }, 'q', '2020-01-01', '2021-01-01')).rejects.toThrow('NewsAPI 429');
  });
  it('NewsData accepts NEWSDATA_IO_KEY alias', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ results: [] })));
    vi.stubGlobal('fetch', f);
    await fetchNewsDataIo({ NEWSDATA_IO_KEY: 'k' }, 'q', '2020-01-01', '2021-01-01');
    expect(f).toHaveBeenCalled();
  });
});

describe('runNewsResearch', () => {
  const payload = { topicId: '1', topic: 'ai', date: '2026-01-02', windowStart: '2026-01-01T00:00:00Z', windowEnd: '2026-01-03T00:00:00Z' };
  it('collects, filters window, dedupes, and warns on failing feeds without throwing', async () => {
    stubFetch((u) => u.includes('bad')
      ? { status: 503, body: '' }
      : { body: `<rss><channel><title>F</title><item><title>In</title><link>https://x.com/in</link><pubDate>Fri, 02 Jan 2026 10:00:00 GMT</pubDate></item><item><title>Old</title><link>https://x.com/old</link><pubDate>Mon, 01 Jan 2024 10:00:00 GMT</pubDate></item></channel></rss>` });
    const stored = normalizeNewsResearchStored({ rssFeeds: [{ id: 'a', url: 'https://good.com/f' }, { id: 'b', url: 'https://bad.com/f' }] });
    const r = await runNewsResearch({}, stored, payload);
    expect(r.articles.map((a) => a.title)).toEqual(['In']);
    expect(r.warnings).toHaveLength(1);
    expect(r.providersUsed).toEqual(['rss']);
  });
  it('does not drop everything when window dates are invalid', async () => {
    stubFetch(() => ({ body: `<rss><channel><title>F</title><item><title>In</title><link>https://x.com/in</link><pubDate>Fri, 02 Jan 2026 10:00:00 GMT</pubDate></item></channel></rss>` }));
    const stored = normalizeNewsResearchStored({ rssFeeds: [{ id: 'a', url: 'https://good.com/f' }] });
    const r = await runNewsResearch({}, stored, { ...payload, windowStart: 'bad', windowEnd: '' });
    expect(r.articles).toHaveLength(1);
  });
});

describe('trim', () => {
  it('caps total prompt chars', () => {
    const many = Array.from({ length: 100 }, (_, i) => art({ url: `https://x.com/${i}`, snippet: 'y'.repeat(600) }));
    const refs = trimForPrompt(many);
    expect(refs.length).toBeGreaterThan(0);
    expect(refs.length).toBeLessThan(100);
  });
});

describe('retry, timeout and caps', () => {
  const rss = `<rss><channel><title>F</title><item><title>In</title><link>https://x.com/in</link><pubDate>Fri, 02 Jan 2026 10:00:00 GMT</pubDate></item></channel></rss>`;

  it('retries 503 then succeeds (RSS)', async () => {
    let n = 0;
    const f = vi.fn(async () => (++n < 3 ? new Response('', { status: 503 }) : new Response(rss)));
    vi.stubGlobal('fetch', f);
    const out = await fetchRssFeed('https://x.com/f', 'f');
    expect(out).toHaveLength(1);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('gives up after 3 tries on persistent 500', async () => {
    const f = vi.fn(async () => new Response('', { status: 500 }));
    vi.stubGlobal('fetch', f);
    await expect(fetchRssFeed('https://x.com/f', 'f')).rejects.toThrow('RSS HTTP 500');
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('does not retry 404 or 401', async () => {
    const f = vi.fn(async () => new Response('nope', { status: 401 }));
    vi.stubGlobal('fetch', f);
    await expect(fetchNewsApiEverything({ NEWSAPI_KEY: 'k' }, 'q', '2020-01-01', '2021-01-01')).rejects.toThrow('NewsAPI 401');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('retries network errors and honours Retry-After on 429', async () => {
    let n = 0;
    const f = vi.fn(async () => {
      n++;
      if (n === 1) throw new TypeError('fetch failed');
      if (n === 2) return new Response('', { status: 429, headers: { 'retry-after': '0' } });
      return new Response(JSON.stringify({ articles: [{ title: 'T', url: 'https://n.com/1', publishedAt: '2026-01-02T00:00:00Z' }] }));
    });
    vi.stubGlobal('fetch', f);
    const out = await fetchNewsApiEverything({ NEWSAPI_KEY: 'k' }, 'q', '2020-01-01T00:00:00Z', '2099-01-01T00:00:00Z');
    expect(out).toHaveLength(1);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('passes an abort signal (per-request timeout)', async () => {
    const f = vi.fn(async (_u: string, init?: RequestInit) => {
      expect(init?.signal).toBeDefined();
      return new Response(rss);
    });
    vi.stubGlobal('fetch', f);
    await fetchRssFeed('https://x.com/f', 'f');
  });

  it('caps RSS response size', async () => {
    const huge = `<rss><channel><title>F</title><item><title>In</title><link>https://x.com/in</link></item>${'<!-- pad -->'.repeat(Math.ceil(MAX_RSS_BYTES / 8))}<item><title>Late</title><link>https://x.com/late</link></item></channel></rss>`;
    stubFetch(() => ({ body: huge }));
    const out = await fetchRssFeed('https://x.com/f', 'f');
    expect(out.map((a) => a.title)).toEqual(['In']);
  });

  it('runs providers in parallel and keeps results + warnings when one fails', async () => {
    stubFetch((u) => {
      if (u.includes('newsapi.org')) return { status: 400, body: 'bad key' };
      if (u.includes('gnews.io')) return { body: JSON.stringify({ articles: [{ title: 'G', url: 'https://g.com/1', publishedAt: '2026-01-02T00:00:00Z' }] }) };
      return { body: rss };
    });
    const stored = normalizeNewsResearchStored({ rssFeeds: [{ id: 'a', url: 'https://good.com/f' }], apis: { newsapi: true, gnews: true } });
    const r = await runNewsResearch(
      { NEWSAPI_KEY: 'k', GNEWS_API_KEY: 'k' },
      stored,
      { topicId: '1', topic: 'ai', date: '2026-01-02', windowStart: '2026-01-01T00:00:00Z', windowEnd: '2026-01-03T00:00:00Z' },
    );
    expect(r.articles.map((a) => a.title).sort()).toEqual(['G', 'In']);
    expect(r.providersUsed.sort()).toEqual(['gnews', 'rss']);
    expect(r.warnings).toEqual([expect.stringContaining('NewsAPI: NewsAPI 400')]);
  });
});
