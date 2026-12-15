import { describe, expect, it, vi } from 'vitest';

vi.mock('./players/patternRepository', () => ({
  loadBundledRepository: () => {
    throw new Error('boom at /srv/app/secret.ts with key=AIzaSyA1234567890123456789012345');
  },
}));

import worker from './index';
import type { Env } from './types';

describe('catch-all', () => {
  it('turns an unexpected throw into a sanitized 500 that carries the request id', async () => {
    const res = await worker.fetch(
      new Request('https://gen.test/v1/patterns', { headers: { Authorization: 'Bearer s', 'X-Request-Id': 'rid-1' } }),
      { WORKER_SHARED_SECRET: 's' } as unknown as Env,
    );
    expect(res.status).toBe(500);
    expect(res.headers.get('X-Request-Id')).toBe('rid-1');
    const text = await res.text();
    expect(text).not.toMatch(/boom|AIza|secret\.ts/);
    expect(JSON.parse(text)).toMatchObject({ requestId: 'rid-1' });
  });
});
