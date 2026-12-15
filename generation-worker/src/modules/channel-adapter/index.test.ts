import { describe, expect, it } from 'vitest';
import { formatForChannel } from './index';
import type { TypographySignal } from '../_shared/types';

const typo = (over: Partial<TypographySignal> = {}): TypographySignal => ({
  lineBreakStrategy: 'minimal',
  whitespaceRatio: 'normal',
  emojiUsage: 'moderate',
  formattingElements: [],
  maxLineLength: 0,
  fontWeight: 'normal',
  ...over,
});

describe('formatForChannel', () => {
  it('keeps trailing hashtags (deduped, capped) at the end of the post', () => {
    const out = formatForChannel({ text: 'Great hook line here\n\nBody text.\n\n#a #b #A #c #d #e #f' }, typo(), 'linkedin');
    expect(out.hashtags).toEqual(['#a', '#b', '#c', '#d', '#e']);
    expect(out.formattedText.endsWith('#a #b #c #d #e')).toBe(true);
    expect(out.truncationApplied).toBe(false);
    expect(out.platformNotes.join(' ')).toMatch(/hashtag/);
  });

  it('strips hashtags for channels without them', () => {
    const out = formatForChannel({ text: 'Hello there friend, use #python daily\n\n#tag1 #tag2' }, typo(), 'whatsapp');
    expect(out.hashtags).toEqual([]);
    expect(out.formattedText).toBe('Hello there friend, use python daily');
  });

  it('does not treat C# as a hashtag', () => {
    const out = formatForChannel({ text: 'I love C# and F# a lot' }, typo(), 'linkedin');
    expect(out.hashtags).toEqual([]);
    expect(out.formattedText).toContain('C# and F#');
  });

  it('truncates at the hard limit on a word boundary, keeping the hashtag block', () => {
    const text = `${'word '.repeat(800)}\n\n#keep`;
    const out = formatForChannel({ text }, typo(), 'linkedin');
    expect(out.truncationApplied).toBe(true);
    expect(out.characterCount).toBeLessThanOrEqual(3000);
    expect(out.formattedText.endsWith('#keep')).toBe(true);
    expect(out.formattedText).toContain('…');
    expect(out.platformNotes[0]).toMatch(/truncated/);
  });

  it('aggressive line breaks split sentences but not abbreviations', () => {
    const out = formatForChannel({ text: 'First point. Second point! Use e.g. Redis. Done.' }, typo({ lineBreakStrategy: 'aggressive' }), 'linkedin');
    expect(out.formattedText).toContain('First point.\n\nSecond point!');
    expect(out.formattedText).toContain('e.g. Redis.');
  });

  it('removes emojis when emojiUsage is none and keeps newlines', () => {
    const out = formatForChannel({ text: 'Launch day \u{1F680}\n\nShip it \u{1F525}' }, typo({ emojiUsage: 'none' }), 'linkedin');
    expect(out.formattedText).toBe('Launch day\n\nShip it');
  });

  it('wraps long lines but never splits URLs', () => {
    const long = 'alpha beta gamma delta epsilon zeta eta theta iota kappa';
    const wrapped = formatForChannel({ text: long }, typo({ maxLineLength: 20 }), 'linkedin');
    expect(wrapped.formattedText.split('\n').every((l) => l.length <= 20)).toBe(true);
    const url = `see https://example.com/${'x'.repeat(40)} now`;
    expect(formatForChannel({ text: url }, typo({ maxLineLength: 20 }), 'linkedin').formattedText).toBe(url);
  });

  it('handles empty text', () => {
    const out = formatForChannel({ text: '' }, typo(), 'linkedin');
    expect(out.formattedText).toBe('');
    expect(out.characterCount).toBe(0);
  });
});
