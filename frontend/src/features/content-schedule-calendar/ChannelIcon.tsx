import { Mail, MessageCircle, Send } from 'lucide-react';
import { cn } from '@/lib/cn';

const BRAND: Record<string, { label: string; className: string }> = {
  linkedin: { label: 'LinkedIn', className: 'bg-[#0a66c2] text-white' },
  instagram: { label: 'Instagram', className: 'bg-gradient-to-br from-fuchsia-500 via-rose-500 to-amber-400 text-white' },
  telegram: { label: 'Telegram', className: 'bg-sky-500 text-white' },
  whatsapp: { label: 'WhatsApp', className: 'bg-emerald-500 text-white' },
  gmail: { label: 'Gmail', className: 'bg-rose-500 text-white' },
};

/** Small brand-coloured channel mark (lucide has no LinkedIn/Instagram glyphs, so those use monograms). */
export function ChannelIcon({ channel, className }: { channel: string; className?: string }) {
  const key = channel.trim().toLowerCase();
  const brand = BRAND[key];
  if (!brand) return null;
  return (
    <span
      className={cn(
        'inline-flex size-4 shrink-0 items-center justify-center rounded text-[8px] font-bold leading-none',
        brand.className,
        className,
      )}
      role="img"
      aria-label={brand.label}
      title={brand.label}
    >
      {key === 'linkedin' ? 'in' : null}
      {key === 'instagram' ? 'IG' : null}
      {key === 'telegram' ? <Send className="size-2.5" aria-hidden /> : null}
      {key === 'whatsapp' ? <MessageCircle className="size-2.5" aria-hidden /> : null}
      {key === 'gmail' ? <Mail className="size-2.5" aria-hidden /> : null}
    </span>
  );
}
