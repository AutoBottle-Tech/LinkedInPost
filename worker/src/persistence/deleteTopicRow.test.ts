import { describe, expect, it, vi } from 'vitest';
import { deleteTopicRow } from './deleteTopicRow';

describe('deleteTopicRow', () => {
  it('deletes locally then from the sheet', async () => {
    const order: string[] = [];
    const res = await deleteTopicRow({
      deleteLocal: async () => void order.push('local'),
      deleteSheet: async () => void order.push('sheet'),
    });
    expect(order).toEqual(['local', 'sheet']);
    expect(res).toEqual({ success: true });
  });

  it('skips the sheet when none is connected', async () => {
    expect(await deleteTopicRow({ deleteLocal: async () => undefined })).toEqual({ success: true });
  });

  it('returns success with a warning when Sheets fails after the local delete', async () => {
    const log = vi.fn();
    const res = await deleteTopicRow({
      deleteLocal: async () => undefined,
      deleteSheet: async () => {
        throw new Error('Invalid GOOGLE_SERVICE_ACCOUNT_JSON');
      },
      log,
    });
    expect(res.success).toBe(true);
    expect(res.sheetWarning).toMatch(/Google Sheet/);
    expect(log).toHaveBeenCalledOnce();
  });

  it('still throws when the local delete fails (nothing was removed)', async () => {
    const deleteSheet = vi.fn();
    await expect(
      deleteTopicRow({ deleteLocal: async () => { throw new Error('d1 down'); }, deleteSheet }),
    ).rejects.toThrow('d1 down');
    expect(deleteSheet).not.toHaveBeenCalled();
  });
});
