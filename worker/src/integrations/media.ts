import { ValidationError } from '../errors';

function extractGoogleDriveFileId(url?: string): string | null {
  const value = url?.trim();

  if (!value) {
    return null;
  }

  if (!value.includes('/') && /^[a-zA-Z0-9_-]{20,}$/.test(value)) {
    return value;
  }

  const patterns = [
    /\/file\/d\/([a-zA-Z0-9_-]+)/,
    /[?&]id=([a-zA-Z0-9_-]+)/,
    /\/thumbnail\?id=([a-zA-Z0-9_-]+)/,
  ];

  for (const pattern of patterns) {
    const match = value.match(pattern);
    if (match?.[1]) {
      return match[1];
    }
  }

  return null;
}

export function normalizeDeliveryImageUrl(url?: string): string {
  const value = url?.trim() || '';

  if (!value) {
    return '';
  }

  const driveFileId = extractGoogleDriveFileId(value);
  if (driveFileId) {
    return `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveFileId)}&sz=w1600`;
  }

  return value;
}

function readUInt16BE(u8: Uint8Array, offset: number): number {
  return (u8[offset]! << 8) | u8[offset + 1]!;
}

function readUInt32BE(u8: Uint8Array, offset: number): number {
  return (u8[offset]! << 24) | (u8[offset + 1]! << 16) | (u8[offset + 2]! << 8) | u8[offset + 3]!;
}

