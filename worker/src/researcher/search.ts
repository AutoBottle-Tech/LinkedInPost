import type { Env } from '../index';
import { insertNewsSnapshotAndPrune } from '../persistence/pipeline-db/news';
import { buildServices } from '../services';
import { runNewsResearch } from '../../../packages/researcher/src/search';
import { normalizeNewsResearchStored } from './config';
import type { NewsResearchSearchPayload, NewsResearchSearchResult, NewsResearchStored } from './types';

function newsSnapshotMaxPerTopic(env: Env): number {
  const raw = String(env.NEWS_SNAPSHOT_MAX_PER_TOPIC ?? '').trim();
  const n = Number(raw);
  if (Number.isFinite(n) && n >= 1) {
    return Math.min(500, Math.floor(n));
  }
  return 10;
}

function parsePayload(payload: Record<string, unknown>): NewsResearchSearchPayload {
  const topicId = String(payload.topicId || '').trim();
  const topic = String(payload.topic || '').trim();
  const date = String(payload.date || '').trim();
  const windowStart = String(payload.windowStart || '').trim();
  const windowEnd = String(payload.windowEnd || '').trim();
  const customQuery = String(payload.customQuery || '').trim();
  if (!topicId) {
    throw new Error('topicId is required for news research.');
  }
  if (!topic || !date) {
    throw new Error('Topic and date are required for news research.');
  }
  if (!windowStart || !windowEnd) {
    throw new Error('News window start and end are required.');
  }
  if (Number.isNaN(Date.parse(windowStart)) || Number.isNaN(Date.parse(windowEnd))) {
    throw new Error('Invalid news window dates.');
  }
  return { topicId, topic, date, windowStart, windowEnd, customQuery: customQuery || undefined };
}

export async function searchNewsResearch(
  env: Env,
  stored: NewsResearchStored,
  payload: Record<string, unknown>,
  spreadsheetId: string,
): Promise<NewsResearchSearchResult> {
  const p = parsePayload(payload);
  const cfg = normalizeNewsResearchStored(stored);
  if (!cfg.enabled) {
    throw new Error('News research is disabled in Settings → News.');
  }

  // Fetching/dedupe/retry logic lives in packages/researcher (single source of truth).
  const { articles, dedupedCount, providersUsed, warnings } = await runNewsResearch(env, cfg, p);
  const deduped = articles;
  const removed = dedupedCount;
  const providersUsedSet = new Set(providersUsed);

  if (deduped.length === 0 && providersUsedSet.size === 0) {
    throw new Error(
      'No news sources are available. Enable APIs (with Worker secrets) or add RSS feeds in Settings → News.',
    );
  }

  try {
    const { pipeline } = buildServices(env);
    await pipeline.ensureWorkspace(spreadsheetId);
    await insertNewsSnapshotAndPrune(env.PIPELINE_DB, {
      spreadsheetId,
      topicId: p.topicId,
      fetchedAt: new Date().toISOString(),
      windowStart: p.windowStart,
      windowEnd: p.windowEnd,
      customQuery: p.customQuery || '',
      providersSummary: [...providersUsedSet].join(','),
      articlesJson: JSON.stringify(deduped.slice(0, 60)),
      dedupeRemoved: String(removed),
      maxPerTopic: newsSnapshotMaxPerTopic(env),
    });
  } catch (e) {
    warnings.push(`News snapshot: ${e instanceof Error ? e.message : 'failed'}`);
  }

  return {
    articles: deduped.slice(0, 60),
    dedupedCount: removed,
    providersUsed: [...providersUsed],
    warnings,
  };
}
