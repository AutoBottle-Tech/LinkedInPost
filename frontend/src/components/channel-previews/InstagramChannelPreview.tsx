import { Bookmark, ChevronLeft, ChevronRight, Heart, ImageOff, MessageCircle, MoreHorizontal, Send } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { normalizePreviewImageUrl } from '../../services/imageUrls';
import { Button } from '@/components/ui/button';
import { cn } from '../../lib/cn';
import { CHANNEL_LIMITS, countHashtags, limitState } from '../../services/channelLimits';
import type { ChannelPreviewProps } from './types';
import { NoImageState, PreviewNotice } from './PreviewParts';
import { COUNT_TONE_CLASS, useIsClamped } from './previewHooks';

import { IG } from './platformTokens';
import { instagramPhoneCardWidthClass, previewAuthorInitials, renderTaggedText, resolvePreviewImageUrls } from './shared';

const IG_MIN_RATIO = 0.8;
const IG_MAX_RATIO = 1.91;

function ratioLabel(ratio: number): string {
  if (ratio <= IG_MIN_RATIO + 0.001) return '4:5';
  if (ratio >= IG_MAX_RATIO - 0.001) return '1.91:1';
  return Math.abs(ratio - 1) < 0.02 ? '1:1' : `${ratio.toFixed(2)}:1`;
}

