import { getChannelTextLimit } from '../_shared/channelLimits';

/** Compact, channel-specific writing rules injected into creator prompts. */
export function channelWriterGuidance(channel: string): string {
  const key = channel.trim().toLowerCase();
  const lim = getChannelTextLimit(key);
  switch (key) {
    case 'linkedin':
      return [
        `- Hard limit ${lim.hardMax} chars; the feed cuts at ~${lim.fold} chars ("see more"), so line 1-2 must stand alone as the hook.`,
        '- Short paragraphs (1-2 sentences), blank line between them; no markdown (**bold**, #headings) - LinkedIn renders it literally.',
        '- No links in the body (put them in the first comment); 3-5 hashtags max, only at the very end.',
        '- End with one specific question or CTA that invites a concrete reply.',
      ].join('\n');
    case 'instagram':
      return [
        `- Caption hard limit ${lim.hardMax} chars; only ~${lim.fold} chars show before "more", so the first line is the hook.`,
        '- No markdown, no clickable links ("link in bio"); emojis allowed as bullets/breaks, not decoration spam.',
        '- CTA (save / share / comment) before the hashtag block; 5-15 relevant hashtags last, never more than 30.',
      ].join('\n');
    case 'telegram':
      return [
        `- Message limit ${lim.hardMax} chars (1024 when sent as an image caption). Plain text; at most 3 hashtags.`,
        '- Scannable: bold-style lead line, short paragraphs or bullets, conversational tone.',
      ].join('\n');
    case 'whatsapp':
      return [
        '- Chat-style, personal and brief. No hashtags. WhatsApp formatting only: *bold*, _italic_.',
        '- Lead with the point in the first line; one clear action at the end.',
      ].join('\n');
    case 'email':
    case 'gmail':
      return [
        '- Start with a "Subject: <40-60 chars>" line, then a blank line, then the body.',
        '- Greeting, one idea per short paragraph, one clear CTA, sign-off. No hashtags.',
      ].join('\n');
    default:
      return `- Hard limit ${lim.hardMax} chars. Short paragraphs, strong first line, one clear CTA.`;
  }
}
