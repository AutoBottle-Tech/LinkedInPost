import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CarouselContext, type PostFormat } from './carouselContext';
import type { CarouselAspect, Slide } from './slideModel';

interface Persisted { format: PostFormat; slides: Slide[]; aspect: CarouselAspect; themeId: string }

function load(key: string): Persisted | null {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Persisted) : null;
  } catch {
    return null;
  }
}

/** Holds carousel builder state for one topic; persisted to sessionStorage so a reload keeps the work. */
export function CarouselProvider({ topicKey, children }: { topicKey: string; children: ReactNode }) {
  const storageKey = `carousel-builder:${topicKey}`;
  const [initial] = useState(() => load(storageKey));
  const [format, setFormat] = useState<PostFormat>(initial?.format ?? 'single');
  const [slides, setSlidesState] = useState<Slide[]>(initial?.slides ?? []);
  const [aspect, setAspect] = useState<CarouselAspect>(initial?.aspect ?? '1:1');
  const [themeId, setThemeId] = useState(initial?.themeId ?? 'violet');
  const [activeIndex, setActiveIndexRaw] = useState(0);

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ format, slides, aspect, themeId }));
    } catch {
      /* storage unavailable */
    }
  }, [storageKey, format, slides, aspect, themeId]);

  const setSlides = useCallback((u: Slide[] | ((p: Slide[]) => Slide[])) => setSlidesState(u), []);
  const setActiveIndex = useCallback((i: number) => setActiveIndexRaw(Math.max(0, i)), []);
  const safeActive = Math.min(activeIndex, Math.max(0, slides.length - 1));

  const value = useMemo(
    () => ({ format, setFormat, slides, setSlides, aspect, setAspect, themeId, setThemeId, activeIndex: safeActive, setActiveIndex }),
    [format, slides, setSlides, aspect, themeId, safeActive, setActiveIndex],
  );
  return <CarouselContext.Provider value={value}>{children}</CarouselContext.Provider>;
}
