import { useId } from 'react';
import { cn } from '@/lib/cn';
import { CHANNEL_OPTIONS, type ChannelId } from '@/integrations/channels';

/**
 * "Publish to" multi-select. The topic's delivery channel is always on (locked); every other channel is an opt-in
 * extra that is published in the same run with its own idempotency key.
 */
export function ChannelMultiSelect({
  primary,
  selected,
  onChange,
  isChannelConnected,
  disabled,
}: {
  primary: ChannelId;
  selected: ChannelId[];
  onChange: (channels: ChannelId[]) => void;
  isChannelConnected?: (channel: ChannelId) => boolean;
  disabled?: boolean;
}) {
  const hintId = useId();
  const toggle = (channel: ChannelId) => {
    if (channel === primary) return;
    onChange(selected.includes(channel) ? selected.filter((c) => c !== channel) : [...selected, channel]);
  };
  return (
    <fieldset className="min-w-0" data-testid="channel-multiselect" aria-describedby={hintId} disabled={disabled}>
      <legend className="sr-only">Publish to</legend>
      <div className="flex flex-wrap items-center gap-1.5">
        <span aria-hidden className="text-[10px] font-bold uppercase tracking-wider text-ink/70">Publish to</span>
        {CHANNEL_OPTIONS.map((option) => {
          const isPrimary = option.value === primary;
          const checked = isPrimary || selected.includes(option.value);
          const connected = isChannelConnected ? isChannelConnected(option.value) : true;
          return (
            <label
              key={option.value}
              className={cn(
                'inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border px-3 text-xs font-semibold shadow-sm transition-colors sm:min-h-[36px]',
                checked ? 'border-primary/60 bg-violet-50 text-ink' : 'border-border bg-white text-ink/80 hover:border-violet-300',
                isPrimary && 'cursor-default',
                'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary/50',
              )}
            >
              <input
                type="checkbox"
                className="size-4 accent-[var(--color-primary,#7c3aed)]"
                checked={checked}
                disabled={isPrimary}
                onChange={() => toggle(option.value)}
                data-testid={`channel-option-${option.value}`}
              />
              <span>{option.label}</span>
              {isPrimary ? <span className="font-medium text-muted">(topic channel)</span> : null}
              {!connected ? <span className="font-medium text-amber-700">Not connected</span> : null}
            </label>
          );
        })}
      </div>
      <p id={hintId} className={cn('mt-1 text-[11px] text-muted', selected.length <= 1 && 'sr-only')}>
        {selected.length > 1
          ? 'The same text and images go to each channel. Each one has its own result, and Retry only resends the ones that failed.'
          : 'Tick more channels to publish this draft to several places at once.'}
      </p>
    </fieldset>
  );
}
