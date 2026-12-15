import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CarouselContext, type CarouselSyncStatus, type PostFormat } from './carouselContext';
import type { CarouselAspect, Slide } from './slideModel';
import { useReviewFlow } from '../review/context/useReviewFlow';
import { createPlanSyncer } from './planSync';
import { altByUrlFromRow } from '@/services/selectedImageUrls';
import { BackendApi } from '@/services/backendApi';
import { readStoredIdToken } from '@/services/authToken';
import { parsePlansJson, pickWorkingEntry, plansSignature, plansWithSlides, slidesFromEntry, styleFromEntry } from './carouselPersistence';
import { applySlidesToPost, needsAutoAttach, type ApplySlidesResult } from './applySlides';
import { carouselSignature } from './carouselContext';
import { renderSlideToBlob, SLIDE_THEMES } from './renderSlide';
import { fileStem, saveLinkedInDocument, slidesToPdfBlob } from './carouselExport';

interface Persisted { format: PostFormat; slides: Slide[]; aspect: CarouselAspect; themeId: string }

const SAVE_DEBOUNCE_MS = 1200;

const api = new BackendApi();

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
  const { sheetRow, deliveryChannel, onSaveCarouselPlans, setImageAltByUrl, selectedImageUrls, setSelectedImageUrls, handleUploadImageOption, prePublishRef } = useReviewFlow();
  const storageKey = `carousel-builder:${topicKey}`;
  // Plans as stored on the row when the editor opened (other variants' plans are preserved on save).
  const [serverPlans] = useState(() => parsePlansJson(sheetRow.carouselPlansJson));
  const [initial] = useState<Persisted | null>(() => {
    const local = load(storageKey);
    if (local) return local;
    const entry = pickWorkingEntry(serverPlans);
    const slides = slidesFromEntry(entry);
    const style = styleFromEntry(entry);
    return slides.length > 0 ? { format: 'carousel', slides, aspect: style?.aspect ?? '1:1', themeId: style?.themeId ?? 'violet' } : null;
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
    return plansWithSlides(basePlans, slides, deliveryChannel, undefined, { aspect, theme: themeId });
  }, [format, slides, deliveryChannel, basePlans, aspect, themeId]);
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


  // Latest values for the publish-time hook (registered once, reads refs so it never goes stale).
  const live = useRef({ format, slides, aspect, themeId, appliedSig, deliveryChannel, selectedImageUrls, sheetRow, handleUploadImageOption });
  useEffect(() => {
    live.current = { format, slides, aspect, themeId, appliedSig, deliveryChannel, selectedImageUrls, sheetRow, handleUploadImageOption };
  });
  const savedDocumentUrl = useRef(sheetRow.documentUrl ?? '');

  /**
   * Renders the slides, uploads them, selects them as post images and saves alt text. For LinkedIn also uploads a PDF
   * and persists it (`saveDocument`) so queued / scheduled publish post it as a native document. Rolls back on failure.
   */
  const applyNow = useCallback(async (onProgress?: (done: number, total: number) => void): Promise<ApplySlidesResult> => {
    const cur = live.current;
    const theme = SLIDE_THEMES.find((t) => t.id === cur.themeId) ?? SLIDE_THEMES[0];
    const sig = carouselSignature(cur.slides, cur.aspect, cur.themeId);
    const token = readStoredIdToken();
    const topicId = cur.sheetRow.topicId;
    const result = await applySlidesToPost({
      slides: cur.slides,
      previousUrls: cur.selectedImageUrls,
      deps: {
        render: (slide, i, total) => renderSlideToBlob(slide, i, total, { aspect: cur.aspect, theme }),
        upload: (file) => cur.handleUploadImageOption(file),
        setSelectedImageUrls,
        saveAltTexts: token && topicId ? async (alts) => void (await api.saveImageAltTexts(token, topicId, alts)) : undefined,
        onProgress,
      },
    });
    setImageAltByUrl((prev) => ({ ...prev, ...result.altByUrl }));
    if (cur.deliveryChannel === 'linkedin' && token && topicId) {
      try {
        const title = (cur.slides[0]?.headline || cur.sheetRow.topic || 'Carousel').trim();
        const pdf = await slidesToPdfBlob(result.blobs, title);
        const saved = await saveLinkedInDocument({ api, idToken: token, topicId, pdf, title });
        savedDocumentUrl.current = saved.documentUrl;
      } catch (error) {
        // Images still publish; only the native document is missing.
        console.warn('[carousel] could not save the LinkedIn document', fileStem(cur.sheetRow.topic), error);
      }
    }
    setAppliedSig(sig);
    return result;
  }, [setSelectedImageUrls, setImageAltByUrl]);

  useEffect(() => {
    prePublishRef.current = async (onProgress) => {
      const cur = live.current;
      const token = readStoredIdToken();
      // Back on a single post: drop a previously saved LinkedIn document so it is not posted instead of the text/images.
      if (cur.format === 'single' && cur.deliveryChannel === 'linkedin' && savedDocumentUrl.current && token && cur.sheetRow.topicId) {
        try {
          await api.saveDocument(token, cur.sheetRow.topicId, '', '');
          savedDocumentUrl.current = '';
        } catch (error) {
          console.warn('[carousel] could not clear the saved LinkedIn document', error);
        }
      }
      if (!needsAutoAttach({ format: cur.format, channel: cur.deliveryChannel, slides: cur.slides, aspect: cur.aspect, themeId: cur.themeId, appliedSig: cur.appliedSig })) return null;
      const total = cur.slides.length;
      onProgress(`Attaching slides (0 of ${total})…`);
      const res = await applyNow((done, t) => onProgress(`Attaching slides (${done} of ${t})…`));
      return { imageUrls: res.urls, altByUrl: res.altByUrl };
    };
    return () => { prePublishRef.current = null; };
  }, [prePublishRef, applyNow]);

  const setSlides = useCallback((u: Slide[] | ((p: Slide[]) => Slide[])) => setSlidesState(u), []);
  const setActiveIndex = useCallback((i: number) => setActiveIndexRaw(Math.max(0, i)), []);
  const safeActive = Math.min(activeIndex, Math.max(0, slides.length - 1));

  const value = useMemo(
    () => ({ format, setFormat, slides, setSlides, aspect, setAspect, themeId, setThemeId, activeIndex: safeActive, setActiveIndex, syncStatus, appliedSig, setAppliedSig, applyNow }),
    [format, slides, setSlides, aspect, themeId, safeActive, setActiveIndex, syncStatus, appliedSig, applyNow],
  );
  return <CarouselContext.Provider value={value}>{children}</CarouselContext.Provider>;
}
