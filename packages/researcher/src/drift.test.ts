/**
 * Drift guard for the duplicated researcher.
 *
 * The researcher exists twice: `packages/researcher` (generation-worker) and `worker/src/researcher` (main worker).
 * The two trees are only ever READ here (never imported for side effects beyond pure modules). The test fails when:
 *   - a shared module gains/loses an export on one side only,
 *   - a shared module's source diverges from its twin by anything other than the frozen, reviewed differences below,
 *   - identical inputs stop producing identical outputs (config normalisation, rss parsing, provider fetches, dedupe, trim).
 * When a failure is intentional, apply the same change to both trees (preferred) or update KNOWN_* below in the same commit.
 * `researcherParity.test.ts` next to this file covers dedupe/trim/window cases in more depth.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as pkgConfig from './config';
import * as pkgDedupe from './dedupe';
import * as pkgTrim from './trim';
import * as pkgTypes from './types';
import * as pkgRss from './providers/rss';
import * as pkgApis from './providers/newsApis';
import * as wConfig from '../../../worker/src/researcher/config';
import * as wDedupe from '../../../worker/src/researcher/dedupe';
import * as wTrim from '../../../worker/src/researcher/trim';
import * as wTypes from '../../../worker/src/researcher/types';
import * as wRss from '../../../worker/src/researcher/providers/rss';
import * as wApis from '../../../worker/src/researcher/providers/newsApis';

const here = path.dirname(fileURLToPath(import.meta.url));
const PKG = here;
const WORKER = path.resolve(here, '../../../worker/src/researcher');

const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

/** Names declared with `export` (function/const/class/interface/type/enum) plus `export { a, b }` lists. */
function exportedNames(src: string): string[] {
  const names = new Set<string>();
  for (const m of src.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class|interface|type|enum)\s+([A-Za-z0-9_$]+)/gm)) names.add(m[1]!);
  for (const m of src.matchAll(/^export\s+(?:type\s+)?\{([^}]*)\}/gm)) {
    for (const part of m[1]!.split(',')) {
      const n = part.trim().split(/\s+as\s+/).pop()!.trim();
      if (n) names.add(n);
    }
  }
  return [...names].sort();
}

/** Strip what legitimately differs between the trees: env type name/imports, unicode escapes, blank lines, trailing space. */
function normalize(src: string): string[] {
  return src
    .replace(/\\u2026/g, '…')
    .replace(/\bResearcherEnv\b/g, 'Env')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => l.trim() !== '' && !/^import\s.*\sfrom\s+'(\.\.?\/)+(env|index)'/.test(l.trim()))
    .filter((l) => !/^\s*\/\//.test(l));
}

/** Lines present on one side only (multiset difference), sorted. */
function lineDiff(a: string[], b: string[]): { onlyPkg: string[]; onlyWorker: string[] } {
  const count = (xs: string[]) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>());
  const ca = count(a);
  const cb = count(b);
  const sub = (x: Map<string, number>, y: Map<string, number>) => {
    const out: string[] = [];
    for (const [k, n] of x) for (let i = 0; i < n - (y.get(k) ?? 0); i++) out.push(k.trim());
    return out.sort();
  };
  return { onlyPkg: sub(ca, cb), onlyWorker: sub(cb, ca) };
}

/** Files that exist in both trees and must stay byte-for-byte equal after normalisation. */
const IDENTICAL_FILES = ['config.ts', 'dedupe.ts', 'trim.ts', 'types.ts', 'providers/rss.ts'];

/**
 * Reviewed divergences (frozen). `providers/newsApis.ts`: the package filters through `window.ts` (a date-only end is
 * inclusive of the whole day) while the main-worker copy still uses plain `Date.parse` (a date-only end means 00:00Z, so
 * same-day articles are dropped). Port `window.ts` into worker/src/researcher to close this, then empty this entry.
 */
