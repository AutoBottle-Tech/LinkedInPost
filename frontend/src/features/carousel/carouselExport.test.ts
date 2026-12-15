import { describe, expect, it, vi } from 'vitest';
import type { SheetRow } from '@/services/sheets';
import { fileStem, publishLinkedInDocument } from './carouselExport';

describe('fileStem', () => {
  it('slugifies and falls back', () => {
    expect(fileStem('Why small teams ship faster!')).toBe('why-small-teams-ship-faster');
    expect(fileStem('???')).toBe('carousel');
  });
});

describe('publishLinkedInDocument', () => {
  const row = { topicId: 't1', topic: 'x' } as SheetRow;
  it('uploads the PDF then publishes with documentUrl and title', async () => {
    const api = {
      uploadDraftDocument: vi.fn().mockResolvedValue({ documentUrl: 'https://cdn/x.pdf' }),
      publishContent: vi.fn().mockResolvedValue({ success: true }),
    };
    const pdf = new Blob(['%PDF'], { type: 'application/pdf' });
    await publishLinkedInDocument({ api, idToken: 'tok', row, message: 'hi', pdf, title: 'My deck' });
    expect(api.uploadDraftDocument).toHaveBeenCalledWith('tok', pdf, 'my-deck.pdf', 't1');
    expect(api.publishContent).toHaveBeenCalledWith('tok', { row, channel: 'linkedin', message: 'hi', documentUrl: 'https://cdn/x.pdf', documentTitle: 'My deck' });
  });
  it('does not publish when the upload returns no url', async () => {
    const api = { uploadDraftDocument: vi.fn().mockResolvedValue({ documentUrl: '' }), publishContent: vi.fn() };
    await expect(publishLinkedInDocument({ api, idToken: 't', row, message: 'm', pdf: new Blob(), title: 'T' })).rejects.toThrow();
    expect(api.publishContent).not.toHaveBeenCalled();
  });
});
