import type { ReactNode } from 'react';
import type { ChannelId } from '../../integrations/channels';
import { cn } from '../../lib/cn';

/** Responsive max-width for the LinkedIn feed card (wider on desktop). */
export function linkedInFeedCardWidthClass(sidebar: boolean, carousel: boolean, pickCarousel = false): string {
  if (sidebar) return 'w-full max-w-full';
  if (carousel && pickCarousel) return 'mx-auto w-full max-w-[min(100%,35rem)] sm:max-w-[37rem]';
  if (carousel) return 'w-full max-w-none';
  return cn(
    'mx-auto w-full max-w-[min(100%,44rem)]',
    'sm:max-w-[min(100%,48rem)]',
    'md:max-w-[min(100%,52rem)]',
    'lg:max-w-[56rem]',
  );
}

/** ~Phone-width Instagram mock; stays narrow on desktop. */
export function instagramPhoneCardWidthClass(sidebar: boolean, carousel: boolean): string {
  if (sidebar) return 'mx-auto w-full max-w-[340px]';
  if (carousel) return 'mx-auto w-full max-w-[min(100%,18rem)] sm:max-w-[17.5rem]';
  return cn(
    'mx-auto w-full max-w-[min(100%,20rem)]',
    'sm:max-w-[19rem]',
    'md:max-w-[17.5rem]',
    'lg:max-w-[18rem]',
  );
}

/** Chat bubble row: phone-ish width on all breakpoints. */
export function messagingBubbleMaxClass(sidebar: boolean): string {
  if (sidebar) return 'mx-auto max-w-[min(100%,300px)]';
  return cn(
    'w-full max-w-[min(100%,17.5rem)]',
    'sm:max-w-[18rem]',
    'md:max-w-[16.5rem]',
    'lg:max-w-[17rem]',
  );
}

/** Full chat panel behind bubbles: narrow column on desktop like a phone screen. */
export function messagingChatPanelWidthClass(sidebar: boolean): string {
  if (sidebar) return 'mx-auto w-full max-w-[360px]';
  return cn('mx-auto w-full', 'max-w-[min(100%,21rem)]', 'sm:max-w-[20rem]', 'md:max-w-[19rem]');
}

export function resolvePreviewImageUrls(imageUrl?: string, imageUrls?: string[]): string[] {
  const raw = imageUrls && imageUrls.length > 0 ? imageUrls : imageUrl?.trim() ? [imageUrl] : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const u of raw) {
    const t = String(u || '').trim();
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

export const TAG_CLASS_BY_CHANNEL: Record<ChannelId, string> = {
  linkedin: 'font-medium text-[#0a66c2]',
  instagram: 'font-medium text-[#d62976]',
  telegram: 'font-medium text-[#229ED9]',
  whatsapp: 'font-medium text-[#128C7E]',
  gmail: 'font-medium text-[#EA4335]',
};

export function previewAuthorInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]!.slice(0, 1)}${parts[parts.length - 1]!.slice(0, 1)}`.toUpperCase();
  }
  const one = parts[0] ?? '?';
  return one.slice(0, 2).toUpperCase();
}

const TAG_SPLIT = /([#@][\p{L}\p{N}_.]+)/gu;
const TAG_TEST = /^[#@][\p{L}\p{N}_.]+$/u;

function tagSegments(line: string, tagClass: string, keyPrefix: string): ReactNode[] {
  return line.split(TAG_SPLIT).map((segment, i) => {
    if (!segment) return null;
    return TAG_TEST.test(segment) ? (
      <span key={`${keyPrefix}-${i}`} className={tagClass}>
        {segment}
      </span>
    ) : (
      <span key={`${keyPrefix}-${i}`}>{segment}</span>
    );
  });
}

/**
 * Renders text with hashtag / mention highlighting. With `bold`, **text** renders bold
 * (mirrors Telegram/WhatsApp delivery, which convert markdown bold).
 */
export function renderTaggedText(text: string, channel: ChannelId, opts?: { bold?: boolean }): ReactNode[] {
  const tagClass = TAG_CLASS_BY_CHANNEL[channel];
  return text.split('\n').flatMap((line, lineIndex) => {
    let nodes: ReactNode[];
    if (opts?.bold && line.includes('**')) {
      nodes = line.split(/(\*\*[^*\n]+\*\*)/g).flatMap((part, partIndex): ReactNode[] => {
        if (!part) return [];
        const m = /^\*\*([^*\n]+)\*\*$/.exec(part);
        if (m) {
          return [
            <strong key={`b-${lineIndex}-${partIndex}`} className="font-bold">
              {tagSegments(m[1]!, tagClass, `bt-${lineIndex}-${partIndex}`)}
            </strong>,
          ];
        }
        return tagSegments(part, tagClass, `s-${lineIndex}-${partIndex}`);
      });
    } else {
      nodes = tagSegments(line, tagClass, `s-${lineIndex}`);
    }
    if (lineIndex === 0) return nodes;
    return [<br key={`break-${lineIndex}`} />, ...nodes];
  });
}
