import { cn } from '@/lib/cn';
import { getChannelLabel, type ChannelId } from '@/integrations/channels';

const ORDER: ChannelId[] = ['linkedin', 'instagram', 'telegram', 'whatsapp', 'gmail'];

interface PreviewChannelControlProps {
  value: ChannelId;
  deliveryChannel: ChannelId;
  onChange: (channel: ChannelId) => void;
}

/** Segmented control above the live preview: switches preview, counter and publish target. */
export function PreviewChannelControl({ value, deliveryChannel, onChange }: PreviewChannelControlProps) {
  return (
    <div
      role="radiogroup"
      aria-label="Preview channel"
      className="flex gap-0.5 rounded-xl border border-border bg-white p-0.5 shadow-sm"
    >
      {ORDER.map((channel) => {
        const active = channel === value;
        const label = getChannelLabel(channel);
        return (
          <button
            key={channel}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(channel)}
            title={channel === deliveryChannel ? `${label} (publishes here)` : label}
            className={cn(
              'min-h-8 flex-auto cursor-pointer whitespace-nowrap rounded-lg px-1.5 py-1.5 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
              active ? 'bg-primary text-primary-fg shadow-sm' : 'text-muted hover:bg-violet-50 hover:text-ink',
            )}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
