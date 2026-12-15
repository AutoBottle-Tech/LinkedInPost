import { describe, expect, it } from 'vitest';
import {
  applyReplacement,
  coerceSelectionRange,
  coerceVariantList,
  extractJsonCandidate,
  normalizePlainTextValue,
  normalizeVariantList,
  resolveGenerationTarget,
  tryParseJson,
} from './normalize';

describe('extractJsonCandidate / tryParseJson', () => {
  it('unwraps fenced json blocks', () => {
    expect(extractJsonCandidate('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(extractJsonCandidate('```\n[1,2]\n```')).toBe('[1,2]');
  });

  it('slices the outermost object or array from prose', () => {
    expect(extractJsonCandidate('Sure! {"a":{"b":2}} hope it helps')).toBe('{"a":{"b":2}}');
    expect(extractJsonCandidate('here: [1,2,3] done')).toBe('[1,2,3]');
  });

  it('returns trimmed text when there is no json', () => {
    expect(extractJsonCandidate('  just text  ')).toBe('just text');
  });

  it('parses valid json and falls back to the candidate string', () => {
    expect(tryParseJson('```json\n{"variants":["a"]}\n```')).toEqual({ variants: ['a'] });
    expect(tryParseJson('{not json}')).toBe('{not json}');
  });
});

describe('normalizePlainTextValue', () => {
  it('handles primitives', () => {
    expect(normalizePlainTextValue('  hi ')).toBe('hi');
    expect(normalizePlainTextValue(42)).toBe('42');
    expect(normalizePlainTextValue(false)).toBe('false');
    expect(normalizePlainTextValue(null)).toBe('');
    expect(normalizePlainTextValue(undefined)).toBe('');
  });

  it('joins arrays and drops empties', () => {
    expect(normalizePlainTextValue(['a', '', ' b '])).toBe('a\nb');
  });

  it('prefers well-known keys on objects, then falls back to all values', () => {
    expect(normalizePlainTextValue({ text: 'hello', other: 'x' })).toBe('hello');
    expect(normalizePlainTextValue({ post: 'p' })).toBe('p');
    expect(normalizePlainTextValue({ a: 'one', b: 'two' })).toBe('one\ntwo');
  });
});

describe('normalizeVariantList', () => {
  it('caps arrays at four non-empty variants', () => {
    expect(normalizeVariantList(['a', 'b', '', 'c', 'd', 'e'])).toEqual(['a', 'b', 'c', 'd']);
  });

  it('reads {variants: []} and variantN keyed objects', () => {
    expect(normalizeVariantList({ variants: ['a', 'b'] })).toEqual(['a', 'b']);
    expect(normalizeVariantList({ variant1: 'a', variant3: 'c' })).toEqual(['a', 'c']);
  });

  it('splits numbered plain text into four variants', () => {
    const text = '1. first\n2. second\n3. third\n4. fourth';
    expect(normalizeVariantList(text)).toEqual(['first', 'second', 'third', 'fourth']);
  });

  it('keeps a single block when it is not splittable', () => {
    expect(normalizeVariantList('one post only')).toEqual(['one post only']);
    expect(normalizeVariantList('')).toEqual([]);
  });
});

describe('coerceVariantList', () => {
  it('requires an array', () => {
    expect(() => coerceVariantList('nope')).toThrow(/Missing preview variants/);
  });

  it('returns four filled slots unchanged', () => {
    expect(coerceVariantList(['a', 'b', 'c', 'd'])).toEqual(['a', 'b', 'c', 'd']);
  });

  it('pads with the last non-empty variant', () => {
    expect(coerceVariantList(['a', '', 'b'])).toEqual(['a', 'b', 'b', 'b']);
  });

  it('throws when everything is empty', () => {
    expect(() => coerceVariantList(['', '  ', null, undefined])).toThrow(/non-empty variant/);
  });
});

describe('coerceSelectionRange', () => {
  it('accepts valid ranges and stringifies text', () => {
    expect(coerceSelectionRange({ start: 1, end: 4, text: 'abc' })).toEqual({ start: 1, end: 4, text: 'abc' });
    expect(coerceSelectionRange({ start: '2', end: '3' })).toEqual({ start: 2, end: 3, text: '' });
  });

  it('rejects invalid ranges', () => {
    expect(coerceSelectionRange(null)).toBeNull();
    expect(coerceSelectionRange({ start: -1, end: 2 })).toBeNull();
    expect(coerceSelectionRange({ start: 3, end: 2 })).toBeNull();
    expect(coerceSelectionRange({ start: 1.5, end: 2 })).toBeNull();
    expect(coerceSelectionRange({ start: 'x', end: 2 })).toBeNull();
  });
});

describe('resolveGenerationTarget / applyReplacement', () => {
  const text = 'Hello brave new world';

  it('uses the selection when scope is selection and text is non-blank', () => {
    const r = resolveGenerationTarget(text, 'selection', { start: 6, end: 11, text: 'ignored' });
    expect(r).toEqual({ scope: 'selection', selection: { start: 6, end: 11, text: 'brave' } });
  });

  it('falls back to the whole post for out-of-range, empty or blank selections', () => {
    expect(resolveGenerationTarget(text, 'selection', { start: 0, end: 999, text: '' }).scope).toBe('whole-post');
    expect(resolveGenerationTarget(text, 'selection', { start: 3, end: 3, text: '' }).scope).toBe('whole-post');
    expect(resolveGenerationTarget('a   b', 'selection', { start: 1, end: 4, text: '' }).scope).toBe('whole-post');
    expect(resolveGenerationTarget(text, 'whole-post', { start: 0, end: 5, text: 'Hello' })).toEqual({
      scope: 'whole-post',
      selection: null,
    });
    expect(resolveGenerationTarget(text).selection).toBeNull();
  });

  it('applies replacements to the selection or replaces the whole post', () => {
    expect(applyReplacement(text, 'selection', { start: 6, end: 11, text: 'brave' }, 'bold')).toBe('Hello bold new world');
    expect(applyReplacement(text, 'whole-post', null, 'new')).toBe('new');
    expect(applyReplacement(text, 'selection', null, 'new')).toBe('new');
  });
});
