import { useCarousel } from './useCarousel';
import { isCarouselChannel } from './slideModel';
import { getChannelLabel, type ChannelId } from '@/integrations/channels';
import { cn } from '@/lib/cn';

/** "Single post | Carousel" segmented control shown above the draft editor. */
export function FormatToggle({ channel, onCarouselChosen }: { channel: ChannelId; onCarouselChosen?: () => void }) {
  const { format, setFormat } = useCarousel();
  const supported = isCarouselChannel(channel);
  const label = getChannelLabel(channel);
  const unsupportedHint = `Carousels are available for Instagram and LinkedIn. This post publishes to ${label}, so it goes out as a single post.`;
  const options = [
    { id: 'single' as const, label: 'Single post' },
    { id: 'carousel' as const, label: 'Carousel' },
  ];
  return (
    <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
      <div role="radiogroup" aria-label="Post format" className="inline-flex rounded-lg border border-border bg-white p-0.5 shadow-sm">
        {options.map((o) => {
          // On a channel without carousels the post is always a single post, whatever was chosen before.
          const active = (supported ? format : 'single') === o.id;
          const disabled = o.id === 'carousel' && !supported;
          return (
            <span key={o.id} title={disabled ? unsupportedHint : undefined} className="inline-flex">
            <button
              type="button"
              role="radio"
              aria-checked={active}
              aria-disabled={disabled || undefined}
              disabled={disabled}
              data-testid={`format-${o.id}`}
              title={disabled ? unsupportedHint : undefined}
              onClick={() => { setFormat(o.id); if (o.id === 'carousel') onCarouselChosen?.(); }}
              className={cn(
                'min-h-[32px] rounded-md px-3 text-xs font-semibold transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:outline-none',
                active ? 'bg-primary text-white shadow-sm' : 'text-ink/75 hover:bg-violet-50',
                disabled && 'cursor-not-allowed opacity-45 hover:bg-transparent',
              )}
            >
              {o.label}
            </button>
            </span>
          );
        })}
      </div>
      {!supported ? (
        <span className="text-[11px] text-muted" data-testid="format-unsupported-hint">Carousels are available for Instagram and LinkedIn (now on {label}).</span>
      ) : format === 'carousel' ? (
        <span className="text-[11px] text-muted">The text below becomes the caption. Build slides in the Media tab.</span>
      ) : null}
    </div>
  );
}
