import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackendApi, isAuthErrorMessage } from './backendApi';

afterEach(() => vi.unstubAllGlobals());

describe('BackendApi error mapping', () => {
  it('maps a non-JSON 401 to an auth error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 401 })));
    const api = new BackendApi('http://localhost:8787');
    const err = await api.bootstrap('t').catch((e: Error) => e);
    expect(isAuthErrorMessage((err as Error).message)).toBe(true);
  });
  it('maps a non-JSON 502 to a temporary outage message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('bad gateway', { status: 502 })));
    const api = new BackendApi('http://localhost:8787');
    const err = await api.bootstrap('t').catch((e: Error) => e);
    expect((err as Error).message).toMatch(/temporarily unavailable/);
  });
});
