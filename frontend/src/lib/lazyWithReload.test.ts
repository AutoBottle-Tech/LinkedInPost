import { describe, expect, it } from 'vitest';
import { isChunkLoadError, shouldReloadForChunkError } from './lazyWithReload';

describe('isChunkLoadError', () => {
  it.each([
    'Failed to fetch dynamically imported module: https://x/assets/Page-abc.js',
    'error loading dynamically imported module',
    'Importing a module script failed.',
    'Loading chunk 12 failed.',
    '504 (Outdated Optimize Dep)',
  ])('recognises %s', (message) => {
    expect(isChunkLoadError(new TypeError(message))).toBe(true);
  });

  it('ignores ordinary errors', () => {
    expect(isChunkLoadError(new Error('Request failed with status 500'))).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
  });
});

describe('shouldReloadForChunkError', () => {
  const chunk = new TypeError('Failed to fetch dynamically imported module');
  it('reloads the first time', () => {
    expect(shouldReloadForChunkError(chunk, null, 1_000)).toBe(true);
  });
  it('does not loop: a second failure right after a reload is surfaced', () => {
    expect(shouldReloadForChunkError(chunk, 1_000, 5_000)).toBe(false);
  });
  it('allows another reload after the cooldown (a later deploy)', () => {
    expect(shouldReloadForChunkError(chunk, 1_000, 60_000)).toBe(true);
  });
  it('never reloads for non-chunk errors', () => {
    expect(shouldReloadForChunkError(new Error('boom'), null, 1_000)).toBe(false);
  });
});
