import type { ChannelFormattedOutput, TypographySignal } from '../_shared/types';
import type { TextVariant } from '../../types';
import { getChannelLimit } from '../_shared/channelLimits';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A hashtag starts at a word boundary and needs a letter/digit/underscore after '#', so "C#" and "F# " are never tags. */
const HASHTAG_RE = /(?<!\w)#[\p{L}\d_]+/gu;
const HASHTAG_TOKEN_RE = /^#[\p{L}\d_]+$/u;
const TRAILING_HASHTAGS_RE = /(?:[ \t]+#[\p{L}\d_]+)+[ \t]*$/u;

/**
 * Whitespace hygiene that never touches line structure:
 * collapses runs of spaces/tabs (not newlines), trims line ends, limits blank lines to one.
 */
function tidyWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/(\S)[ \t]{2,}/g, '$1 ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Remove only the hashtags that sit at the very end of the post (hashtag-only lines or a trailing run on the last line). */
function popTrailingHashtags(text: string): { body: string; tags: string[] } {
  const lines = text.replace(/\s+$/, '').split('\n');
  const tags: string[] = [];

  while (lines.length > 0) {
    const last = lines[lines.length - 1];
    const trimmed = last.trim();
    if (!trimmed) {
      lines.pop();
      continue;
    }
    const tokens = trimmed.split(/\s+/);
    if (tokens.every((t) => HASHTAG_TOKEN_RE.test(t))) {
      tags.unshift(...tokens);
      lines.pop();
      continue;
    }
    const m = last.match(TRAILING_HASHTAGS_RE);
    if (m && m.index !== undefined && m.index > 0) {
      tags.unshift(...m[0].trim().split(/\s+/));
      lines[lines.length - 1] = last.slice(0, m.index);
    }
    break;
  }

  return { body: lines.join('\n'), tags };
}

function extractHashtags(text: string, maxCount: number): { cleaned: string; hashtags: string[] } {
  const { body, tags } = popTrailingHashtags(text);

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const tag of tags) {
    const lower = tag.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      unique.push(tag);
    }
  }

  if (maxCount === 0) {
    // Channel has no hashtags: drop the trailing block and turn leftover in-sentence hashtags back into plain words.
    return { cleaned: tidyWhitespace(body.replace(HASHTAG_RE, (m) => m.slice(1))), hashtags: [] };
  }

  return { cleaned: tidyWhitespace(body), hashtags: unique.slice(0, maxCount) };
}

/** Sentence-ending punctuation that is really an abbreviation ("e.g.", "vs.", "U.S.") must not trigger a paragraph break. */
const ABBREVIATION_RE = /(?:^|[^\p{L}])(?:e\.g|i\.e|vs|etc|mr|mrs|ms|dr|prof|inc|ltd|u\.s|u\.k|a\.m|p\.m|approx)\.$/iu;

function applyTypography(text: string, typography: TypographySignal): string {
  let result = text.replace(/\r\n?/g, '\n');

  // Apply line break strategy. Existing newlines (paragraph breaks) are always preserved.
  if (typography.lineBreakStrategy === 'aggressive') {
    // Break after every sentence, but only when the next sentence starts on the same line.
    result = result.replace(/([.!?])[ \t]+(?=[\p{Lu}\d"'\u201C(\[])/gu, (match, punct: string, offset: number) => {
      const before = result.slice(0, offset + 1);
      if (punct === '.' && ABBREVIATION_RE.test(before)) return match;
      return `${punct}\n\n`;
    });
  } else if (typography.lineBreakStrategy === 'moderate') {
    // A double space after a sentence marks an intended paragraph break.
    result = result.replace(/([.!?])[ \t]{2,}(?=\S)/g, '$1\n\n');
  }

  // Enforce max line length by inserting line breaks at word boundaries (URLs are never split).
  if (typography.maxLineLength > 0) {
    const lines = result.split('\n');
    const wrapped = lines.map((line) => {
      if (line.length <= typography.maxLineLength || /https?:\/\//.test(line)) return line;
      const indent = line.match(/^[ \t]*/)?.[0] ?? '';
      const words = line.trim().split(/[ \t]+/);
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
      return wrappedLines.map((l) => indent + l).join('\n');
    });
    result = wrapped.join('\n');
  }

  // Apply emoji usage: if 'none', strip all emojis (never touches newlines)
  if (typography.emojiUsage === 'none') {
    result = result.replace(
      /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{2B55}\u{FE0F}\u{200D}]/gu,
      '',
    );
  }

  return tidyWhitespace(result);
}

function buildPlatformNotes(channel: string, truncated: boolean, hashtagCount: number): string[] {
  const notes: string[] = [];
  const normalized = channel.toLowerCase();

  if (truncated) {
    notes.push(`Content was truncated to fit the ${getChannelLimit(normalized).hard} character limit.`);
  }

  if (normalized === 'linkedin') {
    notes.push('Place any external URLs in the first comment to preserve reach.');
    if (hashtagCount > 0) notes.push(`${hashtagCount} hashtag(s) appended. Recommended: 3–5 for LinkedIn.`);
  } else if (normalized === 'instagram') {
    notes.push('Links in captions are not clickable — direct audience to link in bio.');
    if (hashtagCount > 0) notes.push(`${hashtagCount} hashtag(s) appended. Recommended: 5–15 for Instagram.`);
  } else if (normalized === 'email') {
    notes.push('Hashtags removed — not applicable in email.');
    notes.push('Ensure subject line is 40–60 characters for optimal mobile display.');
  } else if (normalized === 'whatsapp') {
    notes.push('Hashtags removed — not functional in WhatsApp.');
    notes.push('Keep message under 1,000 characters for optimal forward rates.');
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
  variant: Pick<TextVariant, 'text'> & Partial<TextVariant>,
  typography: TypographySignal,
  channel: string,
): ChannelFormattedOutput {
  const normalized = channel.toLowerCase();
  const { hard: limit, maxHashtags } = getChannelLimit(normalized);

  // Step 1: Apply typography directives (line breaks, wrapping, emoji policy)
  const typed = applyTypography(variant.text ?? '', typography);

  // Step 2: Split off trailing hashtags (mid-sentence hashtags stay as words)
  const { cleaned, hashtags } = extractHashtags(typed, maxHashtags);

  // Step 3: Reappend hashtags at the end (if any) and enforce the hard limit, keeping the hashtag block intact
  const tagBlock = hashtags.length > 0 ? `\n\n${hashtags.join(' ')}` : '';
  let body = cleaned;
  let truncationApplied = false;

  if (body.length + tagBlock.length > limit) {
    truncationApplied = true;
    const room = Math.max(limit - tagBlock.length - 1, 0);
    const slice = body.slice(0, room);
    const lastBreak = Math.max(slice.lastIndexOf(' '), slice.lastIndexOf('\n'));
    body = (lastBreak > room * 0.5 ? slice.slice(0, lastBreak) : slice).trimEnd() + '\u2026';
  }

  const formattedText = `${body}${tagBlock}`;
  const platformNotes = buildPlatformNotes(normalized, truncationApplied, hashtags.length);

  return {
    formattedText,
    hashtags,
    characterCount: formattedText.length,
    truncationApplied,
    platformNotes,
  };
}
