import { integrationBase } from '../config';
import { assertInstagramCompatibleImages, normalizeDeliveryImageUrl } from '../media';

const INSTAGRAM_GRAPH_VERSION = 'v25.0';
function graphBase(): string {
  return `${integrationBase('INSTAGRAM_GRAPH_BASE')}/${INSTAGRAM_GRAPH_VERSION}`;
}

export const INSTAGRAM_MAX_IMAGES = 10;
export const INSTAGRAM_MAX_CAPTION_CHARS = 2200;
export const INSTAGRAM_MAX_HASHTAGS = 30;

const CONTAINER_POLL_ATTEMPTS = 20;
const CONTAINER_POLL_DELAY_MS = 1500;

/** Access token expired/invalid (Meta error code 190). Callers should mark the connection needs_reauth. */
export class InstagramAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InstagramAuthError';
  }
}

export interface InstagramPublishRequest {
  accessToken: string;
  instagramUserId: string;
  caption: string;
  /** Single image (same as `imageUrls` with one entry). */
  imageUrl?: string;
  /** Ordered public image URLs; 1 = single post, 2–10 = carousel. */
  imageUrls?: string[];
  altText?: string;
  /** Optional per-image alt text aligned with `imageUrls` (or `imageUrl`); blank entries fall back to `altText`. */
  altTexts?: string[];
}

interface InstagramGraphError {
  message?: string;
  code?: number;
  error_subcode?: number;
}

interface InstagramCreateContainerResponse {
  id?: string;
  error?: InstagramGraphError;
}

interface InstagramPublishResponse {
  id?: string;
  error?: InstagramGraphError;
}

interface InstagramContainerStatusResponse {
  status_code?: 'ERROR' | 'EXPIRED' | 'FINISHED' | 'IN_PROGRESS' | 'PUBLISHED';
  status?: string;
  error?: InstagramGraphError;
}

/** Convert a Graph error payload into a readable Error (InstagramAuthError for code 190). */
export function toInstagramError(error: InstagramGraphError | undefined, fallback: string): Error {
  const code = error?.code;
  const sub = error?.error_subcode;
  const raw = String(error?.message || '').trim();
  if (code === 190) {
    return new InstagramAuthError('Instagram access token expired or was revoked. Reconnect Instagram in Settings.');
  }
  if (code === 9007 || sub === 2207027) {
    return new Error('Instagram is still processing the media. Retry in a minute.');
  }
  if (code === 9004 || sub === 2207052) {
    return new Error('Instagram could not download the image. Make sure the image URL is public and is a JPEG under 8MB.');
  }
  return new Error(raw || fallback);
}

function countHashtags(caption: string): number {
  return (caption.match(/(^|\s)#[\p{L}\p{N}_]+/gu) || []).length;
}

function deriveAltText(caption: string): string | undefined {
  const text = caption.replace(/#[\p{L}\p{N}_]+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return undefined;
  const sentence = text.split(/(?<=[.!?])\s/)[0] || text;
  return sentence.slice(0, 100);
}

function resolveInstagramImages(request: InstagramPublishRequest): { urls: string[]; alts: string[] } {
  const urls: string[] = [];
  const alts: string[] = [];
  const list = request.imageUrls && request.imageUrls.length > 0 ? request.imageUrls : request.imageUrl ? [request.imageUrl] : [];
  list.forEach((raw, i) => {
    const u = normalizeDeliveryImageUrl(String(raw || '').trim());
    if (!u) return;
    urls.push(u);
    alts.push(String(request.altTexts?.[i] ?? '').trim().slice(0, 1000));
  });
  return { urls, alts };
}

/** Throws a clear error for anything Instagram would reject, before any Graph call. */
export function validateInstagramRequest(request: InstagramPublishRequest, urls: string[]): void {
  if (urls.length === 0) {
    throw new Error('Add at least one image. Instagram posts need a public image URL.');
  }
  if (urls.length > INSTAGRAM_MAX_IMAGES) {
    throw new Error(`Instagram allows up to ${INSTAGRAM_MAX_IMAGES} images (you have ${urls.length}).`);
  }
  const caption = request.caption || '';
  if (caption.length > INSTAGRAM_MAX_CAPTION_CHARS) {
    throw new Error(`Instagram caption is too long (${caption.length}/${INSTAGRAM_MAX_CAPTION_CHARS} characters).`);
  }
  const tags = countHashtags(caption);
  if (tags > INSTAGRAM_MAX_HASHTAGS) {
    throw new Error(`Instagram allows up to ${INSTAGRAM_MAX_HASHTAGS} hashtags (you have ${tags}).`);
  }
}

export async function publishInstagramPost(request: InstagramPublishRequest): Promise<{ postId: string | null }> {
  const { urls, alts } = resolveInstagramImages(request);
  validateInstagramRequest(request, urls);
  await assertInstagramCompatibleImages(urls);

  const fallbackAlt = (request.altText || '').trim() || deriveAltText(request.caption || '');
  const altFor = (i: number) => alts[i] || fallbackAlt;

  let containerId: string;
  if (urls.length === 1) {
    containerId = await createInstagramSingleImageContainer(
      request.accessToken,
      request.instagramUserId,
      request.caption,
      urls[0]!,
      altFor(0),
    );
  } else {
    containerId = await createInstagramCarouselContainer(request, urls, altFor);
  }

  await waitForContainerReady(containerId, request.accessToken);

  const response = await fetch(`${graphBase()}/${encodeURIComponent(request.instagramUserId)}/media_publish`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      creation_id: containerId,
      access_token: request.accessToken,
    }),
  });

  const payload = (await response.json().catch(() => null)) as InstagramPublishResponse | null;
  if (!response.ok) {
    throw toInstagramError(payload?.error, `Instagram publish failed with status ${response.status}.`);
  }

  return {
    postId: payload?.id || null,
  };
}

