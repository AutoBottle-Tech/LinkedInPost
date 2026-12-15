/**
 * The researcher exists twice: `packages/researcher` (used by generation-worker) and `worker/src/researcher`
 * (used by the main worker). Run identical cases against both so drift is detected immediately.
 */
import { describe, expect, it } from 'vitest';
import * as pkgDedupe from './dedupe';
import * as workerDedupe from '../../../worker/src/researcher/dedupe';
import * as pkgTrim from './trim';
import * as workerTrim from '../../../worker/src/researcher/trim';
import { MAX_SNIPPET_CHARS, MAX_TOTAL_RESEARCH_CHARS } from './types';
import { MAX_SNIPPET_CHARS as W_SNIP, MAX_TOTAL_RESEARCH_CHARS as W_TOTAL } from '../../../worker/src/researcher/types';
import { isInWindow, sortTimeMs, windowEndMs, windowStartMs } from './window';

type Article = Parameters<typeof pkgDedupe.dedupeArticles>[0][number];

const art = (over: Partial<Article>): Article => ({
  title: 'Title',
  url: 'https://example.com/a',
  source: 'src',
  publishedAt: '2026-05-01T10:00:00Z',
  snippet: 'snippet',
  provider: 'rss',
  ...over,
});

const impls = [
  ['packages/researcher', pkgDedupe, pkgTrim],
  ['worker/src/researcher', workerDedupe, workerTrim],
] as const;

describe('constants stay in sync', () => {
  it('has identical limits', () => {
    expect(W_SNIP).toBe(MAX_SNIPPET_CHARS);
    expect(W_TOTAL).toBe(MAX_TOTAL_RESEARCH_CHARS);
  });
});

describe.each(impls)('%s dedupe', (_name, dedupe) => {
  it('canonicalizes urls (tracking params, www, hash, trailing slash)', () => {
    expect(dedupe.canonicalizeUrl('https://WWW.Example.com/a/?utm_source=x&id=1&fbclid=z#frag')).toBe('https://example.com/a?id=1');
    expect(dedupe.canonicalizeUrl('https://example.com')).toBe('https://example.com/');
    expect(dedupe.canonicalizeUrl('  ')).toBe('');
    expect(dedupe.canonicalizeUrl('Not A URL')).toBe('not a url');
  });

  it('normalizes titles', () => {
    expect(dedupe.normalizeTitle('  Hello,   WORLD! é ')).toBe('hello world é');
  });

  it('dedupes by canonical url and by title+day', () => {
    const items = [
      art({}),
      art({ url: 'https://www.example.com/a/?utm_campaign=q', title: 'Different' }),
      art({ url: 'https://other.com/b', title: 'Title!', publishedAt: '2026-05-01T23:00:00Z' }),
      art({ url: 'https://other.com/c', title: 'Title', publishedAt: '2026-05-02T00:30:00Z' }),
      art({ url: '', title: '', publishedAt: 'bad' }),
    ];
    const { articles, removed } = dedupe.dedupeArticles(items);
    expect(removed).toBe(2);
    expect(articles.map((a) => a.url)).toEqual(['https://example.com/a', 'https://other.com/c', '']);
  });
});

describe.each(impls)('%s trim', (_name, _d, trim) => {
  it('clips titles and snippets with an ellipsis and collapses whitespace', () => {
    const a = trim.trimArticleSnippet(art({ title: 'x'.repeat(300), snippet: `a   b\n\n${'y'.repeat(600)}` }));
    expect(a.title).toHaveLength(200);
    expect(a.title.endsWith('…')).toBe(true);
    expect(a.snippet).toHaveLength(MAX_SNIPPET_CHARS);
    expect(a.snippet.startsWith('a b ')).toBe(true);
  });

  it('stops adding articles once the prompt budget is used and drops empty publishedAt', () => {
    const many = Array.from({ length: 60 }, (_, i) => art({ title: `T${i}`, url: `https://e.com/${i}`, snippet: 's'.repeat(400), publishedAt: i === 0 ? '' : '2026-05-01' }));
    const refs = trim.trimForPrompt(many);
    expect(refs.length).toBeGreaterThan(5);
    expect(refs.length).toBeLessThan(60);
    expect(refs[0]!.publishedAt).toBeUndefined();
    const used = refs.reduce((n, r) => n + `${r.title}\n${r.snippet}\n${r.url}\n`.length, 0);
    expect(used).toBeLessThanOrEqual(MAX_TOTAL_RESEARCH_CHARS);
  });
});

describe('window helpers (packages/researcher)', () => {
  it('treats a date-only end as inclusive of that whole day', () => {
    expect(windowStartMs('2026-05-01')).toBe(Date.parse('2026-05-01T00:00:00Z'));
    expect(windowEndMs('2026-05-10')).toBe(Date.parse('2026-05-10T23:59:59.999Z'));
    expect(windowEndMs('2026-05-10T12:00:00Z')).toBe(Date.parse('2026-05-10T12:00:00Z'));
  });

  it('keeps unparsable dates and filters by range', () => {
    const s = windowStartMs('2026-05-01');
    const e = windowEndMs('2026-05-10');
    expect(isInWindow('garbage', s, e)).toBe(true);
    expect(isInWindow('2026-04-30T23:59:59Z', s, e)).toBe(false);
    expect(isInWindow('2026-05-10T23:00:00Z', s, e)).toBe(true);
    expect(isInWindow('2026-05-11T00:00:00Z', s, e)).toBe(false);
    expect(isInWindow('2030-01-01', NaN, NaN)).toBe(true);
    expect(sortTimeMs('garbage')).toBe(0);
  });
});
