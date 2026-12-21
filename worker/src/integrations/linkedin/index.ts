import { UpstreamError } from '../../errors';
import { integrationBase } from '../config';
import { fetchDocumentAsset, fetchImageAsset } from '../media';

/** Pinned LinkedIn REST API product version (required for `rest/posts` MultiImage). See Microsoft Learn versioning. */
export const LINKEDIN_REST_API_VERSION = '202502';

export const LINKEDIN_MAX_TEXT_CHARS = 3000;
export const LINKEDIN_MAX_IMAGES = 20;

/** Access token rejected (HTTP 401). Callers should mark the connection needs_reauth. */
export class LinkedInAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LinkedInAuthError';
  }
}

/**
 * Backslash-escape LinkedIn "little text" reserved characters so commentary is not
 * truncated or mis-parsed. #hashtags are left intact.
 */
export function escapeLinkedInCommentary(text: string): string {
  return String(text ?? '').replace(/[\\()\[\]{}<>@|~_*]/g, '\\$&');
}

function altTextFor(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const first = clean.split(/(?<=[.!?])\s/)[0] || clean;
  return (first || 'Image').slice(0, 120);
}

function validateLinkedInRequest(text: string, imageCount: number): void {
  if (text.length > LINKEDIN_MAX_TEXT_CHARS) {
    throw new Error(`LinkedIn posts are limited to ${LINKEDIN_MAX_TEXT_CHARS} characters (you have ${text.length}).`);
  }
  if (imageCount > LINKEDIN_MAX_IMAGES) {
    throw new Error(`LinkedIn allows 1 to ${LINKEDIN_MAX_IMAGES} images (you have ${imageCount}).`);
  }
}

/**
 * LinkedIn rejected the call. 401 = token problem (LinkedInAuthError). Every other failure becomes a typed UpstreamError (429 /
 * 502) the UI can show, never a bare 500 INTERNAL_ERROR.
 */
async function failLinkedIn(response: Response, message: string): Promise<never> {
  if (response.status === 401) {
    throw new LinkedInAuthError('LinkedIn access token expired or was revoked. Reconnect LinkedIn in Settings.');
  }
  if (response.status === 429) {
    throw new UpstreamError('LinkedIn is rate limiting this account. Wait a few minutes and try again.', 'LINKEDIN_RATE_LIMITED', 429);
  }
  throw new UpstreamError(message, 'LINKEDIN_PUBLISH_FAILED', 502);
}

export interface LinkedInPublishRequest {
  accessToken: string;
  personUrn: string;
  text: string;
  /** Single image (legacy) — prefer {@link imageUrls} when multiple. */
  imageUrl?: string;
  /** Multiple images: uses Posts API `multiImage` (2–20). Single image uses `media`. */
  imageUrls?: string[];
  /** Optional per-image alt text aligned with the image list; blank entries fall back to text-derived alt. */
  altTexts?: string[];
  /** Public/storage URL of a PDF: published as a native LinkedIn document (swipeable carousel). Takes precedence over images. */
  documentUrl?: string;
  documentTitle?: string;
}

interface LinkedInPublishResponse {
  id?: string;
  message?: string;
  errors?: Array<{ message?: string }>;
}

interface LinkedInRegisterUploadResponse {
  value?: {
    asset?: string;
    uploadMechanism?: {
      'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest'?: {
        uploadUrl?: string;
      };
    };
  };
  message?: string;
}

function normalizeImageList(
  imageUrl: string | undefined,
  imageUrls: string[] | undefined,
  altTexts: string[] | undefined,
): { urls: string[]; alts: string[] } {
  const source = (imageUrls || []).some((u) => String(u || '').trim()) ? imageUrls! : imageUrl ? [imageUrl] : [];
  const urls: string[] = [];
  const alts: string[] = [];
  source.forEach((raw, i) => {
    const u = String(raw || '').trim();
    if (!u) return;
    urls.push(u);
    alts.push(String(altTexts?.[i] ?? '').replace(/\s+/g, ' ').trim().slice(0, 4086));
  });
  return { urls, alts };
}

function restHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
    'X-Restli-Protocol-Version': '2.0.0',
    'Linkedin-Version': LINKEDIN_REST_API_VERSION,
  };
}

/** Pure: body for `rest/posts`. `content` is omitted for text-only posts. */
export function buildLinkedInPostBody(
  personUrn: string,
  text: string,
  content?: Record<string, unknown>,
): Record<string, unknown> {
  return {
    author: personUrn,
    commentary: escapeLinkedInCommentary(text),
    visibility: 'PUBLIC',
    distribution: {
      feedDistribution: 'MAIN_FEED',
      targetEntities: [],
      thirdPartyDistributionChannels: [],
    },
    lifecycleState: 'PUBLISHED',
    isReshareDisabledByAuthor: false,
    ...(content ? { content } : {}),
  };
}

async function createLinkedInRestPost(
  accessToken: string,
  body: Record<string, unknown>,
): Promise<{ postId: string | null }> {
  const response = await fetch(`${integrationBase('LINKEDIN_API_BASE')}/rest/posts`, {
    method: 'POST',
    headers: restHeaders(accessToken),
    body: JSON.stringify(body),
  });
  const postIdHeader = response.headers.get('x-restli-id');
  const payload = (await response.json().catch(() => null)) as LinkedInPublishResponse | null;
  if (!response.ok) {
    const message =
      payload?.message || payload?.errors?.[0]?.message || response.statusText || String(response.status);
    await failLinkedIn(response, `LinkedIn publish failed: ${message}`);
  }
  const postId = postIdHeader ? decodeURIComponent(postIdHeader.trim()) : payload?.id || null;
  return { postId: postId || null };
}

/** Step 1 of the Documents API: reserve an upload URL and a `urn:li:document:*`. */
export async function initializeLinkedInDocumentUpload(
  accessToken: string,
  ownerUrn: string,
): Promise<{ uploadUrl: string; documentUrn: string }> {
  const response = await fetch(`${integrationBase('LINKEDIN_API_BASE')}/rest/documents?action=initializeUpload`, {
    method: 'POST',
    headers: restHeaders(accessToken),
    body: JSON.stringify({ initializeUploadRequest: { owner: ownerUrn } }),
  });
  const payload = (await response.json().catch(() => null)) as
    | { value?: { uploadUrl?: string; document?: string }; message?: string }
    | null;
  if (!response.ok) {
    await failLinkedIn(response, `LinkedIn document initialization failed: ${payload?.message || response.status}`);
  }
  const uploadUrl = payload?.value?.uploadUrl || '';
  const documentUrn = payload?.value?.document || '';
  if (!uploadUrl || !documentUrn) {
    throw new Error('LinkedIn document initialization did not return an upload URL or document URN.');
  }
  return { uploadUrl, documentUrn };
}

/** Step 2: PUT the raw PDF bytes to the upload URL. */
export async function uploadLinkedInDocumentBytes(
  accessToken: string,
  uploadUrl: string,
  bytes: ArrayBuffer | Uint8Array,
): Promise<void> {
  const response = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/octet-stream' },
    body: bytes as BodyInit,
  });
  if (!response.ok) {
    const message = await response.text().catch(() => '');
    await failLinkedIn(response, `LinkedIn document upload failed: ${message || response.status}`);
  }
}

/** Step 3: post that references the document URN (renders as a swipeable PDF carousel). */
export async function publishLinkedInDocumentPost(request: {
  accessToken: string;
  personUrn: string;
  text: string;
  documentUrn: string;
  title: string;
}): Promise<{ postId: string | null }> {
  validateLinkedInRequest(request.text, 0);
  return createLinkedInRestPost(
    request.accessToken,
    buildLinkedInPostBody(request.personUrn, request.text, {
      media: { title: request.title.slice(0, 400) || 'Document', id: request.documentUrn },
    }),
  );
}

