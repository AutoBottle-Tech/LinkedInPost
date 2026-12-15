import { describe, expect, it } from 'vitest';
import { CHANNEL_LIMITS, DEFAULT_CHANNEL_LIMIT, getChannelLimit, resolveTargetChars } from './channelLimits';

describe('getChannelLimit', () => {
  it('is case/whitespace insensitive and defaults for unknown or empty channels', () => {
    expect(getChannelLimit(' LinkedIn ')).toBe(CHANNEL_LIMITS.linkedin);
    expect(getChannelLimit('myspace')).toBe(DEFAULT_CHANNEL_LIMIT);
    expect(getChannelLimit(null)).toBe(DEFAULT_CHANNEL_LIMIT);
    expect(getChannelLimit(undefined)).toBe(DEFAULT_CHANNEL_LIMIT);
  });

  it('has target <= hard for every channel', () => {
    for (const [name, l] of Object.entries(CHANNEL_LIMITS)) {
      expect(l.target, name).toBeLessThanOrEqual(l.hard);
    }
  });
});

describe('resolveTargetChars', () => {
  it('uses the channel target, or the pattern budget clamped to the hard limit', () => {
    expect(resolveTargetChars('linkedin')).toBe(1300);
    expect(resolveTargetChars('linkedin', 800)).toBe(800);
    expect(resolveTargetChars('linkedin', 99999)).toBe(3000);
    expect(resolveTargetChars('linkedin', 0)).toBe(1300);
    expect(resolveTargetChars('linkedin', -5)).toBe(1300);
  });
});
