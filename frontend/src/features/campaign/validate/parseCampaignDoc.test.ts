import { describe, expect, it } from 'vitest';
import { parseCampaignPaste } from './parseCampaignDoc';

const ok = (posts: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ version: 1, posts, ...extra });

describe('parseCampaignPaste', () => {
  it('rejects empty input', () => {
    const r = parseCampaignPaste('   ');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.diagnostics[0]!.message).toMatch(/Paste your campaign/);
  });

  it('reports JSON syntax errors with positions', () => {
    const r = parseCampaignPaste('{\n  "posts": [ { ] }');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.diagnostics[0]!.line).toBeGreaterThanOrEqual(1);
  });

  it('requires an object with a non-empty posts array and version 1', () => {
    const msg = (s: string) => {
      const r = parseCampaignPaste(s);
      return r.ok ? '' : r.diagnostics[0]!.message;
    };
    expect(msg('[]')).toMatch(/JSON object/);
    expect(msg('{"version":2,"posts":[]}')).toMatch(/version: 1/);
    expect(msg('{}')).toMatch(/posts/);
    expect(msg('{"posts":[]}')).toMatch(/at least one/);
  });

  it('enforces the 500 post cap', () => {
    const posts = Array.from({ length: 501 }, (_, i) => ({ topic: `t${i}`, date: '2026-01-01' }));
    const r = parseCampaignPaste(ok(posts));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.diagnostics[0]!.message).toMatch(/500/);
  });

  it('validates topic, date, duplicates and channels', () => {
    const r = parseCampaignPaste(
      ok([
        { topic: '', date: '2026-01-01' },
        { topic: 'A', date: '01/02/2026' },
        { topic: 'B', date: '2026-01-03', channels: ['linkedin', 'fax'] },
        { topic: 'C', date: '2026-01-04' },
        { topic: 'C', date: '2026-01-04' },
        'nope',
      ]),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const m = r.diagnostics.map((d) => d.message).join('\n');
      expect(m).toMatch(/posts\[0\]\.topic is required/);
      expect(m).toMatch(/posts\[1\]\.date must be YYYY-MM-DD/);
      expect(m).toMatch(/Invalid channel "fax"/);
      expect(m).toMatch(/Duplicate topic\+date: "C"/);
      expect(m).toMatch(/posts\[5\] must be an object/);
    }
  });

  it('accepts trailing commas and builds doc + payload', () => {
    const r = parseCampaignPaste(
      `{ "version": 1, "posts": [ { "topic": " Hello ", "date": "2026-02-03", "variants": ["a","b"], "channels": ["linkedin"], "postTime": " 09:00 ", }, ], }`,
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.doc.posts[0]).toMatchObject({ topic: 'Hello', date: '2026-02-03', variants: ['a', 'b'], channels: ['linkedin'], postTime: '09:00' });
      expect(r.payloadPosts).toHaveLength(1);
      expect(r.payloadPosts[0]!.topic).toBe('Hello');
      expect(r.payloadPosts[0]!.topicId).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it('allows the same topic on different dates', () => {
    expect(parseCampaignPaste(ok([{ topic: 'A', date: '2026-01-01' }, { topic: 'A', date: '2026-01-02' }])).ok).toBe(true);
  });
});
