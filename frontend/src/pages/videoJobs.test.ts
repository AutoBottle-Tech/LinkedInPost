import { describe, expect, it } from 'vitest';
import type { RenderJob } from '../services/backendApi';
import { buildPublishChannels, canPublish, isActiveJob, parseScriptJson, statusLabel } from './videoJobs';

const job = (status: RenderJob['status']): RenderJob => ({
  jobId: 'j', scriptId: 's', status, attempts: 1, ghaRunId: '', outputs: null, qa: null, publish: null, error: '', createdAt: '', updatedAt: '',
});

describe('videoJobs', () => {
  it('polls only queued and rendering jobs', () => {
    expect(['queued', 'rendering'].every((s) => isActiveJob(job(s as RenderJob['status'])))).toBe(true);
    expect(['ready', 'qa_failed', 'failed', 'approved', 'published'].some((s) => isActiveJob(job(s as RenderJob['status'])))).toBe(false);
  });

  it('only ready, approved and published jobs can be published (never qa_failed or failed)', () => {
    expect(canPublish(job('ready'))).toBe(true);
    expect(canPublish(job('approved'))).toBe(true);
    expect(canPublish(job('published'))).toBe(true);
    expect(canPublish(job('qa_failed'))).toBe(false);
    expect(canPublish(job('failed'))).toBe(false);
    expect(canPublish(job('rendering'))).toBe(false);
  });

  it('labels statuses', () => {
    expect(statusLabel('ready')).toBe('Ready for review');
    expect(statusLabel('qa_failed')).toBe('QA failed');
  });

  it('builds the publish request and demands recipients where needed', () => {
    const base = { selected: true, caption: ' hi ', recipientId: '' };
    expect(buildPublishChannels({}).error).toMatch(/at least one/);
    expect(buildPublishChannels({ telegram: base }).error).toMatch(/Telegram needs a chat id/);
    const ok = buildPublishChannels({ telegram: { ...base, recipientId: ' 42 ' }, instagram: base });
    expect(ok.error).toBeNull();
    expect(ok.channels).toEqual([
      { channel: 'instagram', caption: 'hi' },
      { channel: 'telegram', caption: 'hi', recipientId: '42' },
    ]);
  });

  it('skips channels that are already published', () => {
    const r = buildPublishChannels({ instagram: { selected: true, caption: '', recipientId: '' } }, { instagram: { status: 'published' } });
    expect(r.error).toMatch(/at least one/);
  });

  it('parses script JSON with clear errors', () => {
    expect(parseScriptJson('{').error).toMatch(/Invalid JSON/);
    expect(parseScriptJson('[]').error).toMatch(/object/);
    expect(parseScriptJson('{"a":1}').error).toMatch(/"id"/);
    expect(parseScriptJson('{"id":"x"}').script).toEqual({ id: 'x' });
  });
});
