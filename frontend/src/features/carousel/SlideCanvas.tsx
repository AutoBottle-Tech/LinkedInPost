import { useEffect, useRef } from 'react';
import { drawSlide, SLIDE_THEMES } from './renderSlide';
import type { CarouselAspect, Slide } from './slideModel';

/** Live canvas rendering of a slide: the preview uses the exact same drawing code as the published image. */
export function SlideCanvas({
  slide, index, total, aspect, themeId, width = 540, className, decorative = false,
}: { slide: Slide; index: number; total: number; aspect: CarouselAspect; themeId: string; width?: number; className?: string; decorative?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    const theme = SLIDE_THEMES.find((t) => t.id === themeId) ?? SLIDE_THEMES[0];
    let cancelled = false;
    const draw = () => { if (!cancelled) drawSlide(canvas, slide, index, total, { aspect, theme, width }); };
    draw();
    void document.fonts?.ready.then(draw);
    return () => { cancelled = true; };
  }, [slide, index, total, aspect, themeId, width]);
  return (
    <canvas
      ref={ref}
      {...(decorative
        ? { 'aria-hidden': true }
        : { role: 'img', 'aria-label': `Slide ${index + 1} of ${total}. ${slide.altText || [slide.headline, slide.body].filter(Boolean).join('. ')}` })}
      className={className ?? 'block h-auto w-full'}
    />
  );
}
