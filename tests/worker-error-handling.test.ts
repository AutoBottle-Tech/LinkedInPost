/**
 * Regression tests for bugs found by running the real worker + generation-worker against local fake upstreams
 * (scripts/fake-upstream, `npm run e2e:real`):
 *   - LLM / generation-worker failures are typed (429/502/504/503) with friendly messages, never raw 500 + provider JSON,
 *   - Quick Change / variant parsing never turns garbage model output into a "post",
 *   - saveDraftVariants with a stale client row must not wipe server-owned pipeline metadata,
 *   - provider base URLs are overridable (default behaviour unchanged).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../worker/src/index';
import { classifyLlmFailure, HttpError, UpstreamError, ValidationError, withLlmErrors } from '../worker/src/errors';
import { coerceVariantList, extractReplacementText } from '../worker/src/generation/normalize';
import { resolveBaseUrl } from '../worker/src/llm/types';
import { createFakeEnv, rpc } from './helpers/fakeWorkerEnv';

describe('classifyLlmFailure', () => {
  const cases: Array<[string, string, number]> = [
    ['Gemini request failed with status 429: {"error":{"status":"RESOURCE_EXHAUSTED"}}', 'LLM_RATE_LIMITED', 429],
    ['The operation was aborted due to timeout', 'LLM_TIMEOUT', 504],
    ['Gemini request failed with status 401: API key not valid', 'LLM_AUTH_FAILED', 502],
    ['Generation worker error 500: {"error":"upstream status 503"}', 'LLM_UNAVAILABLE', 502],
    ['Response blocked by safety filter', 'LLM_BLOCKED', 502],
    ['LLM returned non-JSON content', 'LLM_BAD_OUTPUT', 502],
    ['No LLM provider is configured', 'LLM_NOT_CONFIGURED', 503],
    ['something nobody anticipated {"deep":"internals"}', 'LLM_FAILED', 502],
  ];
  it.each(cases)('%s -> %s (%i)', (raw, code, status) => {
    const typed = classifyLlmFailure(new Error(raw));
    expect(typed).toBeInstanceOf(UpstreamError);
    expect(typed.code).toBe(code);
    expect(typed.status).toBe(status);
    // user-facing text never carries raw JSON / provider bodies
    expect(typed.message).not.toMatch(/[{}]|status \d{3}/);
  });

  it('never produces a 401 (that would sign the user out of Google)', () => {
    for (const [raw] of cases) expect(classifyLlmFailure(new Error(raw)).status).not.toBe(401);
  });

  it('keeps short generation-worker authored messages and passes typed errors through', () => {
    expect(classifyLlmFailure(new Error('Generation failed: Every generated variant was empty, try a different model.')).message).toBe(
      'Every generated variant was empty, try a different model.',
    );
    const typed = new ValidationError('bad input');
    expect(classifyLlmFailure(typed)).toBe(typed);
  });
});

describe('withLlmErrors', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('rethrows untyped failures as UpstreamError and keeps HttpErrors intact', async () => {
    await expect(withLlmErrors('t', async () => { throw new Error('boom status 500'); })).rejects.toBeInstanceOf(UpstreamError);
    const own = new HttpError(409, 'X', 'keep me');
    await expect(withLlmErrors('t', async () => { throw own; })).rejects.toBe(own);
    await expect(withLlmErrors('t', async () => 42)).resolves.toBe(42);
  });
});

describe('extractReplacementText (Quick Change parsing)', () => {
  it('accepts plain text and the common wrapper shapes', () => {
    expect(extractReplacementText('  Better hook.  ')).toBe('Better hook.');
    expect(extractReplacementText({ result: 'Better hook.' })).toBe('Better hook.');
    expect(extractReplacementText({ replacementText: 'Better hook.' })).toBe('Better hook.');
    expect(extractReplacementText(['Only one'])).toBe('Only one');
  });

  it('rejects malformed / truncated JSON text and wrong-shaped objects instead of publishing garbage', () => {
    expect(extractReplacementText('{"result": "cut o')).toBe('');
    expect(extractReplacementText('[{"a":1}, ')).toBe('');
    expect(extractReplacementText({ unexpected: true, items: [1, 2, 3] })).toBe('');
    expect(extractReplacementText(['a', 'b'])).toBe('');
    expect(extractReplacementText(null)).toBe('');
  });
});

describe('coerceVariantList', () => {
  it('is a 400 ValidationError (not a 500) for bad payloads', () => {
    expect(() => coerceVariantList('nope')).toThrow(ValidationError);
    expect(() => coerceVariantList(['', '  ', null, undefined])).toThrow(ValidationError);
  });
  it('pads partial lists to four slots', () => {
    expect(coerceVariantList(['a', 'b'])).toEqual(['a', 'b', 'b', 'b']);
  });
});

describe('resolveBaseUrl', () => {
  it('uses the override (trailing slash trimmed) or the default', () => {
    expect(resolveBaseUrl('http://127.0.0.1:9100/gemini/v1beta/', 'https://generativelanguage.googleapis.com/v1beta')).toBe('http://127.0.0.1:9100/gemini/v1beta');
    expect(resolveBaseUrl(undefined, 'https://x.example/v1')).toBe('https://x.example/v1');
    expect(resolveBaseUrl('   ', 'https://x.example/v1')).toBe('https://x.example/v1');
  });
});

describe('saveDraftVariants keeps server-owned pipeline metadata', () => {
  let fx: ReturnType<typeof createFakeEnv>;
  beforeEach(() => {
    fx = createFakeEnv();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('a stale client row cannot wipe generation_run_id / pattern columns, and publish_error is cleared', async () => {
    const added = await rpc(worker, fx.env, 'addTopic', { topic: 'Upsert topic', date: '2026-06-15' });
    expect(added.ok, JSON.stringify(added)).toBe(true);
    const stale = added.data as Record<string, any>; // what the browser holds: no run/pattern info

    const sql = (fx.db as unknown as { db: { prepare: (s: string) => { run: (...a: unknown[]) => unknown; get: (...a: unknown[]) => any } } }).db;
    sql.prepare(
      `UPDATE pipeline_state SET generation_run_id = 'run-1', pattern_id = 'week-in-review', pattern_name = 'Week In Review',
         pattern_rationale = 'because', publish_error = 'LinkedIn said no' WHERE topic_id = ?`,
    ).run(stale.topicId);

    const variants = ['One\n\nbody', 'Two\n\nbody', 'Three\n\nbody', 'Four\n\nbody'];
    const saved = await rpc(worker, fx.env, 'saveDraftVariants', { row: stale, variants });
    expect(saved.ok, JSON.stringify(saved)).toBe(true);

    const row = sql.prepare('SELECT * FROM pipeline_state WHERE topic_id = ?').get(stale.topicId);
    expect(row.variant1).toBe(variants[0]);
    expect(row.status).toBe('Drafted');
    expect(row.generation_run_id).toBe('run-1');
    expect(row.pattern_id).toBe('week-in-review');
    expect(row.pattern_name).toBe('Week In Review');
    expect(row.pattern_rationale).toBe('because');
    expect(row.publish_error).toBe('');
    // exactly one row for the topic (the old INSERT OR REPLACE deleted + re-inserted it)
    expect(sql.prepare('SELECT COUNT(*) AS n FROM pipeline_state WHERE topic_id = ?').get(stale.topicId).n).toBe(1);
  });
});

describe('upstream publish failures are typed (never a bare 500)', () => {
  let fx: ReturnType<typeof createFakeEnv>;
  let liStatus = 201;
  beforeEach(() => {
    fx = createFakeEnv();
    liStatus = 201;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes('/v2/ugcPosts')) {
        return liStatus === 201
          ? new Response(JSON.stringify({ id: 'urn:li:share:1' }), { status: 201 })
          : new Response(JSON.stringify({ message: 'upstream said no' }), { status: liStatus });
      }
      return new Response('unexpected ' + url, { status: 500 });
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  async function approvedRow() {
    const added = await rpc(worker, fx.env, 'addTopic', { topic: 'Publish failure topic', date: '2026-06-15' });
    const saved = await rpc(worker, fx.env, 'saveDraftVariants', { row: added.data, variants: ['Body\n\nx', 'B', 'C', 'D'] });
    await rpc(worker, fx.env, 'updateRowStatus', { row: saved.data, status: 'Approved', selectedText: 'Body\n\nx', selectedImageId: '', postTime: '' });
    return { ...saved.data, status: 'Approved', selectedText: 'Body\n\nx' } as Record<string, unknown>;
  }

  it.each([
    [500, 502, 'LINKEDIN_PUBLISH_FAILED'],
    [403, 502, 'LINKEDIN_PUBLISH_FAILED'],
    [429, 429, 'LINKEDIN_RATE_LIMITED'],
  ])('LinkedIn HTTP %i -> %i %s and the row stays Approved', async (upstream, status, code) => {
    const row = await approvedRow();
    liStatus = upstream;
    const res = await rpc(worker, fx.env, 'publishContent', { row, channel: 'linkedin', message: 'Body\n\nx' });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(status);
    expect(res.code).toBe(code);
    const rows = (await rpc(worker, fx.env, 'getRows')).data as Array<Record<string, unknown>>;
    expect(rows.find((r) => r.topicId === row.topicId)?.status).toBe('Approved');
  });

  it('LinkedIn 401 stays the 409 REAUTH_REQUIRED the frontend turns into a "Reconnect LinkedIn" CTA', async () => {
    const row = await approvedRow();
    liStatus = 401;
    const res = await rpc(worker, fx.env, 'publishContent', { row, channel: 'linkedin', message: 'Body\n\nx' });
    expect(res.status).toBe(409);
    expect(res.code).toBe('REAUTH_REQUIRED');
  });
});
