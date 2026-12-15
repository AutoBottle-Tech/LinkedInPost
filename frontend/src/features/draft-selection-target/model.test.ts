import { describe, expect, it } from 'vitest';
import { applyFormattingAction, bulletize, emphasize } from './model';

describe('bulletize', () => {
  it('adds bullets and skips blank lines', () => {
    expect(bulletize('one\n\ntwo')).toBe('• one\n\n• two');
  });
  it('does not double-bullet existing bullets', () => {
    expect(bulletize('• a\n- b\n* c')).toBe('• a\n• b\n• c');
  });
  it('replaces numbering', () => {
    expect(bulletize('1. first\n2) second')).toBe('• first\n• second');
  });
  it('skips hashtag-only and url-only lines', () => {
    expect(bulletize('#ai #tech\nhttps://x.com/a\nreal line')).toBe('#ai #tech\nhttps://x.com/a\n• real line');
  });
});

describe('emphasize', () => {
  it('bolds plain text only', () => {
    expect(emphasize('Hi 1')).toBe('𝐇𝐢 𝟏');
  });
  it('leaves hashtags, urls and mentions alone', () => {
    expect(emphasize('go #AI @bob https://a.io/x ok')).toBe('𝐠𝐨 #AI @bob https://a.io/x 𝐨𝐤');
  });
});

describe('applyFormattingAction', () => {
  it('formats only the selection', () => {
    const value = 'a\nb';
    const out = applyFormattingAction(value, 'selection', { start: 0, end: 1, text: 'a' }, 'bulletize');
    expect(out.value).toBe('• a\nb');
  });
});
