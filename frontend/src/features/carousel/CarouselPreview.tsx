import { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, FileText, Heart, MessageCircle, Send, Bookmark } from 'lucide-react';
import { useCarousel } from './useCarousel';
import { SlideCanvas } from './SlideCanvas';
import type { CarouselChannel } from './slideModel';

/** Swipeable Instagram carousel (scroll-snap + arrows + dots) or LinkedIn document viewer. */
export function CarouselPreview({ channel, caption, authorName }: { channel: CarouselChannel; caption: string; authorName?: string }) {
  const { slides, aspect, themeId, activeIndex, setActiveIndex } = useCarousel();
  const scroller = useRef<HTMLDivElement>(null);
  const total = slides.length;

  // Keep the scroll position in step when the active slide changes from the editor side.
  useEffect(() => {
    const el = scroller.current;
    if (!el || !el.clientWidth) return;
    if (Math.round(el.scrollLeft / el.clientWidth) !== activeIndex) {
      el.scrollTo({ left: activeIndex * el.clientWidth, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  }, [activeIndex, total]);

  const go = (i: number) => {
    const next = Math.min(total - 1, Math.max(0, i));
    setActiveIndex(next);
    const el = scroller.current;
    if (el) el.scrollTo({ left: next * el.clientWidth, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  const onScroll = () => {
    const el = scroller.current;
    if (!el || !el.clientWidth) return;
    const i = Math.round(el.scrollLeft / el.clientWidth);
    if (i !== activeIndex) setActiveIndex(i);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); go(activeIndex + 1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(activeIndex - 1); }
  };

  const name = authorName || (channel === 'instagram' ? 'your_account' : 'Your name');
  const viewer = (
    <div
      role="group"
      aria-roledescription="carousel"
      aria-label={channel === 'instagram' ? 'Instagram carousel preview' : 'LinkedIn document preview'}
      tabIndex={0}
      onKeyDown={onKey}
      className="group relative bg-black/5 outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
    >
      <div ref={scroller} onScroll={onScroll} className="flex snap-x snap-mandatory overflow-x-auto scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {slides.map((s, i) => (
          <div key={s.id} role="group" aria-roledescription="slide" aria-label={`${i + 1} of ${total}`} className="w-full shrink-0 snap-center">
            <SlideCanvas slide={s} index={i} total={total} aspect={aspect} themeId={themeId} width={480} />
          </div>
        ))}
      </div>
      <button type="button" onClick={() => go(activeIndex - 1)} disabled={activeIndex === 0} aria-label="Previous slide"
        className="absolute left-2 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-gray-900 shadow-md transition-opacity disabled:opacity-0 focus-visible:ring-2 focus-visible:ring-primary">
        <ChevronLeft className="size-5" aria-hidden />
      </button>
      <button type="button" onClick={() => go(activeIndex + 1)} disabled={activeIndex >= total - 1} aria-label="Next slide"
        className="absolute right-2 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-gray-900 shadow-md transition-opacity disabled:opacity-0 focus-visible:ring-2 focus-visible:ring-primary">
        <ChevronRight className="size-5" aria-hidden />
      </button>
      <span aria-live="polite" className="absolute right-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white">
        {activeIndex + 1}/{total}
      </span>
    </div>
  );

  if (channel === 'instagram') {
    return (
      <article className="w-full max-w-[420px] overflow-hidden rounded-xl border border-border bg-white shadow-sm" aria-label="Instagram carousel preview">
        <header className="flex items-center gap-2 px-3 py-2">
          <span className="size-8 rounded-full bg-gradient-to-tr from-amber-400 via-rose-500 to-violet-600" aria-hidden />
          <span className="text-sm font-semibold text-ink">{name}</span>
        </header>
        {viewer}
        <div className="flex items-center justify-between px-3 pt-2">
          <div className="flex gap-3 text-ink" aria-hidden><Heart className="size-5" /><MessageCircle className="size-5" /><Send className="size-5" /></div>
          <div className="flex gap-1" aria-hidden>
            {slides.map((s, i) => <span key={s.id} className={`size-1.5 rounded-full ${i === activeIndex ? 'bg-primary' : 'bg-gray-300'}`} />)}
          </div>
          <Bookmark className="size-5 text-ink" aria-hidden />
        </div>
        <p className="line-clamp-4 whitespace-pre-line px-3 pb-3 pt-2 text-[13px] leading-snug text-ink"><span className="font-semibold">{name}</span> {caption}</p>
      </article>
    );
  }
  return (
    <article className="w-full max-w-[420px] overflow-hidden rounded-xl border border-border bg-white shadow-sm" aria-label="LinkedIn document post preview">
      <header className="px-3 pt-3">
        <p className="text-sm font-semibold text-ink">{name}</p>
        <p className="line-clamp-3 whitespace-pre-line pt-1.5 text-[13px] leading-snug text-ink">{caption}</p>
      </header>
      <div className="mt-2">{viewer}</div>
      <footer className="flex items-center gap-2 border-t border-border bg-gray-50 px-3 py-2 text-xs font-semibold text-muted">
        <FileText className="size-4 shrink-0" aria-hidden />
        <span className="truncate">Document · {total} pages</span>
        <span className="ml-auto font-normal">Published as {total} images</span>
      </footer>
    </article>
  );
}
