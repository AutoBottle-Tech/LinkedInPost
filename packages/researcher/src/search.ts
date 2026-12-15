import { collectEnabledRssUrls, normalizeNewsResearchStored } from './config';
import { dedupeArticles } from './dedupe';
import { trimArticleSnippet, trimForPrompt } from './trim';
import { fetchRssFeed } from './providers/rss';
import {
  fetchGNewsSearch,
  fetchNewsApiEverything,
  fetchNewsDataIo,
  fetchSerpApiGoogleNews,
} from './providers/newsApis';
import { inWindow as inWindowIso } from './providers/newsApis';
import type { ResearcherEnv } from './env';
import type {
  NewsApiProviderId,
  NewsResearchSearchPayload,
  NewsResearchSearchResult,
  NewsResearchStored,
  ResearchArticle,
  ResearchArticleRef,
} from './types';

export type { ResearcherEnv };

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += limit) {
    const chunk = items.slice(i, i + limit);
    const part = await Promise.all(chunk.map(fn));
    out.push(...part);
  }
  return out;
}

/**
 * Run a news research search and return articles + metadata.
 * Does NOT persist to D1 — caller is responsible for storage.
 */
export async function runNewsResearch(
  env: ResearcherEnv,
  stored: NewsResearchStored,
  payload: NewsResearchSearchPayload,
): Promise<NewsResearchSearchResult> {
  const cfg = normalizeNewsResearchStored(stored);

  const query = [(payload as unknown as Record<string, unknown>).customQuery as string | undefined, payload.topic]
    .filter(Boolean)
    .join(' ')
    .trim() || 'news';
  const rssUrls = collectEnabledRssUrls(cfg, env);
  const warnings: string[] = [];
  const providersUsed = new Set<NewsApiProviderId>();
  const raw: ResearchArticle[] = [];

  const startMs = Date.parse(payload.windowStart);
  const endMs = Date.parse(payload.windowEnd);

  const inWindow = (a: ResearchArticle) => inWindowIso(a.publishedAt, startMs, endMs);

  // All providers run in parallel; one failing never loses the others. Warnings keep a stable order.
  type Task = { warnLabel: string; provider: NewsApiProviderId; run: () => Promise<ResearchArticle[]> };
  const tasks: Task[] = [];

  if (rssUrls.length > 0) {
    tasks.push({
      warnLabel: '',
      provider: 'rss',
      run: async () => {
        const settled = await mapLimit(rssUrls, 4, async (url) => {
          try {
            const items = await fetchRssFeed(url, url);
            providersUsed.add('rss');
            return { items: items.filter(inWindow), warn: '' };
          } catch (e) {
            return { items: [] as ResearchArticle[], warn: `RSS ${url.slice(0, 48)}\u2026: ${e instanceof Error ? e.message : 'failed'}` };
          }
        });
        const out: ResearchArticle[] = [];
        for (const r of settled) {
          out.push(...r.items);
          if (r.warn) warnings.push(r.warn);
        }
        return out;
      },
    });
  }
  if (cfg.apis.newsapi && String(env.NEWSAPI_KEY || '').trim()) {
    tasks.push({ warnLabel: 'NewsAPI', provider: 'newsapi', run: () => fetchNewsApiEverything(env, query, payload.windowStart, payload.windowEnd) });
  }
  if (cfg.apis.gnews && String(env.GNEWS_API_KEY || '').trim()) {
    tasks.push({ warnLabel: 'GNews', provider: 'gnews', run: () => fetchGNewsSearch(env, query, payload.windowStart, payload.windowEnd) });
  }
  if (cfg.apis.newsdata && String(env.NEWSDATA_API_KEY || env.NEWSDATA_IO_KEY || '').trim()) {
    tasks.push({ warnLabel: 'NewsData', provider: 'newsdata', run: () => fetchNewsDataIo(env, query, payload.windowStart, payload.windowEnd) });
  }
  if (cfg.apis.serpapiNews && String(env.SERPAPI_API_KEY || '').trim()) {
    tasks.push({
      warnLabel: 'SerpApi',
      provider: 'serpapi_news',
      run: async () => (await fetchSerpApiGoogleNews(env, query)).filter(inWindow),
    });
  }

  const results = await Promise.allSettled(tasks.map((t) => t.run()));
  results.forEach((r, i) => {
    const t = tasks[i];
    if (r.status === 'fulfilled') {
      raw.push(...r.value);
      providersUsed.add(t.provider);
    } else if (t.warnLabel) {
      warnings.push(`${t.warnLabel}: ${r.reason instanceof Error ? r.reason.message : 'failed'}`);
    }
  });

  const trimmed = raw.map(trimArticleSnippet);
  const { articles: deduped, removed } = dedupeArticles(trimmed);
  const ts = (a: ResearchArticle) => { const t = Date.parse(a.publishedAt); return Number.isNaN(t) ? 0 : t; };
  deduped.sort((a, b) => ts(b) - ts(a));

  return {
    articles: deduped.slice(0, 60),
    dedupedCount: removed,
    providersUsed: [...providersUsed],
    warnings,
  };
}

export { trimForPrompt };
export type { NewsResearchSearchPayload, NewsResearchSearchResult, NewsResearchStored, ResearchArticleRef };
