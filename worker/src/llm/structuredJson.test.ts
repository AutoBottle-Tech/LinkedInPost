import { describe, expect, it } from 'vitest';
import { extractJsonObject, parseLlmJson, stripJsonCodeFences } from './structuredJson';

describe('stripJsonCodeFences', () => {
  it('removes json fences and tolerates plain text', () => {
    expect(stripJsonCodeFences('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(stripJsonCodeFences('```\n[1]\n```  ')).toBe('[1]');
    expect(stripJsonCodeFences('  {"a":1} ')).toBe('{"a":1}');
    expect(stripJsonCodeFences(undefined as unknown as string)).toBe('');
  });
});

describe('extractJsonObject', () => {
  it('finds the first balanced object/array in prose', () => {
    expect(extractJsonObject('Here you go: {"a":[1,2]} cheers')).toBe('{"a":[1,2]}');
    expect(extractJsonObject('x [1,{"b":2}] y')).toBe('[1,{"b":2}]');
  });

  it('respects braces inside strings and escapes', () => {
    expect(extractJsonObject('{"t":"a } b \\" {"} tail')).toBe('{"t":"a } b \\" {"}');
  });

  it('returns null when there is none or it is truncated', () => {
    expect(extractJsonObject('no json here')).toBeNull();
    expect(extractJsonObject('{"a":1')).toBeNull();
    expect(extractJsonObject('')).toBeNull();
  });

  it('skips a mismatched candidate and finds the next one', () => {
    expect(extractJsonObject('[ oops } then {"ok":true}')).toBe('{"ok":true}');
  });
});

describe('parseLlmJson', () => {
  it('parses fenced, prefixed and raw JSON', () => {
    expect(parseLlmJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseLlmJson('Sure! {"a":1} Hope that helps')).toEqual({ a: 1 });
    expect(parseLlmJson('[1,2]')).toEqual([1, 2]);
  });

  it('returns undefined for garbage', () => {
    expect(parseLlmJson('nothing')).toBeUndefined();
    expect(parseLlmJson('{"a":')).toBeUndefined();
  });
});
