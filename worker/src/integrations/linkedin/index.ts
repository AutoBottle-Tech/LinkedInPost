import { fetchImageAsset } from '../media';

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

async function failLinkedIn(response: Response, message: string): Promise<never> {
  if (response.status === 401) {
    throw new LinkedInAuthError('LinkedIn access token expired or was revoked. Reconnect LinkedIn in Settings.');
  }
  throw new Error(message);
}

export interface LinkedInPublishRequest {
  accessToken: string;
  personUrn: string;
  text: string;
  /** Single image (legacy) — prefer {@link imageUrls} when multiple. */
  imageUrl?: string;
  /** Multiple images: uses Posts API `multiImage` (2–20). Single image still uses `ugcPosts`. */
  imageUrls?: string[];
  /** Optional per-image alt text aligned with the image list; blank entries fall back to text-derived alt. */
  altTexts?: string[];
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

export async function publishLinkedInPost(request: LinkedInPublishRequest): Promise<{ postId: string | null }> {
  const { urls, alts } = normalizeImageList(request.imageUrl, request.imageUrls, request.altTexts);
  validateLinkedInRequest(request.text, urls.length);
  const altText = altTextFor(request.text);

  if (urls.length > 1) {
    const assets = await Promise.all(
      urls.map((url) => uploadLinkedInImage(request.accessToken, request.personUrn, url)),
    );

    const response = await fetch('https://api.linkedin.com/rest/posts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${request.accessToken}`,
        'Content-Type': 'application/json',
        'X-Restli-Protocol-Version': '2.0.0',
        'Linkedin-Version': LINKEDIN_REST_API_VERSION,
      },
      body: JSON.stringify({
        author: request.personUrn,
        commentary: escapeLinkedInCommentary(request.text),
        visibility: 'PUBLIC',
        distribution: {
          feedDistribution: 'MAIN_FEED',
          targetEntities: [],
          thirdPartyDistributionChannels: [],
        },
        lifecycleState: 'PUBLISHED',
        isReshareDisabledByAuthor: false,
        content: {
          multiImage: {
            images: assets.map((a, i) => ({
              id: a.asset,
              altText: alts[i] || altText,
            })),
          },
        },
      }),
    });

    const postIdHeader = response.headers.get('x-restli-id');
    const payload = (await response.json().catch(() => null)) as LinkedInPublishResponse | null;
    if (!response.ok) {
      const message =
        payload?.message ||
        payload?.errors?.[0]?.message ||
        response.statusText ||
        String(response.status);
      await failLinkedIn(response, `LinkedIn publish failed: ${message}`);
    }

    const postId = postIdHeader ? decodeURIComponent(postIdHeader.trim()) : payload?.id || null;
    return { postId: postId || null };
  }

  const media = urls.length === 1 ? await uploadLinkedInImage(request.accessToken, request.personUrn, urls[0]!) : null;

  const response = await fetch('https://api.linkedin.com/v2/ugcPosts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${request.accessToken}`,
      'Content-Type': 'application/json',
      'X-Restli-Protocol-Version': '2.0.0',
    },
    body: JSON.stringify({
      author: request.personUrn,
      lifecycleState: 'PUBLISHED',
      specificContent: {
        'com.linkedin.ugc.ShareContent': {
          shareCommentary: {
            text: escapeLinkedInCommentary(request.text),
          },
          shareMediaCategory: media ? 'IMAGE' : 'NONE',
          ...(media
            ? {
                media: [
                  {
                    status: 'READY',
                    media: media.asset,
                    title: {
                      text: alts[0] || altText,
                    },
                    description: {
                      text: request.text.slice(0, 200),
                    },
                  },
                ],
              }
            : {}),
        },
      },
      visibility: {
        'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC',
      },
    }),
  });

  const payload = (await response.json().catch(() => null)) as LinkedInPublishResponse | null;
  if (!response.ok) {
    const message = payload?.message || response.statusText || response.status;
    await failLinkedIn(response, `LinkedIn publish failed: ${message}`);
  }

  return {
    postId: payload?.id || null,
  };
}

async function uploadLinkedInImage(accessToken: string, personUrn: string, imageUrl: string): Promise<{ asset: string }> {
  const registerResponse = await fetch('https://api.linkedin.com/v2/assets?action=registerUpload', {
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