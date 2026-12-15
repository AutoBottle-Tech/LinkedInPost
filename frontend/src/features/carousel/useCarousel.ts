import { useContext } from 'react';
import { CarouselContext, type CarouselState } from './carouselContext';

export function useCarousel(): CarouselState {
  const ctx = useContext(CarouselContext);
  if (!ctx) throw new Error('useCarousel must be used inside <CarouselProvider>');
  return ctx;
}

/** Non-throwing variant for components that can render outside the editor. */
export function useOptionalCarousel(): CarouselState | null {
  return useContext(CarouselContext);
}
