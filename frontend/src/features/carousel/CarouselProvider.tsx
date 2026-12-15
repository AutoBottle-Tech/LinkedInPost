import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CarouselContext, type CarouselSyncStatus, type PostFormat } from './carouselContext';
import type { CarouselAspect, Slide } from './slideModel';
import { useReviewFlow } from '../review/context/useReviewFlow';
import { createPlanSyncer } from './planSync';
import { altByUrlFromRow } from '@/services/selectedImageUrls';
import { parsePlansJson, pickWorkingEntry, plansSignature, plansWithSlides, slidesFromEntry } from './carouselPersistence';

interface Persisted { format: PostFormat; slides: Slide[]; aspect: CarouselAspect; themeId: string }

const SAVE_DEBOUNCE_MS = 1200;

function load(key: string): Persisted | null {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Persisted) : null;
  } catch {
    return null;
  }
}

/**
 * Holds carousel builder state for one topic.
 * Source of truth is the topic row (`carouselPlansJson`, saved via the worker's `saveCarouselPlans`, debounced) so slides
 * survive reloads and other devices. sessionStorage keeps the latest local copy (incl. shape/theme) as a fallback and
 * wins on hydrate because it can hold edits that were not synced yet.
 */
export function CarouselProvider({ topicKey, children }: { topicKey: string; children: ReactNode }) {
  const { sheetRow, deliveryChannel, onSaveCarouselPlans, setImageAltByUrl } = useReviewFlow();
  const storageKey = `carousel-builder:${topicKey}`;
  // Plans as stored on the row when the editor opened (other variants' plans are preserved on save).
  const [serverPlans] = useState(() => parsePlansJson(sheetRow.carouselPlansJson));
  const [initial] = useState<Persisted | null>(() => {
    const local = load(storageKey);
    if (local) return local;
    const entry = pickWorkingEntry(serverPlans);
    const slides = slidesFromEntry(entry);
    return slides.length > 0 ? { format: 'carousel', slides, aspect: '1:1', themeId: 'violet' } : null;
  });
  const [format, setFormat] = useState<PostFormat>(initial?.format ?? 'single');
  const [slides, setSlidesState] = useState<Slide[]>(initial?.slides ?? []);
  const [aspect, setAspect] = useState<CarouselAspect>(initial?.aspect ?? '1:1');
  const [themeId, setThemeId] = useState(initial?.themeId ?? 'violet');
  const [activeIndex, setActiveIndexRaw] = useState(0);
  const [appliedSig, setAppliedSig] = useState('');
  const [syncStatus, setSyncStatus] = useState<CarouselSyncStatus>('idle');

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ format, slides, aspect, themeId }));
    } catch {
      /* storage unavailable */
    }
  }, [storageKey, format, slides, aspect, themeId]);

  // Debounced sync to the topic row (see planSync.ts); flushed on unmount so the last edits are not lost.
  const saveRef = useRef(onSaveCarouselPlans);
  useEffect(() => {
    saveRef.current = onSaveCarouselPlans;
  }, [onSaveCarouselPlans]);
  const [basePlans, setBasePlans] = useState(serverPlans);
  const desired = useMemo(() => {
    if (format === 'single') return [];
    if (slides.length === 0) return null; // nothing to persist yet
    return plansWithSlides(basePlans, slides, deliveryChannel);
  }, [format, slides, deliveryChannel, basePlans]);
  const desiredSig = desired ? plansSignature(desired) : null;
  const [syncer] = useState(() =>
    createPlanSyncer({
      getSave: () => saveRef.current,
      delayMs: SAVE_DEBOUNCE_MS,
      initialSig: plansSignature(serverPlans),
      onStatus: setSyncStatus,
      onSaved: setBasePlans,
    }),
  );

  useEffect(() => {
    syncer.schedule(desired, desiredSig);
  }, [syncer, desired, desiredSig]);

  useEffect(() => () => void syncer.flush(), [syncer]);

  // Restore per-slide alt text saved on the row (`imageAltTextsJson`) so publish paths and previews have it after a reload.
  useEffect(() => {
    const fromRow = altByUrlFromRow(sheetRow);
    if (Object.keys(fromRow).length > 0) setImageAltByUrl((prev) => ({ ...fromRow, ...prev }));
    // Hydrate once per opened row.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetRow.topicId]);

  const setSlides = useCallback((u: Slide[] | ((p: Slide[]) => Slide[])) => setSlidesState(u), []);
  const setActiveIndex = useCallback((i: number) => setActiveIndexRaw(Math.max(0, i)), []);
  const safeActive = Math.min(activeIndex, Math.max(0, slides.length - 1));

  const value = useMemo(
    () => ({ format, setFormat, slides, setSlides, aspect, setAspect, themeId, setThemeId, activeIndex: safeActive, setActiveIndex, syncStatus, appliedSig, setAppliedSig }),
    [format, slides, setSlides, aspect, themeId, safeActive, setActiveIndex, syncStatus, appliedSig],
  );
  return <CarouselContext.Provider value={value}>{children}</CarouselContext.Provider>;
}
