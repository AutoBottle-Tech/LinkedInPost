import { describe, expect, it } from 'vitest';
import { persistWithRollback } from './useTemplateSelection';

describe('persistWithRollback', () => {
  it('keeps the new selection when persist succeeds', async () => {
    const seen: Array<string | null> = [];
    await persistWithRollback('a', 'b', (id) => seen.push(id), async () => {});
    expect(seen).toEqual(['b']);
  });
  it('rolls back and rethrows when persist fails', async () => {
    const seen: Array<string | null> = [];
    await expect(
      persistWithRollback('a', 'b', (id) => seen.push(id), async () => {
        throw new Error('save failed');
      }),
    ).rejects.toThrow('save failed');
    expect(seen).toEqual(['b', 'a']);
  });
  it('rolls back to null when nothing was selected', async () => {
    const seen: Array<string | null> = [];
    await persistWithRollback(null, 'b', (id) => seen.push(id), () => {
      throw new Error('x');
    }).catch(() => {});
    expect(seen).toEqual(['b', null]);
  });
});