/**
 * Full flow: (fetch PDF from `documentUrl` unless `bytes` given), initialize, upload bytes, post.
 * Throws LinkedInAuthError on 401.
 */
export async function publishLinkedInDocument(request: {
  accessToken: string;
  personUrn: string;
  text: string;
  documentUrl?: string;
  documentTitle?: string;
  bytes?: ArrayBuffer | Uint8Array;
}): Promise<{ postId: string | null }> {
  validateLinkedInRequest(request.text, 0);
  const bytes = request.bytes ?? (await fetchDocumentAsset(String(request.documentUrl || '').trim()));
  const title = request.documentTitle?.trim() || altTextFor(request.text);
  const { uploadUrl, documentUrn } = await initializeLinkedInDocumentUpload(request.accessToken, request.personUrn);
  await uploadLinkedInDocumentBytes(request.accessToken, uploadUrl, bytes);
  return publishLinkedInDocumentPost({ accessToken: request.accessToken, personUrn: request.personUrn, text: request.text, documentUrn, title });
}

export async function publishLinkedInPost(request: LinkedInPublishRequest): Promise<{ postId: string | null }> {
  const { urls, alts } = normalizeImageList(request.imageUrl, request.imageUrls, request.altTexts);
  validateLinkedInRequest(request.text, urls.length);
  const altText = altTextFor(request.text);

  if (request.documentUrl?.trim()) {
    return publishLinkedInDocument({ ...request, documentUrl: request.documentUrl.trim() });
  }

  if (urls.length === 0) {
    return createLinkedInRestPost(request.accessToken, buildLinkedInPostBody(request.personUrn, request.text));
  }

  const assets = await Promise.all(urls.map((url) => uploadLinkedInImage(request.accessToken, request.personUrn, url)));

  // Single image: rest/posts `media`; 2+ images: `multiImage` (migrated off the legacy v2/ugcPosts API).
  const content =
    assets.length === 1
      ? { media: { id: assets[0]!.asset, altText: alts[0] || altText } }
      : { multiImage: { images: assets.map((a, i) => ({ id: a.asset, altText: alts[i] || altText })) } };
  return createLinkedInRestPost(request.accessToken, buildLinkedInPostBody(request.personUrn, request.text, content));
}

async function uploadLinkedInImage(accessToken: string, personUrn: string, imageUrl: string): Promise<{ asset: string }> {
  const registerResponse = await fetch(`${integrationBase('LINKEDIN_API_BASE')}/v2/assets?action=registerUpload`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'X-Restli-Protocol-Version': '2.0.0',
    },
    body: JSON.stringify({
      registerUploadRequest: {
        owner: personUrn,
        recipes: ['urn:li:digitalmediaRecipe:feedshare-image'],
        serviceRelationships: [
          {
            relationshipType: 'OWNER',
            identifier: 'urn:li:userGeneratedContent',
          },
        ],
      },
    }),
  });

  const registerPayload = (await registerResponse.json().catch(() => null)) as LinkedInRegisterUploadResponse | null;
  if (!registerResponse.ok) {
    await failLinkedIn(registerResponse, `LinkedIn image registration failed: ${registerPayload?.message || registerResponse.status}`);
  }

  const asset = registerPayload?.value?.asset || '';
  const uploadUrl = registerPayload?.value?.uploadMechanism?.['com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest']?.uploadUrl || '';
  if (!asset || !uploadUrl) {
    throw new Error('LinkedIn image registration did not return an upload URL or asset URN.');
  }

  const imageAsset = await fetchImageAsset(imageUrl);
  let uploadResponse = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': imageAsset.contentType,
    },
    body: imageAsset.bytes,
  });

  if (uploadResponse.status === 401 || uploadResponse.status === 403) {
    uploadResponse = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': imageAsset.contentType,
      },
      body: imageAsset.bytes,
    });
  }

  if (!uploadResponse.ok) {
    const message = await uploadResponse.text();
    throw new Error(`LinkedIn image upload failed: ${message || uploadResponse.status}`);
  }

  return { asset };
}