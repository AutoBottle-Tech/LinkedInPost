import { createContext } from 'react';
import type { CarouselAspect, Slide } from './slideModel';

export type PostFormat = 'single' | 'carousel';

export type CarouselSyncStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface CarouselState {
  format: PostFormat;
  setFormat: (f: PostFormat) => void;
  slides: Slide[];
  setSlides: (updater: Slide[] | ((prev: Slide[]) => Slide[])) => void;
  aspect: CarouselAspect;
  setAspect: (a: CarouselAspect) => void;
  themeId: string;
  setThemeId: (id: string) => void;
  /** Index of the slide shown in previews / focused in the editor. */
  activeIndex: number;
  setActiveIndex: (i: number) => void;
  /** Cross-device sync state of the slide plans (saved on the topic row). */
  syncStatus: CarouselSyncStatus;
  /** Signature of the slides last attached as post images ('' = never this session). */
  appliedSig: string;
  setAppliedSig: (sig: string) => void;
  /** Renders, uploads and attaches the current slides as post images (rolls back on failure). */
  applyNow: (onProgress?: (done: number, total: number) => void) => Promise<import('./applySlides').ApplySlidesResult>;
}

/** Signature of the slide content that gets rendered into post images. */
export function carouselSignature(slides: { headline: string; body: string }[], aspect: string, themeId: string): string {
  return JSON.stringify([slides.map((s) => [s.headline, s.body]), aspect, themeId]);
}

export const CarouselContext = createContext<CarouselState | null>(null);
