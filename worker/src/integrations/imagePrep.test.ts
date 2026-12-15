import { describe, expect, it, vi } from 'vitest';
import { isGoogleDriveImageUrl } from './media';
import { prepareImagesForChannel } from './imagePrep';

const bytes = new Uint8Array([1, 2, 3]).buffer;
const DRIVE = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view';

describe('isGoogleDriveImageUrl', () => {
  it('detects Drive links only', () => {
    expect(isGoogleDriveImageUrl(DRIVE)).toBe(true);
    expect(isGoogleDriveImageUrl('https://drive.google.com/thumbnail?id=abc123&sz=w1600')).toBe(true);
    expect(isGoogleDriveImageUrl('https://storage.googleapis.com/b/o.jpg')).toBe(false);
    expect(isGoogleDriveImageUrl('not a url')).toBe(false);
  });
});

describe('prepareImagesForChannel', () => {
  it('promotes Drive images to workspace storage (linkedin) and leaves others untouched', async () => {
    const upload = vi.fn(async () => 'https://storage.example/promoted.jpg');
    const fetchAsset = vi.fn(async () => ({ bytes, contentType: 'image/jpeg' }));
    const out = await prepareImagesForChannel([DRIVE, 'https://cdn.example/a.png'], 'linkedin', { upload, fetchAsset });
    expect(out).toEqual(['https://storage.example/promoted.jpg', 'https://cdn.example/a.png']);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(fetchAsset).toHaveBeenCalledWith(DRIVE);
  });

  it('instagram: non-JPEG Drive image without an encoder gives an actionable error', async () => {
    const upload = vi.fn();
    const fetchAsset = vi.fn(async () => ({ bytes, contentType: 'image/png' }));
    await expect(prepareImagesForChannel([DRIVE], 'instagram', { upload, fetchAsset })).rejects.toThrow(/Slide 1 is a PNG; Instagram needs JPEG/);
    expect(upload).not.toHaveBeenCalled();
  });

  it('instagram: re-encodes non-JPEG via the Images binding and uploads JPEG', async () => {
    const upload = vi.fn(async (_b: ArrayBuffer, ct: string) => `https://storage.example/x.${ct === 'image/jpeg' ? 'jpg' : 'bin'}`);
    const fetchAsset = vi.fn(async () => ({ bytes, contentType: 'image/webp' }));
    const images = {
      input: () => ({ output: async () => ({ image: () => new Response(new Uint8Array([9, 9]).buffer).body! }) }),
    } as unknown as ImagesBinding;
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200, headers: { 'content-type': 'image/webp' } })) as unknown as typeof fetch;
    const out = await prepareImagesForChannel(['https://cdn.example/a.webp'], 'instagram', { upload, fetchAsset, images, fetchImpl });
    expect(out).toEqual(['https://storage.example/x.jpg']);
    expect(upload.mock.calls[0]![1]).toBe('image/jpeg');
    expect(new Uint8Array(upload.mock.calls[0]![0]!)).toEqual(new Uint8Array([9, 9]));
  });

  it('instagram: JPEG and unknown HEAD results pass through for the later compatibility check', async () => {
    const upload = vi.fn();
    const fetchAsset = vi.fn();
    const jpeg = vi.fn(async () => new Response(null, { status: 200, headers: { 'content-type': 'image/jpeg' } })) as unknown as typeof fetch;
    expect(await prepareImagesForChannel(['https://cdn.example/a.jpg'], 'instagram', { upload, fetchAsset, fetchImpl: jpeg })).toEqual(['https://cdn.example/a.jpg']);
    const down = vi.fn(async () => { throw new Error('net'); }) as unknown as typeof fetch;
    expect(await prepareImagesForChannel(['https://cdn.example/b.png'], 'instagram', { upload, fetchAsset, fetchImpl: down })).toEqual(['https://cdn.example/b.png']);
    expect(upload).not.toHaveBeenCalled();
  });
});
