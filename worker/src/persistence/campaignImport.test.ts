import { describe, expect, it } from 'vitest';
import { coerceBulkCampaignPostsFromPayload } from './drafts';

const post = (extra: Record<string, unknown> = {}) => ({ topic: 'T', date: '2026-12-20', topicId: 'id1', body: 'hello', ...extra });

describe('bulkImportCampaign coercion: channel and postDate', () => {
  it('accepts and normalizes channel; defaults to empty', () => {
    expect(coerceBulkCampaignPostsFromPayload({ posts: [post({ channel: ' Instagram ' })] })[0]!.channel).toBe('instagram');
    expect(coerceBulkCampaignPostsFromPayload({ posts: [post()] })[0]!.channel).toBe('');
  });
  it('rejects unknown channels', () => {
    expect(() => coerceBulkCampaignPostsFromPayload({ posts: [post({ channel: 'tiktok' })] })).toThrow(/posts\[0\]\.channel/);
  });
  it('uses postDate as the date when date is missing; date wins; validates format', () => {
    const noDate = { topic: 'T', topicId: 'a', body: 'b', postDate: '2026-12-25' };
    expect(coerceBulkCampaignPostsFromPayload({ posts: [noDate] })[0]!.date).toBe('2026-12-25');
    expect(coerceBulkCampaignPostsFromPayload({ posts: [post({ postDate: '2026-12-25' })] })[0]!.date).toBe('2026-12-20');
    expect(() => coerceBulkCampaignPostsFromPayload({ posts: [post({ postDate: '25/12/2026' })] })).toThrow(/postDate/);
  });
});
