import type { GenWorkerGenerateResponse, ImageCandidate, VariantReview } from '../services/backendApi';

/**
 * Client-side persistence for generation output that has no sheet/D1 column yet
 * (per-variant review verdict, pattern rationale, image candidates, warnings).
 * Stored per topic in localStorage and matched back to a variant by slot + text so edited or
 * regenerated variants never show stale metadata.
 */
const STORAGE_PREFIX = 'lip.generationMeta.v1.';
const CHANGE_EVENT = 'lip:generation-meta-changed';

export interface StoredVariantMeta {
  /** Sheet variant slot (0-3). */
  slot: number;
  /** Trimmed variant text at generation time; used to detect stale metadata. */
  text: string;
  review?: VariantReview;
  /** Image candidates that have a usable url. */
  images: Array<{ id: string; url: string; visualBrief?: string; score?: number }>;
}

export interface StoredGenerationMeta {
  topicId: string;
  runId?: string;
  patternId?: string;
  patternName?: string;
  patternRationale?: string;
  runnerUpPatternId?: string;
  warnings: string[];
  reviewVerdict?: string;
  reviewSummary?: string;
  /** Raw `ContentReviewReport` JSON from an optional content review run. */
  contentReviewJson?: string;
  /** True when variants came from a preview (quick change / 4 variants) and are not yet saved. */
  unsavedPreview?: boolean;
  savedAt: number;
  variants: StoredVariantMeta[];
}

function key(topicId: string): string {
  return `${STORAGE_PREFIX}${topicId.trim()}`;
}

export function usableImageCandidates(list: ImageCandidate[] | undefined): ImageCandidate[] {
  return (Array.isArray(list) ? list : []).filter((c) => typeof c?.url === 'string' && c.url.trim().length > 0);
}

/** Builds storable metadata from a generation worker response (every new field is optional). */
export function buildGenerationMeta(
  topicId: string,
  response: GenWorkerGenerateResponse,
  patternName?: string | null,
): StoredGenerationMeta {
  const variants = Array.isArray(response.variants) ? response.variants : [];
  const perVariant = Array.isArray(response.perVariantImageCandidates) ? response.perVariantImageCandidates : [];
  const shared = usableImageCandidates(response.imageCandidates);

  return {
    topicId,
    runId: response.runId,
    patternId: response.primaryPatternId,
    patternName: patternName ?? undefined,
    patternRationale: response.patternRationale,
    runnerUpPatternId: response.runnerUpPatternId,
    warnings: Array.isArray(response.warnings) ? response.warnings.filter((w) => typeof w === 'string' && w.trim()) : [],
    reviewVerdict: response.review?.verdict,
    reviewSummary: response.review?.summary,
    savedAt: Date.now(),
    variants: variants.map((v, slot) => {
      const own = usableImageCandidates(perVariant.find((p) => p.variantIndex === (v.index ?? slot))?.candidates);
      const sharedForVariant = shared.filter((c) => c.variantIndex === undefined || c.variantIndex === (v.index ?? slot));
      const merged = [...own, ...sharedForVariant.filter((c) => !own.some((o) => o.id === c.id))];
      return {
        slot,
        text: (v.text ?? '').trim(),
        review: v.review,
        images: merged.map((c) => ({ id: c.id, url: c.url as string, visualBrief: c.visualBrief, score: c.score })),
      };
    }),
  };
}

export function readGenerationMeta(topicId: string): StoredGenerationMeta | null {
  if (!topicId.trim()) return null;
  try {
    const raw = localStorage.getItem(key(topicId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredGenerationMeta;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.variants)) return null;
    return { ...parsed, warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [] };
  } catch {
    return null;
  }
}

export function writeGenerationMeta(meta: StoredGenerationMeta): void {
  try {
    localStorage.setItem(key(meta.topicId), JSON.stringify(meta));
  } catch {
    /* private mode / quota: metadata is a progressive enhancement */
  }
  try {
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { topicId: meta.topicId } }));
  } catch {
    /* ignore */
  }
}

export function patchGenerationMeta(topicId: string, patch: Partial<StoredGenerationMeta>): void {
  const current = readGenerationMeta(topicId) ?? {
    topicId,
    warnings: [],
    savedAt: Date.now(),
    variants: [],
  };
  writeGenerationMeta({ ...current, ...patch, topicId });
}

export function clearGenerationMeta(topicId: string): void {
  try {
    localStorage.removeItem(key(topicId));
  } catch {
    /* ignore */
  }
}

export function subscribeGenerationMeta(listener: (topicId: string) => void): () => void {
  const handler = (e: Event) => listener(((e as CustomEvent).detail?.topicId as string) ?? '');
  const storageHandler = (e: StorageEvent) => {
    if (e.key?.startsWith(STORAGE_PREFIX)) listener(e.key.slice(STORAGE_PREFIX.length));
  };
  window.addEventListener(CHANGE_EVENT, handler);
  window.addEventListener('storage', storageHandler);
  return () => {
    window.removeEventListener(CHANGE_EVENT, handler);
    window.removeEventListener('storage', storageHandler);
  };
}

/** Returns the metadata for a variant slot only when its text still matches the row's slot text. */
export function variantMetaForSlot(
  meta: StoredGenerationMeta | null,
  slot: number,
  currentText: string,
): StoredVariantMeta | null {
  if (!meta) return null;
  const hit = meta.variants.find((v) => v.slot === slot);
  if (!hit) return null;
  return hit.text === currentText.trim() ? hit : null;
}

const snapshotCache = new Map<string, { raw: string | null; parsed: StoredGenerationMeta | null }>();

/** Referentially stable snapshot (for `useSyncExternalStore`): re-parses only when the stored JSON changes. */
export function getGenerationMetaSnapshot(topicId: string): StoredGenerationMeta | null {
  const id = topicId.trim();
  if (!id) return null;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key(id));
  } catch {
    raw = null;
  }
  const cached = snapshotCache.get(id);
  if (cached && cached.raw === raw) return cached.parsed;
  const parsed = raw ? readGenerationMeta(id) : null;
  snapshotCache.set(id, { raw, parsed });
  return parsed;
}
