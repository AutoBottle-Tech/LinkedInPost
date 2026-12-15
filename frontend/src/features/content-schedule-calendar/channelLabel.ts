const LABELS: Record<string, string> = {
  linkedin: 'LinkedIn',
  instagram: 'Instagram',
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
  gmail: 'Gmail',
};

/** Capitalised channel name for display (never the raw lowercase id). */
export function channelDisplayLabel(channel: string): string {
  const key = channel.trim().toLowerCase();
  if (LABELS[key]) return LABELS[key];
  return key ? key.charAt(0).toUpperCase() + key.slice(1) : '';
}
