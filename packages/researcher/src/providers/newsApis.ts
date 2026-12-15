import type { ResearcherEnv } from '../env';
import type { ResearchArticle } from '../types';
import { fetchJsonWithRetry } from '../http';

export function inWindow(iso: string, startMs: number, endMs: number): boolean {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return true;
  // An unparseable window bound means "open on that side" rather than "drop everything".
  if (!Number.isNaN(startMs) && t < startMs) return false;
  if (!Number.isNaN(endMs) && t > endMs) return false;
  return true;
}

function toIso(raw: unknown): string {
  const t = Date.parse(String(raw || ''));
  return Number.isNaN(t) ? new Date().toISOString() : new Date(t).toISOString();
}

export async function fetchNewsApiEverything(
  env: ResearcherEnv,
  query: string,
  windowStart: string,
  windowEnd: string,
): Promise<ResearchArticle[]> {
  const key = String(env.NEWSAPI_KEY || '').trim();
  if (!key) return [];
  const from = windowStart.slice(0, 10);
  const to = windowEnd.slice(0, 10);
  const params = new URLSearchParams({
    apiKey: key,
    q: query || 'news',
    language: 'en',
    sortBy: 'publishedAt',
    from,
    to,
    pageSize: '20',
  });
  const data = await fetchJsonWithRetry<{ articles?: Array<{ title?: string; url?: string; description?: string; publishedAt?: string; source?: { name?: string } }> }>(`https://newsapi.org/v2/everything?${params}`, { label: 'NewsAPI', headers: { 'User-Agent': 'LinkedInPostBot/1.0' }, timeoutMs: 15000 });
  const startMs = Date.parse(windowStart);
  const endMs = Date.parse(windowEnd);
  const articles = data.articles || [];
  const out: ResearchArticle[] = [];
  for (const a of articles) {
    const title = String(a.title || '').trim();
    const url = String(a.url || '').trim();
    if (!title || !url) continue;
    const publishedAt = toIso(a.publishedAt);
    const row: ResearchArticle = {
      title,
      url,
      source: String(a.source?.name || 'NewsAPI'),
      publishedAt,
      snippet: String(a.description || '').trim(),
      provider: 'newsapi',
    };
    if (inWindow(row.publishedAt, startMs, endMs)) {
      out.push(row);
    }
  }
  return out;
}

export async function fetchGNewsSearch(
  env: ResearcherEnv,
  query: string,
  windowStart: string,
  windowEnd: string,
): Promise<ResearchArticle[]> {
  const token = String(env.GNEWS_API_KEY || '').trim();
  if (!token) return [];
  const from = windowStart.slice(0, 10);
  const to = windowEnd.slice(0, 10);
  const params = new URLSearchParams({
    token,
    q: query || 'news',
    lang: 'en',
    max: '20',
    from,
    to,
    in: 'title,description,content',
  });
  const data = await fetchJsonWithRetry<{ articles?: Array<{ title?: string; url?: string; description?: string; publishedAt?: string; source?: { name?: string } }> }>(`https://gnews.io/api/v4/search?${params}`, { label: 'GNews', timeoutMs: 15000 });
  const startMs = Date.parse(windowStart);
  const endMs = Date.parse(windowEnd);
  const articles = data.articles || [];
  const out: ResearchArticle[] = [];
  for (const a of articles) {
    const title = String(a.title || '').trim();
    const url = String(a.url || '').trim();
    if (!title || !url) continue;
    const publishedAt = toIso(a.publishedAt);
    const row: ResearchArticle = {
      title,
      url,
      source: String(a.source?.name || 'GNews'),
      publishedAt,
      snippet: String(a.description || '').trim(),
      provider: 'gnews',
    };
    if (inWindow(row.publishedAt, startMs, endMs)) {
      out.push(row);
    }
  }
  return out;
}

export async function fetchNewsDataIo(
  env: ResearcherEnv,
  query: string,
  windowStart: string,
  windowEnd: string,
): Promise<ResearchArticle[]> {
  const apikey = String(env.NEWSDATA_API_KEY || env.NEWSDATA_IO_KEY || '').trim();
  if (!apikey) return [];
  const from = windowStart.slice(0, 10);
  const to = windowEnd.slice(0, 10);
  const params = new URLSearchParams({
    apikey,
    q: query || 'news',
    language: 'en',
    from_date: from,
    to_date: to,
  });
  const data = await fetchJsonWithRetry<{ results?: Array<{ title?: string; link?: string; description?: string; pubDate?: string; source_id?: string }> }>(`https://newsdata.io/api/1/news?${params}`, { label: 'NewsData.io', timeoutMs: 15000 });
  const startMs = Date.parse(windowStart);
  const endMs = Date.parse(windowEnd);
  const results = data.results || [];
  const out: ResearchArticle[] = [];
  for (const a of results) {
    const title = String(a.title || '').trim();
    const url = String(a.link || '').trim();
    if (!title || !url) continue;
    const publishedAt = toIso(a.pubDate);
    const row: ResearchArticle = {
      title,
      url,
      source: String(a.source_id || 'NewsData.io'),
      publishedAt,
      snippet: String(a.description || '').trim(),
      provider: 'newsdata',
    };
    if (inWindow(row.publishedAt, startMs, endMs)) {
      out.push(row);
    }
  }
  return out;
}

interface SerpNewsResult {
  title?: string;
  link?: string;
  snippet?: string;
  source?: string;
  date?: string;
}

export async function fetchSerpApiGoogleNews(env: ResearcherEnv, query: string): Promise<ResearchArticle[]> {
  const apiKey = String(env.SERPAPI_API_KEY || '').trim();
  if (!apiKey) return [];
  const params = new URLSearchParams({
    api_key: apiKey,
    engine: 'google_news',
    q: query || 'news',
    hl: 'en',
    gl: 'us',
    num: '15',
  });
  const data = await fetchJsonWithRetry<{ news_results?: SerpNewsResult[]; error?: string }>(`https://serpapi.com/search.json?${params}`, { label: 'SerpApi News', timeoutMs: 20000 });
  if (data.error) {
    throw new Error(`SerpApi: ${data.error}`);
  }
  const news = data.news_results || [];
  const out: ResearchArticle[] = [];
  for (const n of news) {
    const title = String(n.title || '').trim();
    const url = String(n.link || '').trim();
    if (!title || !url) continue;
    const iso = toIso(n.date);
    out.push({
      title,
      url,
      source: String(n.source || 'Google News'),
      publishedAt: iso,
      snippet: String(n.snippet || '').trim(),
      provider: 'serpapi_news',
    });
  }
  return out;
}
