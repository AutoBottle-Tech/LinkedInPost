import { describe, expect, it } from 'vitest';
import { getPublishChecklist } from './publishReadiness';

const byId = (items: ReturnType<typeof getPublishChecklist>, id: string) => items.find((i) => i.id === id);

describe('getPublishChecklist', () => {
  it('fails Instagram without an image and with too many hashtags', () => {
    const text = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ');
    const items = getPublishChecklist({ channel: 'instagram', text, imageUrls: [] });
    expect(byId(items, 'image')?.status).toBe('fail');
    expect(byId(items, 'hashtags')?.status).toBe('fail');
  });

  it('flags length over the limit and warns near it', () => {
    expect(byId(getPublishChecklist({ channel: 'linkedin', text: 'a'.repeat(3001), imageUrls: [] }), 'length')?.status).toBe('fail');
    expect(byId(getPublishChecklist({ channel: 'linkedin', text: 'a'.repeat(2800), imageUrls: [] }), 'length')?.status).toBe('warn');
    expect(byId(getPublishChecklist({ channel: 'linkedin', text: 'hello', imageUrls: [] }), 'length')?.status).toBe('ok');
  });

  it('counts alt text coverage for LinkedIn/Instagram images only', () => {
    const urls = ['a', 'b'];
    expect(byId(getPublishChecklist({ channel: 'linkedin', text: 'x', imageUrls: urls, altByUrl: { a: 'cat' } }), 'alt')?.detail).toMatch(/1 of 2 images have/);
    expect(byId(getPublishChecklist({ channel: 'linkedin', text: 'x', imageUrls: urls, altByUrl: { a: 'c', b: 'd' } }), 'alt')?.status).toBe('ok');
    expect(byId(getPublishChecklist({ channel: 'telegram', text: 'x', imageUrls: urls }), 'alt')).toBeUndefined();
  });

  it('warns on many LinkedIn hashtags and reports connection state', () => {
    const items = getPublishChecklist({ channel: 'linkedin', text: '#a #b #c #d #e #f', imageUrls: [], isChannelConnected: () => false });
    expect(byId(items, 'hashtags')?.status).toBe('warn');
    expect(byId(items, 'connected')?.status).toBe('fail');
  });
});

describe('getPublishChecklist carousel pending', () => {
  it('notes (without blocking) that carousel slides will be attached on publish', () => {
    const items = getPublishChecklist({ channel: 'linkedin', text: 'Hello', imageUrls: [], carouselPending: true });
    const item = items.find((i) => i.id === 'carousel');
    expect(item?.status).toBe('info');
    expect(items.some((i) => i.status === 'fail')).toBe(false);
  });
  it('omits the carousel item when nothing is pending', () => {
    const items = getPublishChecklist({ channel: 'linkedin', text: 'Hello', imageUrls: [] });
    expect(items.some((i) => i.id === 'carousel')).toBe(false);
  });
});
