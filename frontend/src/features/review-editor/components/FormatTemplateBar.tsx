import { getChannelLabel, type ChannelId } from '@/integrations/channels';
import { cn } from '@/lib/cn';
import { useAlert } from '@/components/useAlert';
import { useCarousel } from '../../carousel/useCarousel';
import { isCarouselChannel } from '../../carousel/slideModel';
import { applyStarterTemplate, STARTER_TEMPLATES, type StarterTemplateId } from '../formatTemplates';

interface FormatTemplateBarProps {
  channel: ChannelId;
  text: string;
  onTextChange: (text: string) => void;
  onCarouselChosen?: () => void;
}

const chipBase =
  'inline-flex min-h-[32px] cursor-pointer items-center rounded-full border px-3 text-xs font-semibold transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:outline-none';

/**
 * "Format and template" chip row above the draft editor: pick Post or Carousel, or drop a starter
 * structure (hook + placeholders) into the draft. Templates never overwrite existing text.
 */
export function FormatTemplateBar({ channel, text, onTextChange, onCarouselChosen }: FormatTemplateBarProps) {
  const { format, setFormat } = useCarousel();
  const { showToast } = useAlert();
  const supported = isCarouselChannel(channel);
  const label = getChannelLabel(channel);
  const unsupportedHint = `Carousels are available for Instagram and LinkedIn. This post publishes to ${label}, so it goes out as a single post.`;
  const activeFormat = supported ? format : 'single';

  const insert = (id: StarterTemplateId, name: string) => {
    const result = applyStarterTemplate(text, id);
    onTextChange(result.text);
    showToast({
      message: result.appended
        ? `${name} template added below your draft. Replace the [brackets].`
        : `${name} template added. Replace the [brackets].`,
      tone: 'success',
    });
  };

  const formats = [
    { id: 'single' as const, label: 'Post' },
    { id: 'carousel' as const, label: 'Carousel' },
  ];

  return (
    <div role="group" aria-labelledby="format-template-heading" data-testid="format-template-bar" className="mb-2 space-y-1">
      <p id="format-template-heading" className="text-[10px] font-bold uppercase tracking-wider text-ink/70">
        Format and template
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <div role="radiogroup" aria-label="Post format" className="inline-flex flex-wrap gap-1.5">
        {formats.map((o) => {
          const active = activeFormat === o.id;
          const disabled = o.id === 'carousel' && !supported;
          return (
            <span key={o.id} title={disabled ? unsupportedHint : undefined} className="inline-flex">
              <button
                type="button"
                role="radio"
                title={disabled ? unsupportedHint : undefined}
                aria-checked={active}
                disabled={disabled}
                data-testid={`format-${o.id}`}
                onClick={() => {
                  setFormat(o.id);
                  if (o.id === 'carousel') onCarouselChosen?.();
                }}
                className={cn(
                  chipBase,
                  active ? 'border-primary bg-primary text-white shadow-sm' : 'border-border bg-white text-ink/80 hover:bg-violet-50',
                  disabled && 'cursor-not-allowed opacity-45 hover:bg-white',
                )}
              >
                {o.label}
              </button>
            </span>
          );
        })}
        </div>
        <span aria-hidden className="mx-1 h-5 w-px bg-border" />
        {STARTER_TEMPLATES.map((t) => (
          <button
            key={t.id}
            type="button"
            data-testid={`template-${t.id}`}
            title={t.hint}
            onClick={() => insert(t.id, t.label)}
            className={cn(chipBase, 'border-violet-200 bg-violet-50/60 text-ink/80 hover:bg-violet-100')}
          >
            {t.label}
          </button>
        ))}
      </div>
      {!supported ? (
        <p className="text-[11px] text-muted" data-testid="format-unsupported-hint">
          Carousels are available for Instagram and LinkedIn (now on {label}).
        </p>
      ) : format === 'carousel' ? (
        <p className="text-[11px] text-muted">The text below becomes the caption. Build slides in the Media tab.</p>
      ) : null}
    </div>
  );
}