/** Best-effort width/height from raster bytes (JPEG / PNG / GIF / WebP). */
export function readRasterImageDimensions(bytes: ArrayBuffer): { width: number; height: number } | null {
  const u8 = new Uint8Array(bytes);
  if (u8.length < 24) {
    return null;
  }

  // PNG
  if (u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47) {
    const width = readUInt32BE(u8, 16);
    const height = readUInt32BE(u8, 20);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  // GIF
  if (u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46) {
    const width = u8[6]! | (u8[7]! << 8);
    const height = u8[8]! | (u8[9]! << 8);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  // JPEG
  if (u8[0] === 0xff && u8[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < u8.length) {
      if (u8[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = u8[offset + 1]!;
      if (
        marker === 0xc0 ||
        marker === 0xc1 ||
        marker === 0xc2 ||
        marker === 0xc3 ||
        marker === 0xc5 ||
        marker === 0xc6 ||
        marker === 0xc7 ||
        marker === 0xc9 ||
        marker === 0xca ||
        marker === 0xcb ||
        marker === 0xcd ||
        marker === 0xce ||
        marker === 0xcf
      ) {
        const height = readUInt16BE(u8, offset + 5);
        const width = readUInt16BE(u8, offset + 7);
        return width > 0 && height > 0 ? { width, height } : null;
      }
      if (marker === 0xd9 || marker === 0xda) {
        break;
      }
      const segLen = readUInt16BE(u8, offset + 2);
      if (segLen < 2) {
        break;
      }
      offset += 2 + segLen;
    }
    return null;
  }

  // WebP (RIFF)
  if (
    u8[0] === 0x52 &&
    u8[1] === 0x49 &&
    u8[2] === 0x46 &&
    u8[3] === 0x46 &&
    u8[8] === 0x57 &&
    u8[9] === 0x45 &&
    u8[10] === 0x42 &&
    u8[11] === 0x50
  ) {
    let pos = 12;
    while (pos + 8 <= u8.length) {
      const chunkId = String.fromCharCode(u8[pos]!, u8[pos + 1]!, u8[pos + 2]!, u8[pos + 3]!);
      const chunkSize = u8[pos + 4]! | (u8[pos + 5]! << 8) | (u8[pos + 6]! << 16) | (u8[pos + 7]! << 24);
      const dataStart = pos + 8;
      if (chunkSize < 0 || dataStart + chunkSize > u8.length) {
        break;
      }

      if (chunkId === 'VP8X' && chunkSize >= 10) {
        const width = 1 + u8[dataStart + 4]! + (u8[dataStart + 5]! << 8) + (u8[dataStart + 6]! << 16);
        const height = 1 + u8[dataStart + 7]! + (u8[dataStart + 8]! << 8) + (u8[dataStart + 9]! << 16);
        return width > 0 && height > 0 ? { width, height } : null;
      }

      if (chunkId === 'VP8 ' && chunkSize >= 10) {
        const i = dataStart;
        if (u8[i + 3] === 0x9d && u8[i + 4] === 0x01 && u8[i + 5] === 0x2a) {
          const width = u8[i + 6]! | ((u8[i + 7]! & 0x3f) << 8);
          const height = (u8[i + 7]! >> 6) | (u8[i + 8]! << 2) | ((u8[i + 9]! & 0x0f) << 10);
          return width > 0 && height > 0 ? { width, height } : null;
        }
      }

      if (chunkId === 'VP8L' && chunkSize >= 5) {
        const i = dataStart + 1;
        const bits = u8[i]! | (u8[i + 1]! << 8) | (u8[i + 2]! << 16) | (u8[i + 3]! << 24);
        const width = (bits & 0x3fff) + 1;
        const height = ((bits >> 14) & 0x3fff) + 1;
        return width > 0 && height > 0 ? { width, height } : null;
      }

      pos = dataStart + chunkSize + (chunkSize % 2);
    }
    return null;
  }

  return null;
}

/**
 * Telegram sendPhoto: each side ≤ 10000px; long/short aspect ratio ≤ 20.
 * @see https://core.telegram.org/bots/api#sendphoto
 */
export function isTelegramCompatiblePhotoDimensions(width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
    return false;
  }
  if (width > 10000 || height > 10000) {
    return false;
  }
  const longEdge = Math.max(width, height);
  const shortEdge = Math.min(width, height);
  return longEdge / shortEdge <= 20;
}

export function rasterBytesQualifyForTelegramPhoto(bytes: ArrayBuffer): boolean {
  const dim = readRasterImageDimensions(bytes);
  if (!dim) {
    return false;
  }
  return isTelegramCompatiblePhotoDimensions(dim.width, dim.height);
}

/** Hard cap for any image we download on behalf of a user (delivery, promote, download). */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_REDIRECTS = 3;

function parseIpv4(host: string): number[] | null {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1, 5).map(Number);
  return parts.every((n) => n >= 0 && n <= 255) ? parts : null;
}

/** True for loopback / private / link-local / metadata addresses and obviously internal hostnames. */
export function isPrivateOrLoopbackHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan')) {
    return true;
  }
  const v4 = parseIpv4(host);
  if (v4) {
    const [a, b] = v4 as [number, number, number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }
  if (host.includes(':')) {
    // IPv6 literal.
    if (host === '::' || host === '::1') return true;
    if (/^f[cd][0-9a-f]{2}:/.test(host)) return true; // fc00::/7 unique local
    if (/^fe[89ab][0-9a-f]:/.test(host)) return true; // fe80::/10 link-local
    const mapped = host.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
    if (mapped) return isPrivateOrLoopbackHost(mapped[1]!);
    return false;
  }
  // Bare single-label names ("intranet", "metadata") cannot be public internet hosts.
  return !host.includes('.');
}

/** Throws unless `url` is an https URL pointing at a public host. Returns the parsed URL. */
let allowLocalImageUrls = false;

/**
 * Local-test escape hatch (env ALLOW_LOCAL_IMAGE_URLS=true, set only by the fake-upstream stack): lets image fetches use
 * plain http and loopback hosts so a local fake image server can be used. Never set in production; default is strict.
 */
export function configureImageFetch(options: { allowLocalUrls?: boolean }): void {
  allowLocalImageUrls = options.allowLocalUrls === true;
}

export function assertSafeImageUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ValidationError('Image URL is not a valid URL.');
  }
  if (allowLocalImageUrls && (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password) {
    return parsed;
  }
  if (parsed.protocol !== 'https:') {
    throw new ValidationError('Only https image URLs are allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new ValidationError('Image URLs must not contain credentials.');
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new ValidationError('Image URL points to a private or loopback address.');
  }
  return parsed;
}

async function readCapped(response: Response, maxBytes: number, noun = 'Image'): Promise<ArrayBuffer> {
  const declared = Number(response.headers.get('content-length') || '');
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new ValidationError(`${noun} is larger than the ${Math.round(maxBytes / (1024 * 1024))}MB limit.`);
  }
  if (!response.body) {
    const buf = await response.arrayBuffer();
    if (buf.byteLength > maxBytes) {
      throw new ValidationError(`${noun} is larger than the ${Math.round(maxBytes / (1024 * 1024))}MB limit.`);
    }
    return buf;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new ValidationError(`${noun} is larger than the ${Math.round(maxBytes / (1024 * 1024))}MB limit.`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out.buffer as ArrayBuffer;
}

/**
 * GET `start` following at most {@link MAX_IMAGE_REDIRECTS} redirects, re-validating every hop with
 * {@link assertSafeImageUrl} so a public URL cannot bounce the Worker onto an internal address.
 */
async function fetchWithSafeRedirects(start: URL, what: string): Promise<Response> {
  let current = start;
  let response: Response | null = null;
  for (let hop = 0; hop <= MAX_IMAGE_REDIRECTS; hop += 1) {
    response = await fetch(current.toString(), { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error(`Failed to fetch ${what} for delivery: redirect ${response.status} without Location.`);
      }
      if (hop === MAX_IMAGE_REDIRECTS) {
        throw new Error(`Failed to fetch ${what} for delivery: too many redirects.`);
      }
      current = assertSafeImageUrl(new URL(location, current).toString());
      continue;
    }
    break;
  }
  if (!response) throw new Error(`Failed to fetch ${what} for delivery: no response`);
  return response;
}

/**
 * Download an image for delivery. SSRF-hardened: https only, public hosts only (each redirect hop is
 * re-validated), image/* content only, capped at {@link MAX_IMAGE_BYTES}.
 */
export async function fetchImageAsset(url: string): Promise<{ bytes: ArrayBuffer; contentType: string }> {
  const response = await fetchWithSafeRedirects(assertSafeImageUrl(normalizeDeliveryImageUrl(url)), 'selected image');

  if (!response.ok) {
    throw new Error(`Failed to fetch selected image for delivery: ${response.status}`);
  }

  const contentType = response.headers.get('content-type') || 'image/jpeg';
  if (!contentType.toLowerCase().startsWith('image/')) {
    throw new Error(`Selected image URL did not return image content. Received ${contentType}.`);
  }

  return {
    bytes: await readCapped(response, MAX_IMAGE_BYTES),
    contentType,
  };
}

export const INSTAGRAM_MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/**
 * Pre-flight check that every URL is a JPEG under 8MB (Instagram Graph requirement).
 * HEAD failures (network, 405, missing headers) are tolerated: we only fail on a
 * positive signal that the file is not a JPEG or is too large.
 */
export async function assertInstagramCompatibleImages(urls: string[]): Promise<void> {
  await Promise.all(
    urls.map(async (url, index) => {
      let response: Response;
      try {
        // Never probe private / loopback / non-https hosts from the Worker (SSRF guard); skip the pre-flight instead.
        assertSafeImageUrl(url);
        response = await fetch(url, { method: 'HEAD', redirect: 'follow' });
      } catch {
        return;
      }
      if (!response || !response.ok) {
        return;
      }
      const contentType = (response.headers.get('content-type') || '').toLowerCase().split(';')[0]!.trim();
      const length = Number(response.headers.get('content-length') || 0);
      const slide = `Slide ${index + 1}`;
      if (contentType.startsWith('image/') && contentType !== 'image/jpeg' && contentType !== 'image/jpg') {
        const kind = contentType.replace('image/', '').toUpperCase();
        throw new Error(`${slide} is a ${kind}; Instagram needs JPEG. Re-export the image as JPEG.`);
      }
      if (Number.isFinite(length) && length > INSTAGRAM_MAX_IMAGE_BYTES) {
        throw new Error(`${slide} is larger than 8MB; Instagram rejects images over 8MB.`);
      }
    }),
  );
}

export const LINKEDIN_MAX_DOCUMENT_BYTES = 100 * 1024 * 1024;

/** Fetches a PDF for native LinkedIn document upload. */
export async function fetchDocumentAsset(url: string): Promise<ArrayBuffer> {
  // Same SSRF guard as images: https + public hosts only (ALLOW_LOCAL_IMAGE_URLS relaxes it for local fakes).
  const response = await fetchWithSafeRedirects(assertSafeImageUrl(url), 'document');
  if (!response.ok) {
    throw new Error(`Failed to fetch document for delivery: ${response.status}`);
  }
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType && !contentType.includes('pdf') && !contentType.includes('octet-stream')) {
    throw new Error(`Document URL did not return a PDF. Received ${contentType}.`);
  }
  try {
    return await readCapped(response, LINKEDIN_MAX_DOCUMENT_BYTES, 'PDF');
  } catch (err) {
    if (err instanceof ValidationError) throw new Error('PDF is larger than LinkedIn allows (100 MB).');
    throw err;
  }
}