async function createInstagramCarouselContainer(
  request: InstagramPublishRequest,
  imageUrls: string[],
  altFor: (index: number) => string | undefined,
): Promise<string> {
  const childIds = await Promise.all(
    imageUrls.map(async (imageUrl, index) => {
      const response = await fetch(`${graphBase()}/${encodeURIComponent(request.instagramUserId)}/media`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          image_url: imageUrl,
          is_carousel_item: true,
          ...(altFor(index) ? { alt_text: altFor(index) } : {}),
          access_token: request.accessToken,
        }),
      });
      const payload = (await response.json().catch(() => null)) as InstagramCreateContainerResponse | null;
      const id = String(payload?.id || '').trim();
      if (!response.ok || !id) {
        const err = toInstagramError(payload?.error, `Instagram carousel item failed with status ${response.status}.`);
        if (err instanceof InstagramAuthError) throw err;
        throw new Error(`Slide ${index + 1}: ${err.message}`);
      }
      await waitForContainerReady(id, request.accessToken, `Slide ${index + 1}`);
      return id;
    }),
  );

  const parentResponse = await fetch(`${graphBase()}/${encodeURIComponent(request.instagramUserId)}/media`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      media_type: 'CAROUSEL',
      children: childIds.join(','),
      caption: request.caption,
      access_token: request.accessToken,
    }),
  });

  const parentPayload = (await parentResponse.json().catch(() => null)) as InstagramCreateContainerResponse | null;
  const containerId = String(parentPayload?.id || '').trim();
  if (!parentResponse.ok || !containerId) {
    throw toInstagramError(parentPayload?.error, `Instagram carousel container failed with status ${parentResponse.status}.`);
  }

  return containerId;
}

async function createInstagramSingleImageContainer(
  accessToken: string,
  instagramUserId: string,
  caption: string,
  imageUrl: string,
  altText?: string,
): Promise<string> {
  const response = await fetch(`${graphBase()}/${encodeURIComponent(instagramUserId)}/media`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      image_url: imageUrl,
      caption,
      ...(altText ? { alt_text: altText } : {}),
      access_token: accessToken,
    }),
  });

  const payload = (await response.json().catch(() => null)) as InstagramCreateContainerResponse | null;
  const containerId = String(payload?.id || '').trim();
  if (!response.ok || !containerId) {
    throw toInstagramError(payload?.error, `Instagram media container creation failed with status ${response.status}.`);
  }

  return containerId;
}

async function waitForContainerReady(containerId: string, accessToken: string, label?: string): Promise<void> {
  const prefix = label ? `${label}: ` : '';
  for (let attempt = 0; attempt < CONTAINER_POLL_ATTEMPTS; attempt += 1) {
    const response = await fetch(
      `${graphBase()}/${encodeURIComponent(containerId)}?fields=status_code,status&access_token=${encodeURIComponent(accessToken)}`,
    );
    const payload = (await response.json().catch(() => null)) as InstagramContainerStatusResponse | null;
    if (!response.ok) {
      const err = toInstagramError(payload?.error, `Instagram container status check failed with status ${response.status}.`);
      if (err instanceof InstagramAuthError) throw err;
      throw new Error(`${prefix}${err.message}`);
    }

    const status = payload?.status_code;
    if (status === 'FINISHED' || status === 'PUBLISHED') {
      return;
    }

    if (status === 'ERROR' || status === 'EXPIRED') {
      const detail = String(payload?.status || '').trim();
      throw new Error(
        `${prefix}Instagram could not process the media (${status.toLowerCase()})${detail ? `: ${detail}` : ''}. Check that the image is a public JPEG under 8MB.`,
      );
    }

    await delay(CONTAINER_POLL_DELAY_MS);
  }

  throw new Error(`${prefix}Instagram is still processing the media, retry shortly`);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
