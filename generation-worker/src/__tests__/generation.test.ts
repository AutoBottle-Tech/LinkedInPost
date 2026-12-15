import { describe, it, expect } from 'vitest';
import { formatForChannel } from '../modules/channel-adapter/index';
import { CHANNEL_LIMITS } from '../modules/_shared/channelLimits';
import { reviewContent } from '../players/review';
import type { TypographySignal } from '../modules/_shared/types';
import type { RequirementReport } from '../types';

const typo = { lineBreakStrategy: 'none', maxLineLength: 0, emojiUsage: 'none' } as unknown as TypographySignal;
const text = 'Hook\n\nBody\n- a\n- b';

describe('channel adapter keeps structure', () => {
  for (const ch of ['linkedin', 'instagram', 'telegram']) {
    it(`${ch}: preserves paragraphs and bullets`, () => {
      const out = formatForChannel({ index: 0, label: 'A', text }, typo, ch).formattedText;
      expect(out).toBe(text);
    });
  }
  it('keeps inline hashtag words, lifts trailing block', () => {
    const out = formatForChannel({ index: 0, label: 'A', text: 'Love #AI tools\n\nMore\n\n#one #two' }, typo, 'linkedin');
    expect(out.formattedText).toContain('Love #AI tools');
    expect(out.hashtags).toEqual(['#one', '#two']);
  });
});

describe('limits and review', () => {
  it('has real limits', () => {
    expect(CHANNEL_LIMITS.linkedin).toBe(3000);
    expect(CHANNEL_LIMITS.instagram).toBe(2200);
    expect(CHANNEL_LIMITS.telegram).toBe(4096);
  });
  const report = (channel: string) => ({ channel, topic: 't' }) as unknown as RequirementReport;
  it('blocks over-limit regardless of channel case', () => {
    const r = reviewContent([{ index: 0, label: 'A', text: 'Hello big world ' + 'x'.repeat(2300) }], report('Instagram'));
    expect(r.verdict).toBe('block');
  });
  it('flags >30 instagram hashtags', () => {
    const tags = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ');
    const r = reviewContent([{ index: 0, label: 'A', text: `Hello big world\n\n${tags}` }], report('instagram'));
    expect(r.issues.join()).toContain('Too many hashtags');
  });
});
