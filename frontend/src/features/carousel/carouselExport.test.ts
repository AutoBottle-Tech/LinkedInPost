import { describe, expect, it, vi } from 'vitest';
import type { SheetRow } from '@/services/sheets';
import { fileStem, publishLinkedInDocument, saveLinkedInDocument } from './carouselExport';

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
      saveDocument: vi.fn().mockResolvedValue({ documentUrl: 'https://cdn/x.pdf', documentTitle: 'My deck' }),
    };
    const pdf = new Blob(['%PDF'], { type: 'application/pdf' });
    await publishLinkedInDocument({ api, idToken: 'tok', row, message: 'hi', pdf, title: 'My deck', idempotencyKey: 'pub-1' });
    expect(api.uploadDraftDocument).toHaveBeenCalledWith('tok', pdf, 'my-deck.pdf', 't1');
    expect(api.saveDocument).toHaveBeenCalledWith('tok', 't1', 'https://cdn/x.pdf', 'My deck');
    expect(api.publishContent).toHaveBeenCalledWith('tok', { idempotencyKey: 'pub-1', row, channel: 'linkedin', message: 'hi', documentUrl: 'https://cdn/x.pdf', documentTitle: 'My deck' });
  });
  it('does not publish when the upload returns no url', async () => {
    const api = { uploadDraftDocument: vi.fn().mockResolvedValue({ documentUrl: '' }), publishContent: vi.fn(), saveDocument: vi.fn() };
    await expect(publishLinkedInDocument({ api, idToken: 't', row, message: 'm', pdf: new Blob(), title: 'T' })).rejects.toThrow();
    expect(api.publishContent).not.toHaveBeenCalled();
  });
});

describe('saveLinkedInDocument', () => {
  it('uploads the PDF and persists the url for scheduled publish', async () => {
    const api = {
      uploadDraftDocument: vi.fn().mockResolvedValue({ documentUrl: 'https://cdn/y.pdf' }),
      saveDocument: vi.fn().mockResolvedValue({ documentUrl: 'https://cdn/y.pdf', documentTitle: 'Deck' }),
    };
    const out = await saveLinkedInDocument({ api, idToken: 't', topicId: 't1', pdf: new Blob(['%PDF']), title: 'Deck' });
    expect(api.saveDocument).toHaveBeenCalledWith('t', 't1', 'https://cdn/y.pdf', 'Deck');
    expect(out.documentUrl).toBe('https://cdn/y.pdf');
  });
});
