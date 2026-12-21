import type { ChannelFormattedOutput, TypographySignal } from '../_shared/types';
import type { TextVariant } from '../../types';
import { getChannelTextLimit, truncateAtBoundary } from '../_shared/channelLimits';

// ---------------------------------------------------------------------------
// Channel Limits
// ---------------------------------------------------------------------------

const HASHTAG_RE = /(^|\s)#[\p{L}_][\p{L}\p{N}_]*/gu;
const HASHTAG_TOKEN_RE = /#[\p{L}_][\p{L}\p{N}_]*/gu;

/** Collapse runs of spaces/tabs but keep line structure (max one blank line between paragraphs). */
function tidyWhitespace(text: string): string {
  return text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const TRAILING_TAG_BLOCK_RE = /(?:^|\n)[ \t]*((?:#[\p{L}_][\p{L}\p{N}_]*[ \t]*)+)$/u;

/**
 * Only a trailing hashtag-only block is lifted out (and re-appended after truncation).
 * Inline hashtags stay in place so sentences keep their words; channels that allow no
 * hashtags (maxCount 0) have every hashtag token removed.
 */
function extractHashtags(text: string, maxCount: number): { cleaned: string; hashtags: string[] } {
  let body = text;
  const tags: string[] = [];
  const m = TRAILING_TAG_BLOCK_RE.exec(body);
  if (m) {
    tags.push(...(m[1].match(HASHTAG_TOKEN_RE) ?? []));
    body = body.slice(0, m.index);
  }
  if (maxCount === 0) body = body.replace(HASHTAG_RE, '$1');
  const seen = new Set<string>();
  const unique = tags.filter((t) => {
    const k = t.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { cleaned: tidyWhitespace(body), hashtags: maxCount === 0 ? [] : unique.slice(0, maxCount) };
}

function applyTypography(text: string, typography: TypographySignal): string {
  let result = text;

  // Apply line break strategy
  if (typography.lineBreakStrategy === 'aggressive') {
    // Break after every sentence
    result = result.replace(/([.!?])\s+/g, '$1\n\n');
  } else if (typography.lineBreakStrategy === 'moderate') {
    // Ensure paragraph breaks after double line breaks are preserved
    result = result.replace(/([.!?])\s{2,}/g, '$1\n\n');
  }

  // Enforce max line length by inserting line breaks at word boundaries
  if (typography.maxLineLength > 0) {
    const lines = result.split('\n');
    const wrapped = lines.map((line) => {
      if (line.length <= typography.maxLineLength) return line;
      if (/https?:\/\//.test(line)) return line; // never break URLs
      const words = line.split(' ');
      const wrappedLines: string[] = [];
      let current = '';
      for (const word of words) {
        if ((current + (current ? ' ' : '') + word).length > typography.maxLineLength) {
          if (current) wrappedLines.push(current);
          current = word;
        } else {
          current = current ? `${current} ${word}` : word;
        }
      }
      if (current) wrappedLines.push(current);
      return wrappedLines.join('\n');
    });
    result = wrapped.join('\n');
  }

  // Apply emoji usage: if 'none', strip all emojis
  if (typography.emojiUsage === 'none') {
    // Remove emoji characters via Unicode range
    result = result.replace(
      /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu,
      '',
    );
  }

  return tidyWhitespace(result);
}

function buildPlatformNotes(channel: string, truncated: boolean, hashtagCount: number): string[] {
  const notes: string[] = [];
  const normalized = channel.toLowerCase();

  if (truncated) {
    notes.push(`Content was truncated to fit ${getChannelTextLimit(normalized).hardMax} character limit.`);
  }

  if (normalized === 'linkedin') {
    notes.push('Place any external URLs in the first comment to preserve reach.');
    if (hashtagCount > 0) notes.push(`${hashtagCount} hashtag(s) appended. Recommended: 3–5 for LinkedIn.`);
  } else if (normalized === 'instagram') {
    notes.push('Links in captions are not clickable — direct audience to link in bio.');
    if (hashtagCount > 0) notes.push(`${hashtagCount} hashtag(s) appended. Recommended: 5–15 for Instagram.`);
  } else if (normalized === 'email' || normalized === 'gmail') {
    notes.push('Hashtags removed — not applicable in email.');
    notes.push('Ensure subject line is 40–60 characters for optimal mobile display.');
  } else if (normalized === 'whatsapp') {
    notes.push('Hashtags removed — not functional in WhatsApp.');
    notes.push('Keep the message short (under ~700 characters) for readability; hard limit is 4,096.');
  } else if (normalized === 'telegram') {
    if (hashtagCount > 0) notes.push(`${hashtagCount} hashtag(s) appended. Recommended: 1–3 for Telegram.`);
    notes.push('Telegram supports MarkdownV2 / HTML formatting — apply as needed in final delivery.');
  }

  return notes;
}

// ---------------------------------------------------------------------------
// Main Export
// ---------------------------------------------------------------------------

export function formatForChannel(
  variant: TextVariant,
  typography: TypographySignal,
  channel: string,
): ChannelFormattedOutput {
  const normalized = channel.toLowerCase();
  const { hardMax: limit, maxHashtags } = getChannelTextLimit(normalized);

  // Step 1: Apply typography directives
  let text = applyTypography(variant.text, typography);

  // Step 2: Extract and separate hashtags
  const { cleaned, hashtags } = extractHashtags(text, maxHashtags);
  text = cleaned;

  // Step 3/4: Truncate the body (never the hashtag block) so body + hashtags fit the limit
  const tagBlock = hashtags.length > 0 ? `\n\n${hashtags.join(' ')}` : '';
  let truncationApplied = false;
  if (text.length + tagBlock.length > limit) {
    text = truncateAtBoundary(text, Math.max(0, limit - tagBlock.length));
    truncationApplied = true;
  }
  const formattedText = `${text}${tagBlock}`;

  const characterCount = formattedText.length;
  const platformNotes = buildPlatformNotes(normalized, truncationApplied, hashtags.length);

  return {
    formattedText,
    hashtags,
    characterCount,
    truncationApplied,
    platformNotes,
  };
}
