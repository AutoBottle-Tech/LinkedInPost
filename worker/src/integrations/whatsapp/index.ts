import { integrationBase } from '../config';
import { normalizeDeliveryImageUrl } from '../media';

export interface WhatsAppSendRequest {
  accessToken: string;
  phoneNumberId: string;
  to: string;
  text: string;
  imageUrl?: string;
  /** Each URL is a separate Cloud API message; caption is set only on the first image. */
  imageUrls?: string[];
  /**
   * Approved message template used when the free-form send fails with 131047 (outside the 24h
   * customer-service window). Without it that error is surfaced to the caller.
   */
  template?: WhatsAppTemplate;
}

export interface WhatsAppTemplate {
  name: string;
  /** Default `en_US`. */
  languageCode?: string;
  /** Values for {{1}}, {{2}}... in the template body. Newlines/tabs are collapsed (API restriction). */
  bodyParams?: string[];
}

/** Graph API failure carrying the Meta error code so callers can branch (e.g. 131047). */
export class WhatsAppApiError extends Error {
  code?: number;
  constructor(message: string, code?: number) {
    super(message);
    this.name = 'WhatsAppApiError';
    this.code = code;
  }
}

export const WHATSAPP_OUTSIDE_WINDOW_CODE = 131047;

/** Pure: Cloud API payload for a template message. */
export function buildWhatsAppTemplateBody(to: string, template: WhatsAppTemplate): Record<string, unknown> {
  const params = (template.bodyParams || []).map((p) => ({
    type: 'text',
    text: String(p ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {5,}/g, '    ').trim().slice(0, 1024) || '-',
  }));
  return {
    messaging_product: 'whatsapp',
    to,
    type: 'template',
    template: {
      name: template.name,
      language: { code: template.languageCode || 'en_US' },
      ...(params.length ? { components: [{ type: 'body', parameters: params }] } : {}),
    },
  };
}

export const WHATSAPP_CAPTION_LIMIT = 1024;
export const WHATSAPP_TEXT_LIMIT = 4096;

/** Converts Markdown **bold** to WhatsApp *bold*. Pure function. */
export function markdownToWhatsApp(text: string): string {
  return String(text ?? '').replace(/\*\*([^*\n](?:[^*\n]|\*(?!\*))*?)\*\*/g, '*$1*');
}

/** Maps WhatsApp Graph errors to actionable messages. */
export function formatWhatsAppError(error: { message?: string; code?: number } | undefined, status: number): string {
  const code = error?.code;
  const message = String(error?.message || '').trim();
  if (code === 190) {
    return 'WhatsApp access token expired. Reconnect WhatsApp in Settings.';
  }
  if (code === 131047) {
    return 'Recipient must message your number first (24h window).';
  }
  if (code === 131030) {
    return 'That phone number is not in the allowed recipient list for this WhatsApp account.';
  }
  return message || `WhatsApp delivery failed with status ${status}.`;
}

interface WhatsAppGraphResponse {
  error?: {
    message?: string;
    code?: number;
  };
  messages?: Array<{
    id?: string;
  }>;
}

function resolveWhatsAppImageUrls(request: WhatsAppSendRequest): string[] {
  const fromList = (request.imageUrls || [])
    .map((u) => normalizeDeliveryImageUrl(String(u || '').trim()))
    .filter((u): u is string => Boolean(u));
  if (fromList.length > 0) {
    return fromList;
  }
  const one = request.imageUrl ? normalizeDeliveryImageUrl(request.imageUrl) : undefined;
  return one ? [one] : [];
}

async function postWhatsAppMessage(
  request: WhatsAppSendRequest,
  body: Record<string, unknown>,
): Promise<string | null> {
  const response = await fetch(`${integrationBase('WHATSAPP_GRAPH_BASE')}/v22.0/${encodeURIComponent(request.phoneNumberId)}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${request.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const payload = (await response.json().catch(() => null)) as WhatsAppGraphResponse | null;
  if (!response.ok) {
    throw new WhatsAppApiError(formatWhatsAppError(payload?.error, response.status), payload?.error?.code);
  }

  return payload?.messages?.[0]?.id || null;
}

export async function sendWhatsAppMessage(request: WhatsAppSendRequest): Promise<{ messageId: string | null }> {
  try {
    return await sendWhatsAppFreeForm(request);
  } catch (error) {
    if (
      request.template?.name &&
      error instanceof WhatsAppApiError &&
      error.code === WHATSAPP_OUTSIDE_WINDOW_CODE
    ) {
      const id = await postWhatsAppMessage(request, buildWhatsAppTemplateBody(request.to, request.template));
      return { messageId: id };
    }
    throw error;
  }
}

/** Short clearly-labelled test message (free-form, falling back to the template outside the 24h window). */
export async function sendWhatsAppTestMessage(
  request: Omit<WhatsAppSendRequest, 'text'> & { text?: string },
): Promise<{ messageId: string | null }> {
  return sendWhatsAppMessage({
    ...request,
    imageUrl: undefined,
    imageUrls: undefined,
    text: request.text?.trim() || 'Test message from LinkedInPost: your channel is connected. You can ignore this message.',
  });
}

async function sendWhatsAppFreeForm(request: WhatsAppSendRequest): Promise<{ messageId: string | null }> {
  const urls = resolveWhatsAppImageUrls(request);

  if (urls.length === 0) {
    const lastId = await postWhatsAppMessage(request, {
      messaging_product: 'whatsapp',
      to: request.to,
      type: 'text',
      text: {
        body: markdownToWhatsApp(request.text),
        preview_url: true,
      },
    });
    return { messageId: lastId };
  }

  const text = markdownToWhatsApp(request.text || '');
  const captionFits = text.length <= WHATSAPP_CAPTION_LIMIT;
  let lastId: string | null = null;
  for (let i = 0; i < urls.length; i += 1) {
    const link = urls[i]!;
    const caption = i === 0 && captionFits ? text : '';
    lastId = await postWhatsAppMessage(request, {
      messaging_product: 'whatsapp',
      to: request.to,
      type: 'image',
      image: caption
        ? {
            link,
            caption,
          }
        : {
            link,
          },
    });
  }

  if (!captionFits) {
    for (const chunk of chunkWhatsAppText(text)) {
      lastId = await postWhatsAppMessage(request, {
        messaging_product: 'whatsapp',
        to: request.to,
        type: 'text',
        text: { body: chunk, preview_url: true },
      });
    }
  }

  return { messageId: lastId };
}

function chunkWhatsAppText(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > WHATSAPP_TEXT_LIMIT) {
    const window = rest.slice(0, WHATSAPP_TEXT_LIMIT);
    let cut = Math.max(window.lastIndexOf('\n'), window.lastIndexOf(' '));
    if (cut < WHATSAPP_TEXT_LIMIT * 0.5) cut = WHATSAPP_TEXT_LIMIT;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest.trim()) out.push(rest);
  return out;
}