const KNOWN_DIVERGENCE: Record<string, { onlyPkg: string[]; onlyWorker: string[] }> = {
  'providers/newsApis.ts': {
    onlyPkg: [
      'const endMs = windowEndMs(windowEnd);',
      'const endMs = windowEndMs(windowEnd);',
      'const endMs = windowEndMs(windowEnd);',
      "import { isInWindow as inWindow, windowEndMs, windowStartMs } from '../window';",
      'const startMs = windowStartMs(windowStart);',
      'const startMs = windowStartMs(windowStart);',
      'const startMs = windowStartMs(windowStart);',
    ].sort(),
    onlyWorker: [
      'const endMs = Date.parse(windowEnd);',
      'const endMs = Date.parse(windowEnd);',
      'const endMs = Date.parse(windowEnd);',
      'const startMs = Date.parse(windowStart);',
      'const startMs = Date.parse(windowStart);',
      'const startMs = Date.parse(windowStart);',
      'function inWindow(iso: string, startMs: number, endMs: number): boolean {',
      'const t = Date.parse(iso);',
      'if (Number.isNaN(t)) return true;',
      'return t >= startMs && t <= endMs;',
      '}',
    ].sort(),
  },
};

/** Files intentionally present in the package only (the worker tree must have no extra files). */
const PKG_ONLY = ['env.ts', 'index.ts', 'window.ts', 'researcherParity.test.ts', 'drift.test.ts'];

function listTs(root: string, rel = ''): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listTs(root, r));
    else if (e.name.endsWith('.ts')) out.push(r);
  }
  return out.sort();
}

describe('researcher drift: file layout', () => {
  it('has the same files in both trees apart from the documented one-sided ones', () => {
    const pkg = listTs(PKG);
    const worker = listTs(WORKER);
    const shared = pkg.filter((f) => worker.includes(f));
    for (const f of [...IDENTICAL_FILES, 'search.ts', 'providers/newsApis.ts']) expect(shared, `${f} must exist in both trees`).toContain(f);
    const onlyPkg = pkg.filter((f) => !worker.includes(f) && !f.endsWith('.test.ts'));
    const onlyWorker = worker.filter((f) => !pkg.includes(f));
    expect(onlyPkg.sort()).toEqual(PKG_ONLY.filter((f) => !f.endsWith('.test.ts')).sort());
    expect(onlyWorker).toEqual([]);
  });
});

describe('researcher drift: exports', () => {
  it.each([...IDENTICAL_FILES, 'providers/newsApis.ts'])('%s exports the same names in both trees', (file) => {
    expect(exportedNames(read(WORKER, file))).toEqual(exportedNames(read(PKG, file)));
  });

  it('search.ts: package exposes the pure runner, worker the persisting one (documented split)', () => {
    const pkg = exportedNames(read(PKG, 'search.ts'));
    const worker = exportedNames(read(WORKER, 'search.ts'));
    expect(pkg).toContain('runNewsResearch');
    expect(worker).toEqual(['searchNewsResearch']);
  });

  it('runtime export keys match for every shared module', () => {
    const pairs: Array<[string, object, object]> = [
      ['config', pkgConfig, wConfig],
      ['dedupe', pkgDedupe, wDedupe],
      ['trim', pkgTrim, wTrim],
      ['types', pkgTypes, wTypes],
      ['providers/rss', pkgRss, wRss],
      ['providers/newsApis', pkgApis, wApis],
    ];
    for (const [name, a, b] of pairs) expect(Object.keys(b).sort(), name).toEqual(Object.keys(a).sort());
  });
});

