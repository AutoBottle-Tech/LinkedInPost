import { describe, expect, it } from 'vitest';
import { GOOGLE_MODEL_DEFAULT, resolveAllowedGoogleModelIds, resolveEffectiveGoogleModel } from './google-model-policy';

describe('resolveAllowedGoogleModelIds', () => {
  it('defaults when unset or empty', () => {
    expect(resolveAllowedGoogleModelIds({})).toEqual([GOOGLE_MODEL_DEFAULT]);
    expect(resolveAllowedGoogleModelIds({ allowedGoogleModels: [] })).toEqual([GOOGLE_MODEL_DEFAULT]);
    expect(resolveAllowedGoogleModelIds({ allowedGoogleModels: ['', '  '] })).toEqual([GOOGLE_MODEL_DEFAULT]);
  });

  it('trims and dedupes', () => {
    expect(resolveAllowedGoogleModelIds({ allowedGoogleModels: [' a ', 'a', 'b'] })).toEqual(['a', 'b']);
  });
});

describe('resolveEffectiveGoogleModel', () => {
  const cfg = { googleModel: 'b', allowedGoogleModels: ['a', 'b'] };

  it('prefers the requested model when allowed', () => {
    expect(resolveEffectiveGoogleModel(cfg, 'a')).toBe('a');
  });

  it('falls back to stored, then first allowed, then default', () => {
    expect(resolveEffectiveGoogleModel(cfg, 'zzz')).toBe('b');
    expect(resolveEffectiveGoogleModel(cfg, null)).toBe('b');
    expect(resolveEffectiveGoogleModel({ googleModel: 'nope', allowedGoogleModels: ['a'] }, undefined)).toBe('a');
    expect(resolveEffectiveGoogleModel({}, 'x')).toBe(GOOGLE_MODEL_DEFAULT);
  });
});
