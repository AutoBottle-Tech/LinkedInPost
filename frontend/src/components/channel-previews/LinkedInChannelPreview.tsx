import {
  ChevronLeft,
  ChevronRight,
  Globe2,
  ImageOff,
  MessageCircle,
  MoreHorizontal,
  Repeat2,
  Send,
  ThumbsUp,
} from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { normalizePreviewImageUrl } from '../../services/imageUrls';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../ui/collapsible';
import { cn } from '../../lib/cn';
import { CHANNEL_LIMITS } from '../../services/channelLimits';
import type { ChannelPreviewProps } from './types';
import { useIsClamped } from './previewHooks';

import { LI } from './platformTokens';
import {
  linkedInFeedCardWidthClass,
  previewAuthorInitials,
  renderTaggedText,
  resolvePreviewImageUrls,
} from './shared';

/** Matches LinkedIn feed: Like, Comment, Repost, Send. */
const ACTIONS = [
  { label: 'Like', icon: ThumbsUp },
  { label: 'Comment', icon: MessageCircle },
  { label: 'Repost', icon: Repeat2 },
  { label: 'Send', icon: Send },
] as const;

export function LinkedInChannelPreview({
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
  profile,
}: ChannelPreviewProps) {
  const authorLabel = profile?.name?.trim() || previewAuthorName?.trim() || 'Your name';
  const headline = profile?.headline?.trim();
  const avatarUrl = profile?.avatarUrl?.trim();
  const foldChars = CHANNEL_LIMITS.linkedin.foldChars ?? 210;
  const bodyRef = useRef<HTMLDivElement>(null);
  const foldCut = (() => {
    const lastSpace = text.slice(0, foldChars).search(/\s\S*$/);
    return lastSpace > foldChars * 0.6 ? lastSpace : foldChars;
  })();
  const [slideIndex, setSlideIndex] = useState(0);
  const [failedSlides, setFailedSlides] = useState<Set<number>>(() => new Set());
  const authorInitials = previewAuthorInitials(authorLabel);
  const isCarousel = mode === 'carousel';
  const isPickCarousel = pickMode && isCarousel;
  const [imageLoadFailed, setImageLoadFailed] = useState(false);
  const [imageRetryKey, setImageRetryKey] = useState(0);
  const [pickBodyExpanded, setPickBodyExpanded] = useState(false);
  const urls = resolvePreviewImageUrls(imageUrl, imageUrls);
  const resolvedImageUrl = normalizePreviewImageUrl(urls[0] || '');
  const urlsKey = urls.join('|');
  const bodyExpanded = forceExpanded || expanded || (isPickCarousel && pickBodyExpanded);
  const collapsed = !forceExpanded && !bodyExpanded;
  const isSidebar = layout === 'sidebar';
  const showAsSelected = !isSidebar && selected;
  const compact = isCarousel || isSidebar;
  const heroLift = !isSidebar && !isCarousel;
  const lineClampLines = isSidebar ? 8 : isPickCarousel ? 5 : isCarousel ? 4 : 5;
  const isClamped = useIsClamped(bodyRef, collapsed, [text, lineClampLines]);
  const shouldClamp = !forceExpanded && (isClamped || bodyExpanded);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional reset on prop-derived URL
    setImageLoadFailed(false);
    setSlideIndex(0);
    setFailedSlides(new Set());
  }, [resolvedImageUrl, urlsKey]);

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
        'group relative w-full text-left outline-none',
        isSidebar ? 'cursor-default' : 'cursor-pointer',
        heroLift ? 'transition-all duration-300' : 'transition-colors duration-200',
        isSidebar ? 'rounded-xl p-2' : isCarousel ? 'h-full min-h-0 rounded-3xl p-3' : 'rounded-[28px] p-3 sm:rounded-[32px] sm:p-4',
        showAsSelected
          ? 'border-2 border-primary bg-white/90 shadow-xl ring-4 ring-primary/10'
          : cn(
              'border-2 border-white/90 bg-white/45 shadow-sm',
              !isSidebar && 'hover:border-primary/35 hover:bg-white/70 hover:shadow-lg',
              heroLift && 'hover:-translate-y-0.5',
              'focus-visible:ring-4 focus-visible:ring-primary/20',
            ),
        className,
      )}
    >
      {!isSidebar && (
        <div className={`flex items-center justify-between gap-3 px-1 ${compact ? 'mb-2' : 'mb-4'}`}>
          <div>
            <p className="font-heading text-xs font-bold uppercase tracking-widest text-slate-500">Draft {optionNumber}</p>
            <p
              className={cn(
                'mt-0.5 text-slate-600',
                isCarousel ? 'text-[0.8rem]' : 'text-sm',
              )}
            >
              {isPickCarousel
                ? 'Select to open in editor'
                : isCarousel
                  ? 'Feed preview'
                  : 'LinkedIn-style preview'}
            </p>
          </div>
          <div
            title={isPickCarousel ? 'Open this draft in the editor' : undefined}
            className={cn(
              'flex min-w-10 items-center justify-center rounded-full px-3 py-1 text-xs font-bold transition-colors duration-300',
              selected
                ? 'bg-primary text-primary-fg shadow-md'
                : 'border border-slate-200 bg-white/85 text-slate-500 shadow-sm group-hover:border-primary/25 group-hover:bg-white group-hover:text-primary',
            )}
          >
            {selected ? (isCarousel ? 'Active' : 'Selected') : isPickCarousel ? 'Open' : `Pick ${optionNumber}`}
          </div>
        </div>
      )}

      <div
        className={cn(
          'overflow-hidden backdrop-blur-sm',
          'border border-[color:var(--li-border)] bg-[color:var(--li-feed)]',
          isSidebar ? 'rounded-lg p-1.5' : isCarousel ? 'rounded-2xl p-2.5 sm:p-3' : 'rounded-[24px] p-2.5 sm:rounded-[28px] sm:p-4',
        )}
        style={
          {
            '--li-feed': LI.feedBg,
            '--li-border': LI.border,
          } as CSSProperties
        }
      >
        <div
          className={cn(
            'overflow-hidden bg-[color:var(--li-card)] shadow-[0_1px_2px_rgba(0,0,0,0.06)] ring-1 ring-black/[0.06]',
            linkedInFeedCardWidthClass(isSidebar, isCarousel, isPickCarousel),
            isSidebar ? 'rounded-md' : isCarousel ? 'rounded-lg' : 'rounded-lg',
          )}
          style={{ '--li-card': LI.card } as CSSProperties}
        >
          <div className={isSidebar ? 'px-2.5 pb-2 pt-2.5' : isCarousel ? 'px-3 pb-3 pt-3 sm:px-4 sm:pb-3.5 sm:pt-4' : 'px-4 pb-3 pt-3.5'}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                <div
                  className={cn(
                    'flex shrink-0 items-center justify-center rounded-full bg-[#D9D9D9] text-[#5C5C5C]',
                    isSidebar ? 'h-10 w-10 text-xs font-semibold' : isCarousel ? 'h-10 w-10 text-sm font-semibold' : 'h-12 w-12 text-base font-semibold',
                  )}
                  aria-hidden
                >
                  {avatarUrl ? (
                    <img src={avatarUrl} alt="" className="h-full w-full rounded-full object-cover" />
                  ) : (
                    authorInitials
                  )}
                </div>
                <div className="min-w-0 font-sans">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        'truncate font-semibold text-black/[0.9] hover:text-[color:var(--li-link)] hover:underline cursor-pointer',
                        isSidebar ? 'text-[0.85rem]' : isCarousel ? 'text-[0.9rem]' : 'text-[0.95rem]',
                      )}
                      style={{ '--li-link': LI.link } as CSSProperties}
                    >
                      {authorLabel}
                    </span>
                  </div>
                  {headline ? (
                    <p
                      className={cn(
                        'truncate text-[color:var(--li-muted)] -mt-0.5',
                        isSidebar ? 'text-[0.7rem]' : isCarousel ? 'text-[0.75rem]' : 'text-xs',
                      )}
                      style={{ '--li-muted': LI.textMuted } as CSSProperties}
                    >
                      {headline}
                    </p>
                  ) : (
                    <span className="mt-1 block h-2 w-28 max-w-full rounded bg-neutral-200" aria-hidden />
                  )}
                  <div
                    className={cn(
                      'flex items-center gap-1 text-[color:var(--li-muted)]',
                      isSidebar ? 'text-[0.65rem]' : isCarousel ? 'text-[0.7rem]' : 'text-xs',
                    )}
                    style={{ '--li-muted': LI.textMuted } as CSSProperties}
                  >
                    <span>Now</span>
                    <span aria-hidden="true">
                      ·
                    </span>
                    <Globe2 className={isSidebar ? 'h-2.5 w-2.5' : isCarousel ? 'h-3 w-3' : 'h-3 w-3'} aria-hidden />
                  </div>
                </div>
              </div>
              <div className="flex items-start gap-1">
                <button type="button" aria-label="More options (preview only)" className="p-1 hover:bg-black/5 rounded-full transition-colors -mt-1 -mr-1">
                  <MoreHorizontal
                    className={cn(
                      'shrink-0 text-[color:var(--li-muted)] transition-colors hover:text-black/80',
                      isSidebar ? 'h-4 w-4' : isCarousel ? 'h-5 w-5' : 'h-5 w-5',
                    )}
                    style={{ '--li-muted': LI.textMuted } as CSSProperties}
                  />
                </button>
              </div>
            </div>

            <div
              className={cn(
                'font-sans text-black/[0.9]',
                isSidebar ? 'mt-2 text-[0.75rem] leading-snug' : isCarousel ? 'mt-3 text-[0.875rem] leading-snug' : 'mt-3 text-[0.875rem] leading-[1.45]',
              )}
            >
              <div
                ref={bodyRef}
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
                {text.length > foldChars ? (
                  <>
                    {renderTaggedText(text.slice(0, foldCut), previewChannel)}
                    <span
                      className="mx-0.5 inline-block rounded border border-dashed border-amber-400 bg-amber-50 px-1 align-baseline text-[0.6rem] font-medium text-amber-700"
                      title={`LinkedIn truncates around ${foldChars} characters on mobile and shows "see more"`}
                    >
                      fold
                    </span>
                    {renderTaggedText(text.slice(foldCut), previewChannel)}
                  </>
                ) : (
                  renderTaggedText(text, previewChannel)
                )}
              </div>
              {shouldClamp ? (
                <button
                  type="button"
                  onClick={(event: MouseEvent<HTMLButtonElement>) => {
                    event.stopPropagation();
                    if (isPickCarousel) {
                      setPickBodyExpanded((v) => !v);
                    }
                    onToggleExpanded();
                  }}
                  className={cn(
                    'pointer-coarse:min-h-11 pointer-coarse:px-2',
                    'mt-1 font-semibold text-[color:var(--li-muted)] hover:text-[color:var(--li-link)] hover:underline transition-colors',
                    isSidebar ? 'text-[0.7rem]' : isCarousel ? 'text-[0.8rem]' : 'text-[0.875rem]',
                  )}
                  style={{ '--li-muted': LI.textMuted, '--li-link': LI.link } as CSSProperties}
                >
                  {bodyExpanded ? 'Show less' : isPickCarousel ? 'See more' : '...see more'}
                </button>
              ) : null}
            </div>
          </div>

          {urls.length > 1 ? (
            <div className="border-t border-[color:var(--li-line)] bg-[#F8F9FA]" style={{ '--li-line': LI.border } as CSSProperties}>
              <div
                className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-neutral-100"
                role="group"
                aria-roledescription="carousel"
                aria-label={`Post images, ${slideIndex + 1} of ${urls.length}`}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    e.stopPropagation();
                    setSlideIndex((i) => Math.max(0, i - 1));
                  } else if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    e.stopPropagation();
                    setSlideIndex((i) => Math.min(urls.length - 1, i + 1));
                  }
                }}
                tabIndex={0}
              >
                {failedSlides.has(slideIndex) ? (
                  <div className="flex flex-col items-center gap-2 text-center" role="status">
                    <ImageOff className="h-6 w-6 text-neutral-400" aria-hidden />
                    <p className="text-xs font-semibold text-neutral-700">Image {slideIndex + 1} failed to load</p>
                    <button
                      type="button"
                      className="cursor-pointer rounded-md border border-neutral-300 bg-white px-3 py-1 text-[0.7rem] font-semibold text-neutral-700 hover:border-black/30"
                      onClick={(e) => {
                        e.stopPropagation();
                        setFailedSlides((prev) => {
                          const next = new Set(prev);
                          next.delete(slideIndex);
                          return next;
                        });
                        setImageRetryKey((k) => k + 1);
                      }}
                    >
                      Retry
                    </button>
                  </div>
                ) : (
                  <img
                    key={`${urls[slideIndex]}-${slideIndex}-${imageRetryKey}`}
                    src={normalizePreviewImageUrl(urls[slideIndex]!)}
                    alt={`Post image ${slideIndex + 1} of ${urls.length}`}
                    className="h-full w-full object-contain"
                    onError={() => setFailedSlides((prev) => new Set(prev).add(slideIndex))}
                  />
                )}
                <span className="absolute right-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[0.65rem] font-semibold tabular-nums text-white">
                  {slideIndex + 1}/{urls.length}
                </span>
                {slideIndex > 0 ? (
                  <button
                    type="button"
                    aria-label="Previous image"
                    className="absolute left-2 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-white/90 text-black/80 shadow ring-1 ring-black/10 hover:bg-white"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSlideIndex((i) => Math.max(0, i - 1));
                    }}
                  >
                    <ChevronLeft className="h-5 w-5" aria-hidden />
                  </button>
                ) : null}
                {slideIndex < urls.length - 1 ? (
                  <button
                    type="button"
                    aria-label="Next image"
                    className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-white/90 text-black/80 shadow ring-1 ring-black/10 hover:bg-white"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSlideIndex((i) => Math.min(urls.length - 1, i + 1));
                    }}
                  >
                    <ChevronRight className="h-5 w-5" aria-hidden />
                  </button>
                ) : null}
              </div>
            </div>
          ) : resolvedImageUrl && !imageLoadFailed ? (
            <div className="border-t border-[color:var(--li-line)] bg-[#F8F9FA]" style={{ '--li-line': LI.border } as CSSProperties}>
              <div
                className={cn(
                  'relative mx-auto w-full overflow-hidden group/image flex items-center justify-center',
                  isPickCarousel && 'min-h-[10rem] py-1',
                  !isPickCarousel && 'min-h-[100px]',
                )}
              >
                <img
                  key={`${resolvedImageUrl}-${imageRetryKey}`}
                  src={resolvedImageUrl}
                  alt={`Preview media for option ${optionNumber}`}
                  className={cn(
                    'transition-transform duration-700 w-full object-contain object-center',
                    !isPickCarousel && 'group-hover/image:scale-[1.02]',
                    isPickCarousel ? 'max-h-[14rem]' : isSidebar ? 'max-h-[12rem]' : isCarousel ? 'max-h-[16rem]' : 'max-h-[400px]',
                  )}
                  onLoad={() => {
                    if (import.meta.env.DEV) {
                      console.info('Preview image loaded', {
                        optionNumber,
                        originalUrl: urls[0],
                        resolvedImageUrl,
                      });
                    }
                  }}
                  onError={() => {
                    if (import.meta.env.DEV) {
                      console.warn('Preview image failed to load', {
                        optionNumber,
                        originalUrl: urls[0],
                        resolvedImageUrl,
                      });
                    }
                    setImageLoadFailed(true);
                  }}
                />
              </div>
            </div>
          ) : urls.length ? (
            <div
              className="border-t border-[color:var(--li-line)] bg-[#FAFAFA] px-4 py-6 text-center"
              role="status"
              aria-live="polite"
              style={{ '--li-line': LI.border } as CSSProperties}
            >
              <div className="mx-auto flex max-w-[260px] flex-col items-center gap-3 rounded-lg border border-dashed border-neutral-300 bg-white px-4 py-5">
                <div className="rounded-full bg-neutral-100 p-3">
                  <ImageOff className="h-6 w-6 text-neutral-400" aria-hidden />
                </div>
                <p className="text-sm font-semibold text-neutral-800">Image preview unavailable</p>
                <p className="text-xs leading-relaxed text-neutral-500">
                  Retry the URL or open Media to pick another image.
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={(event: MouseEvent<HTMLButtonElement>) => {
                      event.stopPropagation();
                      setImageLoadFailed(false);
                      setImageRetryKey((k) => k + 1);
                    }}
                    className="cursor-pointer rounded-md border border-neutral-200 bg-white px-3 py-1.5 text-[0.7rem] font-semibold text-neutral-700 transition-colors hover:border-black/20"
                  >
                    Retry
                  </button>
                  {onOpenMedia ? (
                    <button
                      type="button"
                      onClick={(event: MouseEvent<HTMLButtonElement>) => {
                        event.stopPropagation();
                        onOpenMedia();
                      }}
                      className="cursor-pointer rounded-md border px-3 py-1.5 text-[0.7rem] font-semibold transition-colors hover:opacity-90"
                      style={{ borderColor: `${LI.link}40`, backgroundColor: `${LI.link}12`, color: LI.link }}
                    >
                      Open Media
                    </button>
                  ) : null}
                </div>
              </div>
              {import.meta.env.DEV ? (
                <Collapsible className="mt-4 text-left">
                  <CollapsibleTrigger className="mx-auto flex cursor-pointer items-center justify-center rounded-sm text-[0.65rem] font-medium text-neutral-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a66c2]/30">
                    Technical details (dev)
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <p className="mt-1 break-all font-mono text-[0.6rem] text-neutral-400">
                      {urls.join(' | ')}
                      {resolvedImageUrl !== urls[0] ? (
                        <>
                          <br />
                          <span className="text-neutral-600">Resolved: </span>
                          {resolvedImageUrl}
                        </>
                      ) : null}
                    </p>
                  </CollapsibleContent>
                </Collapsible>
              ) : null}
            </div>
          ) : null}

          {!isPickCarousel ? (
            <>
              <div className="mx-3 border-t border-[color:var(--li-line)]" style={{ '--li-line': LI.border } as CSSProperties} />

              <div
                className={cn(
                  'grid grid-cols-4 font-sans px-1 sm:px-2 pt-1',
                  isSidebar ? 'pb-1' : isCarousel ? 'pb-1' : 'pb-1.5',
                )}
              >
                {ACTIONS.map(({ label, icon: Icon }) => (
                  <div
                    key={label}
                    className={cn(
                      'flex cursor-pointer items-center justify-center font-semibold text-[color:var(--li-soft)] transition-colors hover:bg-black/5 rounded-md',
                      isSidebar ? 'flex-col gap-0.5 py-1.5 text-[0.55rem]' : 'flex-col sm:flex-row gap-1 sm:gap-1.5 py-2 sm:py-2.5 text-[0.62rem] sm:text-[0.8rem]',
                    )}
                    style={{ '--li-soft': LI.textSoft } as CSSProperties}
                  >
                    <Icon className={isSidebar ? 'h-3.5 w-3.5' : 'h-[18px] w-[18px] sm:h-[20px] sm:w-[20px]'} strokeWidth={2} />
                    <span>{label}</span>
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
