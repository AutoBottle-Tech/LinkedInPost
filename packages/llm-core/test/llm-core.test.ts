import { describe, expect, it, vi } from 'vitest';
import {
  HttpStatusError,
  getProviderLabel,
  isRetryableError,
  llmRefSchema,
  parseRetryAfter,
  withRetry,
} from '../src';

const noSleep = () => Promise.resolve();

describe('llmRefSchema', () => {
  it('rejects empty/whitespace model', () => {
    expect(llmRefSchema.safeParse({ provider: 'gemini', model: '' }).success).toBe(false);
    expect(llmRefSchema.safeParse({ provider: 'gemini', model: '   ' }).success).toBe(false);
    expect(llmRefSchema.safeParse({ provider: 'gemini', model: ' gemini-2.5 ' })).toMatchObject({
      success: true,
      data: { model: 'gemini-2.5' },
    });
  });
});

describe('getProviderLabel', () => {
  it('maps known ids and passes unknown ids through safely', () => {
    expect(getProviderLabel('grok')).toBe('Grok (xAI)');
    expect(getProviderLabel('mystery')).toBe('mystery');
    expect(getProviderLabel('')).toBe('Unknown');
    expect(getProviderLabel('toString')).toBe('toString');
    expect(getProviderLabel(undefined as unknown as string)).toBe('Unknown');
  });
});

describe('parseRetryAfter', () => {
  it('parses seconds and dates', () => {
    expect(parseRetryAfter('2')).toBe(2000);
    expect(parseRetryAfter('Wed, 21 Oct 2015 07:28:05 GMT', Date.parse('Wed, 21 Oct 2015 07:28:00 GMT'))).toBe(5000);
    expect(parseRetryAfter('garbage')).toBeUndefined();
    expect(parseRetryAfter(null)).toBeUndefined();
  });
});

describe('isRetryableError', () => {
  it('classifies', () => {
    expect(isRetryableError(new HttpStatusError('x', { status: 429 }))).toBe(true);
    expect(isRetryableError(new HttpStatusError('x', { status: 503 }))).toBe(true);
    expect(isRetryableError(new HttpStatusError('x', { status: 404 }))).toBe(false);
    expect(isRetryableError(new TypeError('fetch failed'))).toBe(true);
    expect(isRetryableError(new Error('plain'))).toBe(false);
  });
});

describe('withRetry', () => {
  it('retries retryable errors up to maxAttempts then succeeds', async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new HttpStatusError('a', { status: 500 }))
      .mockRejectedValueOnce(new TypeError('net'))
      .mockResolvedValueOnce('ok');
    await expect(withRetry(fn, { sleep: noSleep })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('gives up after max attempts and throws the last error', async () => {
    const fn = vi.fn().mockRejectedValue(new HttpStatusError('boom', { status: 502 }));
    await expect(withRetry(fn, { sleep: noSleep, maxAttempts: 3 })).rejects.toThrow('boom');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('does not retry non-retryable errors', async () => {
    const fn = vi.fn().mockRejectedValue(new HttpStatusError('nope', { status: 400 }));
    await expect(withRetry(fn, { sleep: noSleep })).rejects.toThrow('nope');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('honours Retry-After and exponential backoff with jitter', async () => {
    const delays: number[] = [];
    const fn = vi.fn()
      .mockRejectedValueOnce(new HttpStatusError('rl', { status: 429, retryAfterMs: 3000 }))
      .mockRejectedValueOnce(new HttpStatusError('x', { status: 500 }))
      .mockResolvedValueOnce(1);
    await withRetry(fn, {
      sleep: async (ms) => { delays.push(ms); },
      random: () => 0.5,
      baseDelayMs: 1000,
    });
    expect(delays[0]).toBe(3000); // Retry-After beats 0.5*1000
    expect(delays[1]).toBe(1000); // 0.5 * (1000 * 2^1)
  });

  it('times out an attempt, aborts its signal, and retries', async () => {
    let signals: Array<AbortSignal | undefined> = [];
    const fn = vi.fn(async (signal?: AbortSignal) => {
      signals.push(signal);
      if (fn.mock.calls.length === 1) return new Promise<string>(() => {}); // hangs
      return 'done';
    });
    await expect(withRetry(fn, { timeoutMs: 20, sleep: noSleep })).resolves.toBe('done');
    expect(signals[0]?.aborted).toBe(true);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('maxAttempts 1 means no retry', async () => {
    const fn = vi.fn().mockRejectedValue(new TypeError('net'));
    await expect(withRetry(fn, { maxAttempts: 1, sleep: noSleep })).rejects.toThrow('net');
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
