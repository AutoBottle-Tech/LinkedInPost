import { describe, expect, it } from 'vitest';
import { filterByChannel, filterByQuery, filterByTags, filterPatterns } from './filterPatterns';
import type { ContentPattern } from './types';

const p = (over: Partial<ContentPattern> & { name: string }): ContentPattern =>
  ({ id: over.name, ...over }) as unknown as ContentPattern;

const patterns: ContentPattern[] = [
  p({ name: 'Story Hook', deliveryChannel: 'linkedin', tags: ['story', 'short'], whenToUse: 'Personal lessons' }),
  p({ name: 'Listicle', tags: ['list'], whenToUse: 'Tips and tricks' }),
  p({ name: 'Telegram Brief', deliveryChannel: 'telegram', tags: ['short'] }),
];

describe('filterByChannel', () => {
  it('returns all when no channel', () => {
    expect(filterByChannel(patterns)).toHaveLength(3);
    expect(filterByChannel(patterns, '')).toHaveLength(3);
  });

  it('keeps channel-specific and channel-agnostic patterns', () => {
    expect(filterByChannel(patterns, 'linkedin').map((x) => x.name)).toEqual(['Story Hook', 'Listicle']);
  });
});

describe('filterByTags', () => {
  it('ANDs tags', () => {
    expect(filterByTags(patterns, ['short']).map((x) => x.name)).toEqual(['Story Hook', 'Telegram Brief']);
    expect(filterByTags(patterns, ['short', 'story']).map((x) => x.name)).toEqual(['Story Hook']);
    expect(filterByTags(patterns, [])).toHaveLength(3);
  });
});

describe('filterByQuery', () => {
  it('matches name or whenToUse case-insensitively', () => {
    expect(filterByQuery(patterns, ' LISTICLE ').map((x) => x.name)).toEqual(['Listicle']);
    expect(filterByQuery(patterns, 'lessons').map((x) => x.name)).toEqual(['Story Hook']);
    expect(filterByQuery(patterns, '   ')).toHaveLength(3);
    expect(filterByQuery(patterns, 'zzz')).toHaveLength(0);
  });
});

describe('filterPatterns', () => {
  it('composes all filters', () => {
    expect(filterPatterns(patterns, { channel: 'linkedin', tags: ['short'], query: 'story' }).map((x) => x.name)).toEqual(['Story Hook']);
    expect(filterPatterns(patterns, {})).toHaveLength(3);
  });
});
