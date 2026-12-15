import { describe, expect, it } from 'vitest';
import { diffLines } from './lineDiff';

describe('diffLines', () => {
  it('marks identical text as same', () => {
    expect(diffLines('a\nb', 'a\nb')).toEqual([
      { kind: 'same', line: 'a' },
      { kind: 'same', line: 'b' },
    ]);
  });

  it('detects added and removed lines', () => {
    expect(diffLines('a\nb\nc', 'a\nc\nd')).toEqual([
      { kind: 'same', line: 'a' },
      { kind: 'remove', line: 'b' },
      { kind: 'same', line: 'c' },
      { kind: 'add', line: 'd' },
    ]);
  });

  it('handles empty inputs', () => {
    expect(diffLines('', 'x')).toEqual([
      { kind: 'add', line: 'x' },
      { kind: 'remove', line: '' },
    ]);
    expect(diffLines('', '')).toEqual([{ kind: 'same', line: '' }]);
  });

  it('reconstructs both sides from the diff', () => {
    const a = 'one\ntwo\nthree\nfour';
    const b = 'one\n2\nthree\nfive\nsix';
    const rows = diffLines(a, b);
    expect(rows.filter((r) => r.kind !== 'add').map((r) => r.line).join('\n')).toBe(a);
    expect(rows.filter((r) => r.kind !== 'remove').map((r) => r.line).join('\n')).toBe(b);
  });
});