describe('researcher drift: source', () => {
  it.each(IDENTICAL_FILES)('%s is identical after normalisation', (file) => {
    expect(lineDiff(normalize(read(PKG, file)), normalize(read(WORKER, file)))).toEqual({ onlyPkg: [], onlyWorker: [] });
  });

  it('providers/newsApis.ts differs only by the frozen, reviewed window-handling divergence', () => {
    expect(lineDiff(normalize(read(PKG, 'providers/newsApis.ts')), normalize(read(WORKER, 'providers/newsApis.ts')))).toEqual(
      KNOWN_DIVERGENCE['providers/newsApis.ts'],
    );
  });

  it('both search.ts files call the same providers with the same warning prefixes where they overlap', () => {
    const calls = (src: string) => ['fetchRssFeed', 'fetchNewsApiEverything', 'fetchGNewsSearch', 'fetchNewsDataIo', 'fetchSerpApiGoogleNews', 'dedupeArticles', 'trimArticleSnippet'].filter((n) => new RegExp(`\\b${n}\\(`).test(src));
    expect(calls(read(WORKER, 'search.ts'))).toEqual(calls(read(PKG, 'search.ts')));
    for (const prefix of ['RSS ', 'NewsAPI: ', 'GNews: ']) {
      expect(read(PKG, 'search.ts')).toContain(prefix);
      expect(read(WORKER, 'search.ts')).toContain(prefix);
    }
  });
});