export function InstagramChannelPreview({
  optionNumber,
  text,
  imageUrl,
  imageUrls,
  selected,
  expanded,
  onSelect,
  onToggleExpanded,
  mode = 'hero',
  previewChannel,
  layout = 'default',
  className,
  forceExpanded = false,
  pickMode = false,
  previewAuthorName,
  onOpenMedia,
}: ChannelPreviewProps) {
  const authorLabel = previewAuthorName?.trim() || 'your_channel';
  const authorInitials = previewAuthorInitials(authorLabel);
  const isCarousel = mode === 'carousel';
  const isPickCarousel = pickMode && isCarousel;
  const [failedSlides, setFailedSlides] = useState<Set<number>>(() => new Set());
  const [naturalRatio, setNaturalRatio] = useState<number | null>(null);
  const captionRef = useRef<HTMLSpanElement>(null);
  const [imageRetryKey, setImageRetryKey] = useState(0);
  const [pickBodyExpanded, setPickBodyExpanded] = useState(false);
  const [carouselIndex, setCarouselIndex] = useState(0);
  const carouselViewportRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const skipNextCarouselClickRef = useRef(false);
  // Memoize urls so array identity is stable when imageUrl/imageUrls content hasn't changed
  const urls = useMemo(() => resolvePreviewImageUrls(imageUrl, imageUrls), [imageUrl, imageUrls]);
  const urlsKey = urls.join('|');
  // Keep urls.length in a ref so carousel callbacks don't need it as a dependency
  const urlsLengthRef = useRef(urls.length);
  useEffect(() => {
    urlsLengthRef.current = urls.length;
  }, [urls.length]);
  const bodyExpanded = forceExpanded || expanded || (isPickCarousel && pickBodyExpanded);
  const collapsed = !forceExpanded && !bodyExpanded;
  const isSidebar = layout === 'sidebar';
  const showAsSelected = !isSidebar && selected;
  const compact = isCarousel || isSidebar;
  const lineClampLines = isSidebar ? 6 : isPickCarousel ? 4 : isCarousel ? 3 : 4;
  const isClamped = useIsClamped(captionRef, collapsed, [text, lineClampLines]);
  const shouldClamp = !forceExpanded && (isClamped || bodyExpanded);
  const limits = CHANNEL_LIMITS.instagram;
  const hashtagCount = countHashtags(text);
  const charTone = limitState(text.length, limits.maxChars);
  const tagTone = limitState(hashtagCount, limits.maxHashtags ?? 30);
  const frameRatio = Math.min(IG_MAX_RATIO, Math.max(IG_MIN_RATIO, naturalRatio ?? 1));
  const willCrop = naturalRatio !== null && Math.abs(frameRatio - naturalRatio) > 0.01;

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFailedSlides(new Set());
    setNaturalRatio(null);
  }, [urlsKey]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCarouselIndex(0);
  }, [urls]);

  const goCarouselPrev = useCallback(() => {
    setCarouselIndex((i) => Math.max(0, i - 1));
  }, []);

  // Reads urlsLengthRef at call time — no need for urls.length in deps
  const goCarouselNext = useCallback(() => {
    setCarouselIndex((i) => Math.min(urlsLengthRef.current - 1, i + 1));
  }, []);

  const markCarouselNavigatedByTouch = useCallback(() => {
    skipNextCarouselClickRef.current = true;
    window.setTimeout(() => {
      skipNextCarouselClickRef.current = false;
    }, 400);
  }, []);

  const onCarouselTouchStart = useCallback((e: React.TouchEvent) => {
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  }, []);

  const onCarouselTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      const start = touchStartRef.current;
      touchStartRef.current = null;
      if (!start || urlsLengthRef.current < 2) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      const el = carouselViewportRef.current;
      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 44) {
        if (dx < 0) {
          goCarouselNext();
          markCarouselNavigatedByTouch();
        } else {
          goCarouselPrev();
          markCarouselNavigatedByTouch();
        }
        return;
      }
      if (Math.abs(dx) < 14 && Math.abs(dy) < 14 && el) {
        const rect = el.getBoundingClientRect();
        const rx = (t.clientX - rect.left) / rect.width;
        if (rx < 0.32) {
          goCarouselPrev();
          markCarouselNavigatedByTouch();
        } else if (rx > 0.68) {
          goCarouselNext();
          markCarouselNavigatedByTouch();
        }
      }
    },
    [goCarouselNext, goCarouselPrev, markCarouselNavigatedByTouch],
  );

  const onCarouselKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (urlsLengthRef.current < 2) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        goCarouselPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        goCarouselNext();
      }
    },
    [goCarouselNext, goCarouselPrev],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPickBodyExpanded(false);
  }, [text, pickMode, optionNumber]);

  return (
    <div
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      tabIndex={isSidebar ? -1 : 0}
      role="region"
      aria-label={
        isPickCarousel
          ? `Draft ${optionNumber}, select to open in editor`
          : `Preview draft ${optionNumber}`
      }
      className={cn(
        'group relative w-full text-left outline-none transition-colors duration-200',
        isSidebar ? 'cursor-default' : 'cursor-pointer',
        isSidebar ? 'rounded-xl p-2' : isCarousel ? 'h-full min-h-0 rounded-3xl p-3' : 'rounded-2xl p-3 sm:p-4',
        showAsSelected
          ? 'border-2 border-[#d62976]/80 bg-gradient-to-br from-[#fdf4f9] to-white shadow-lg ring-4 ring-[#d62976]/15'
          : cn(
              'border-2 border-border bg-canvas focus-visible:ring-4 focus-visible:ring-[#d62976]/25',
              !isSidebar && 'hover:border-[#d62976]/35 hover:bg-surface hover:shadow-card',
            ),
        className,
      )}
    >
      {!isSidebar && (
        <div className={`flex items-center justify-between gap-3 px-1 ${compact ? 'mb-2' : 'mb-3'}`}>
          <div>
            <p className="font-heading text-xs font-bold uppercase tracking-widest text-muted">Draft {optionNumber}</p>
            <p className={cn('mt-0.5 text-ink/80', isCarousel ? 'text-[0.8rem]' : 'text-sm')}>
              {isPickCarousel ? 'Select to open in editor' : 'Instagram feed (mobile)'}
            </p>
          </div>
          <div
            title={isPickCarousel ? 'Open this draft in the editor' : undefined}
            className={cn(
              'flex min-w-10 items-center justify-center rounded-full px-3 py-1 text-xs font-bold transition-colors',
              selected
                ? 'bg-gradient-to-r from-[#f58529] via-[#dd2a7b] to-[#8134af] text-white shadow-md'
                : 'border border-[#d62976]/25 bg-white text-[#d62976] shadow-sm group-hover:bg-[#fdf4f9]',
            )}
          >
            {selected ? (isCarousel ? 'Active' : 'Selected') : isPickCarousel ? 'Open' : `Pick ${optionNumber}`}
          </div>
        </div>
      )}

      <div
        className={cn(
          'min-w-0 overflow-hidden bg-[color:var(--ig-bg)] font-sans shadow-sm ring-1 ring-black/[0.08]',
          instagramPhoneCardWidthClass(isSidebar, isCarousel),
          isSidebar ? 'rounded-md' : 'rounded-sm',
        )}
        style={{ '--ig-bg': IG.bg } as CSSProperties}
      >
        <div
          className={cn(
            'flex h-11 items-center justify-between gap-2 border-b border-[color:var(--ig-border)]',
            isSidebar ? 'px-2' : 'px-3',
          )}
          style={{ '--ig-border': IG.border } as CSSProperties}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div
              className={cn(
                'flex shrink-0 items-center justify-center rounded-full bg-[#DBDBDB] font-semibold text-[#262626]',
                isSidebar ? 'h-7 w-7 text-[0.6rem]' : 'h-8 w-8 text-[0.65rem]',
              )}
            >
              {authorInitials}
            </div>
            <div className="min-w-0 flex-1">
              <p
                className="truncate font-semibold"
                style={
                  {
                    color: IG.text,
                    fontSize: isSidebar ? '0.75rem' : '0.875rem',
                  } as CSSProperties
                }
              >
                {authorLabel.replace(/\s+/g, '_').toLowerCase()}
              </p>
            </div>
          </div>
          <MoreHorizontal
            className={cn('shrink-0', isSidebar ? 'h-4 w-4' : 'h-5 w-5')}
            style={{ color: IG.text }}
            strokeWidth={2}
          />
        </div>

        {urls.length > 0 ? (
          <div
            className="group/slides min-w-0 w-full bg-black"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <div
              ref={carouselViewportRef}
              role="group"
              aria-roledescription="carousel"
              aria-label={`Post images, ${carouselIndex + 1} of ${urls.length}`}
              tabIndex={urls.length > 1 ? 0 : -1}
              className="relative w-full overflow-hidden bg-black outline-none focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:ring-offset-2 focus-visible:ring-offset-black"
              style={{ aspectRatio: String(frameRatio) }}
              onKeyDown={onCarouselKeyDown}
              onTouchStart={onCarouselTouchStart}
              onTouchEnd={onCarouselTouchEnd}
            >
              <div
                className="flex h-full transition-transform duration-300 ease-[cubic-bezier(0.25,0.46,0.45,0.94)]"
                style={{
                  width: `${urls.length * 100}%`,
                  transform: `translateX(-${(100 / urls.length) * carouselIndex}%)`,
                }}
              >
                {urls.map((u, i) => (
                  <div
                    key={`${u}-${i}`}
                    className="flex h-full shrink-0 items-center justify-center bg-black"
                    style={{ width: `${100 / urls.length}%` }}
                  >
                    {failedSlides.has(i) ? (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#FAFAFA] px-3 text-center" role="status">
                        <ImageOff className="h-7 w-7 text-muted" aria-hidden />
                        <p className="text-xs font-medium text-ink">
                          {urls.length > 1 ? `Image ${i + 1} couldn\u2019t load` : 'Couldn\u2019t load image'}
                        </p>
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="text-[0.7rem]"
                            onClick={(e) => {
                              e.stopPropagation();
                              setFailedSlides((prev) => {
                                const next = new Set(prev);
                                next.delete(i);
                                return next;
                              });
                              setImageRetryKey((k) => k + 1);
                            }}
                          >
                            Retry
                          </Button>
                          {onOpenMedia ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="text-[0.7rem]"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenMedia();
                              }}
                            >
                              Media
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ) : (
                      <img
                        key={`${u}-${i}-${imageRetryKey}`}
                        src={normalizePreviewImageUrl(u)}
                        alt={`Post image ${i + 1} of ${urls.length}`}
                        draggable={false}
                        className="h-full w-full select-none object-cover object-center"
                        onLoad={(e) => {
                          if (i === 0 && e.currentTarget.naturalHeight > 0) {
                            setNaturalRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight);
                          }
                        }}
                        onError={() => setFailedSlides((prev) => new Set(prev).add(i))}
                      />
                    )}
                  </div>
                ))}
              </div>
              {urls.length > 1 ? (
                <>
                  <span className="pointer-events-none absolute right-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[0.65rem] font-semibold tabular-nums text-white">
                    {carouselIndex + 1}/{urls.length}
                  </span>
                  <div
                    className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center gap-1 px-2"
                    aria-hidden
                  >
                    {urls.map((_, i) => (
                      <span
                        key={i}
                        className={cn(
                          'h-1.5 w-1.5 rounded-full transition-all duration-200',
                          i === carouselIndex ? 'bg-[#0095f6]' : 'bg-white/50',
                        )}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    aria-label="Previous image"
                    disabled={carouselIndex === 0}
                    className="absolute left-1.5 top-1/2 z-[1] flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-white/90 text-black/80 opacity-0 shadow transition-opacity focus-visible:opacity-100 group-hover/slides:opacity-100 disabled:hidden"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (skipNextCarouselClickRef.current) return;
                      goCarouselPrev();
                    }}
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden />
                  </button>
                  <button
                    type="button"
                    aria-label="Next image"
                    disabled={carouselIndex === urls.length - 1}
                    className="absolute right-1.5 top-1/2 z-[1] flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-white/90 text-black/80 opacity-0 shadow transition-opacity focus-visible:opacity-100 group-hover/slides:opacity-100 disabled:hidden"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (skipNextCarouselClickRef.current) return;
                      goCarouselNext();
                    }}
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden />
                  </button>
                </>
              ) : null}
            </div>
          </div>
        ) : (
          <NoImageState
            onOpenMedia={onOpenMedia}
            hint="Instagram posts need at least one image."
            className={cn('aspect-square w-full border-x-0', isSidebar ? 'max-h-[16rem]' : 'max-h-[18rem]')}
          />
        )}

        <div className={cn(isSidebar ? 'px-2 py-1.5' : 'px-3 py-2')}>
          <div className="flex items-center justify-between" style={{ color: IG.icon }}>
            <div className="flex gap-4">
              <Heart className={cn(isSidebar ? 'h-6 w-6' : 'h-6 w-6')} fill="none" strokeWidth={2} />
              <MessageCircle className={cn(isSidebar ? 'h-6 w-6' : 'h-6 w-6')} strokeWidth={2} />
              <Send className={cn(isSidebar ? 'h-6 w-6' : 'h-6 w-6')} strokeWidth={2} />
            </div>
            <Bookmark className={cn(isSidebar ? 'h-6 w-6' : 'h-6 w-6')} strokeWidth={2} />
          </div>
          <p
            className={cn('mt-2 font-semibold', isSidebar ? 'text-[0.7rem]' : 'text-sm')}
            style={{ color: IG.text }}
          >
            Preview
          </p>
          <div
            className={cn(
              'mt-1',
              isSidebar ? 'text-[0.68rem] leading-snug' : 'text-sm leading-snug',
            )}
            style={{ color: IG.text }}
          >
            <span className="font-semibold">{authorLabel.replace(/\s+/g, '_').toLowerCase()} </span>
            <span
              ref={captionRef}
              className={cn('break-words [overflow-wrap:anywhere]', collapsed ? 'overflow-hidden' : undefined)}
              style={
                collapsed
                  ? {
                      display: '-webkit-box',
                      WebkitLineClamp: lineClampLines,
                      WebkitBoxOrient: 'vertical',
                    }
                  : undefined
              }
            >
              {renderTaggedText(text, previewChannel)}
            </span>
          </div>
          {shouldClamp ? (
            <button
              type="button"
              className="mt-1 text-xs font-normal"
              style={{ color: IG.textMuted }}
              onClick={(e) => {
                e.stopPropagation();
                if (isPickCarousel) setPickBodyExpanded((v) => !v);
                onToggleExpanded();
              }}
            >
              {bodyExpanded ? 'less' : 'more'}
            </button>
          ) : null}
          <p className="mt-2 flex flex-wrap gap-x-3 text-[0.68rem] tabular-nums">
            <span className={COUNT_TONE_CLASS[charTone]}>
              {text.length}/{limits.maxChars}
            </span>
            <span className={COUNT_TONE_CLASS[tagTone]}>
              {hashtagCount}/{limits.maxHashtags} hashtags
            </span>
          </p>
          {willCrop ? (
            <p className="mt-1 text-[0.68rem] text-slate-500">Instagram will crop to {ratioLabel(frameRatio)}</p>
          ) : null}
          {urls.length > limits.maxImages ? (
            <PreviewNotice tone="warn">
              Instagram shows up to {limits.maxImages} slides ({urls.length - limits.maxImages} extra will be left out).
            </PreviewNotice>
          ) : null}
        </div>
      </div>
    </div>
  );
}
