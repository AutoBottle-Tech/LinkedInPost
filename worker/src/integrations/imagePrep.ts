import { fetchImageAsset, isGoogleDriveImageUrl } from './media';

/**
 * Publish-time image preparation.
 *  - Drive-sourced images (drive.google.com links) are not reliably fetchable by LinkedIn/Instagram, so they are
 *    copied into workspace storage and the stored URL replaces the Drive link.
 *  - Instagram only accepts JPEG. Workers have no built-in image encoder, so non-JPEG images are re-encoded only
 *    when the optional Cloudflare Images binding (`env.IMAGES`) is configured. Otherwise we fail with an actionable
 *    error and the frontend should convert to JPEG (canvas.toBlob('image/jpeg')) before upload.
 */
export interface ImagePrepDeps {
  upload: (bytes: ArrayBuffer, contentType: string, ordinal: number) => Promise<string>;
  /** Optional Cloudflare Images binding (wrangler `images: { binding: "IMAGES" }`). */
  images?: ImagesBinding;
  fetchImpl?: typeof fetch;
  fetchAsset?: typeof fetchImageAsset;
}

const isJpeg = (ct: string): boolean => /^image\/jpe?g$/i.test(ct.split(';')[0]!.trim());

export function nonJpegMessage(slide: number, contentType: string): string {
  const kind = contentType.split(';')[0]!.replace('image/', '').toUpperCase() || 'image';
  return `Slide ${slide} is a ${kind}; Instagram needs JPEG. Re-export it as JPEG, or re-add it in the editor (it is converted to JPEG on upload).`;
}

export async function convertToJpeg(images: ImagesBinding, bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const stream = new Response(bytes).body!;
  const result = await images.input(stream).output({ format: 'image/jpeg', quality: 90 });
  return new Response(result.image()).arrayBuffer();
}

export async function prepareImagesForChannel(
  urls: string[],
  channel: string,
  deps: ImagePrepDeps,
): Promise<string[]> {
  const doFetch = deps.fetchImpl ?? fetch;
  const fetchAsset = deps.fetchAsset ?? fetchImageAsset;
  const out: string[] = [];
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i]!;
    const slide = i + 1;
    const drive = isGoogleDriveImageUrl(url);
    let asset: { bytes: ArrayBuffer; contentType: string } | null = null;
    if (drive) {
      try {
        asset = await fetchAsset(url);
      } catch {
        throw new Error(`Slide ${slide} is a Google Drive image we could not download. Make the file public or re-add the image in the editor.`);
      }
    } else if (channel === 'instagram') {
      // Only fetch the body when a HEAD positively says the image is not a JPEG and we can convert it.
      let ct = '';
      try {
        const head = await doFetch(url, { method: 'HEAD', redirect: 'follow' });
        if (head.ok) ct = (head.headers.get('content-type') || '').toLowerCase();
      } catch {
        // Tolerated: assertInstagramCompatibleImages repeats the check later.
      }
      if (ct.startsWith('image/') && !isJpeg(ct) && deps.images) asset = await fetchAsset(url);
    }
    if (!asset) {
      out.push(url);
      continue;
    }
    let { bytes, contentType } = asset;
    if (channel === 'instagram' && !isJpeg(contentType)) {
      if (!deps.images) throw new Error(nonJpegMessage(slide, contentType));
      bytes = await convertToJpeg(deps.images, bytes);
      contentType = 'image/jpeg';
    }
    out.push(await deps.upload(bytes, contentType, 60 + i));
  }
  return out;
}