describe('researcher drift: behavior', () => {
  afterEach(() => vi.unstubAllGlobals());

  const configInputs: unknown[] = [
    null,
    'x',
    {},
    { enabled: true, apis: { newsapi: 1, gnews: '', serpapiNews: true }, rssFeeds: [{ id: ' a ', url: ' https://e.com/f ', label: ' L ', enabled: false }, { id: '', url: 'x' }, null, 5, { id: 'b', url: 'x'.repeat(3000) }] },
    { rssFeeds: Array.from({ length: 60 }, (_, i) => ({ id: `${i}`, url: `https://e.com/${i}` })) },
  ];

  it.each(configInputs.map((c, i) => [i, c] as const))('config normalisation case %i matches', (_i, input) => {
    expect(wConfig.normalizeNewsResearchStored(input)).toEqual(pkgConfig.normalizeNewsResearchStored(input));
  });

  it('collectEnabledRssUrls and key status match across env shapes', () => {
    const stored = pkgConfig.normalizeNewsResearchStored(configInputs[3]);
    for (const env of [{}, { RESEARCHER_RSS_FEEDS: 'https://a.com/x, https://b.com/y' }, { RESEARCHER_RSS_FEEDS: 'https://a.com/x\nhttps://a.com/x' }]) {
      expect(wConfig.collectEnabledRssUrls(stored, env as never)).toEqual(pkgConfig.collectEnabledRssUrls(stored, env));
    }
    for (const env of [{}, { NEWSAPI_KEY: 'k', GNEWS_API_KEY: 'g', NEWSDATA_API_KEY: 'n', SERPAPI_API_KEY: 's' }, { NEWSDATA_IO_KEY: 'n2' }]) {
      expect(wConfig.getNewsProviderKeyStatus(env as never)).toEqual(pkgConfig.getNewsProviderKeyStatus(env));
    }
  });

  const rss2 = `<?xml version="1.0"?><rss><channel><title>Chan</title>
    <item><title><![CDATA[Hello &amp; <b>World</b>]]></title><link>https://e.com/1</link><pubDate>Mon, 04 May 2026 10:00:00 GMT</pubDate><description>Desc <i>one</i></description></item>
    <item><title>No link</title></item>
    <item><title>Guid only</title><guid>https://e.com/guid</guid><pubDate>garbage</pubDate></item></channel></rss>`;
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>AF</title><entry><title>E1</title><link href="https://e.com/a1"/><updated>2026-05-04T10:00:00Z</updated><summary>S1</summary></entry></feed>`;

  it.each([['rss2', rss2], ['atom', atom]])('rss parsing matches (%s)', async (_n, xml) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'));
    try {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(xml, { status: 200 })));
      const a = await pkgRss.fetchRssFeed('https://e.com/feed', 'Label');
      const b = await wRss.fetchRssFeed('https://e.com/feed', 'Label');
      expect(b).toEqual(a);
      expect(a.length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rss HTTP errors match', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 503 })));
    await expect(pkgRss.fetchRssFeed('https://e.com/f', 'L')).rejects.toThrow('RSS HTTP 503');
    await expect(wRss.fetchRssFeed('https://e.com/f', 'L')).rejects.toThrow('RSS HTTP 503');
  });

  const newsApiBody = (publishedAt: string) => ({ articles: [{ title: 'T', url: 'https://e.com/n', description: 'D', publishedAt, source: { name: 'S' } }] });

  it('provider requests are built identically (url, params, headers) and results match for in-window articles', async () => {
    const seen: Array<{ pkg: string[]; worker: string[] }> = [];
    for (const [pkgFn, wFn, base, key] of [
      [pkgApis.fetchNewsApiEverything, wApis.fetchNewsApiEverything, 'NEWSAPI_BASE_URL', 'NEWSAPI_KEY'],
      [pkgApis.fetchGNewsSearch, wApis.fetchGNewsSearch, 'GNEWS_BASE_URL', 'GNEWS_API_KEY'],
      [pkgApis.fetchNewsDataIo, wApis.fetchNewsDataIo, 'NEWSDATA_BASE_URL', 'NEWSDATA_API_KEY'],
    ] as const) {
      const env = { [base]: 'http://fake.local/x/', [key]: 'K' } as never;
      const calls: string[][] = [[], []];
      let slot = 0;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, init?: RequestInit) => {
          calls[slot]!.push(String(url), JSON.stringify(init?.headers ?? {}));
          return new Response(JSON.stringify({ ...newsApiBody('2026-05-03T10:00:00Z'), results: [{ title: 'T', link: 'https://e.com/n', description: 'D', pubDate: '2026-05-03 10:00:00', source_id: 'S' }] }), { status: 200 });
        }),
      );
      slot = 0;
      const a = await (pkgFn as (...x: unknown[]) => Promise<unknown>)(env, 'topic', '2026-05-01', '2026-05-10');
      slot = 1;
      const b = await (wFn as (...x: unknown[]) => Promise<unknown>)(env, 'topic', '2026-05-01', '2026-05-10');
      expect(b).toEqual(a);
      expect(calls[1]).toEqual(calls[0]);
      seen.push({ pkg: calls[0]!, worker: calls[1]! });
    }
    expect(seen).toHaveLength(3);
  });

  it('KNOWN DIVERGENCE: a date-only window end is inclusive in the package but excludes same-day articles in the worker copy', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(newsApiBody('2026-05-10T15:00:00Z')), { status: 200 })));
    const env = { NEWSAPI_KEY: 'K' } as never;
    const a = await pkgApis.fetchNewsApiEverything(env, 'q', '2026-05-01', '2026-05-10');
    const b = await wApis.fetchNewsApiEverything(env, 'q', '2026-05-01', '2026-05-10');
    expect(a).toHaveLength(1);
    // When the worker copy is fixed this flips to length 1: delete this test and KNOWN_DIVERGENCE['providers/newsApis.ts'].
    expect(b).toHaveLength(0);
  });

  it('dedupe and trim produce identical output on a mixed batch', () => {
    const mk = (i: number, over: object = {}) => ({ title: `T ${i % 3}`, url: `https://www.e.com/${i % 4}/?utm_source=x`, source: 's', publishedAt: `2026-05-0${(i % 5) + 1}T10:00:00Z`, snippet: 'x'.repeat(i * 90), provider: 'rss' as const, ...over });
    const items = Array.from({ length: 30 }, (_, i) => mk(i));
    const a = pkgDedupe.dedupeArticles(items);
    const b = wDedupe.dedupeArticles(items);
    expect(b).toEqual(a);
    expect(wTrim.trimForPrompt(a.articles)).toEqual(pkgTrim.trimForPrompt(a.articles));
    expect(wTrim.trimArticleSnippet(items[29]!)).toEqual(pkgTrim.trimArticleSnippet(items[29]!));
  });
});
