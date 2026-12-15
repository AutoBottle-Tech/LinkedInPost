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
}

export const CarouselContext = createContext<CarouselState | null>(null);
