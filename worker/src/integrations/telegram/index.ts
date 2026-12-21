import {
  fetchImageAsset,
  normalizeDeliveryImageUrl,
  rasterBytesQualifyForTelegramPhoto,
} from '../media';

import { integrationBase } from '../config';

export interface TelegramSendRequest {
  botToken: string;
  chatId: string;
  text: string;
  imageUrl?: string;
  /** 2–10 photos sent as an album via `sendMediaGroup` (caption on first only). */
  imageUrls?: string[];
}

export interface TelegramChatVerificationRequest {
  botToken: string;
  chatId: string;
}

export interface TelegramChatVerificationResult {
  chatId: string;
  title: string;
  username: string;
  type: string;
}

interface TelegramApiResponse {
  ok?: boolean;
  description?: string;
  result?: {
    message_id?: number;
  } | Array<{ message_id?: number }>;
}

interface TelegramGetChatResult {
  id?: number | string;
  title?: string;
  username?: string;
  type?: string;
  first_name?: string;
  last_name?: string;
}

interface TelegramGetChatResponse {
  ok?: boolean;
  description?: string;
  result?: TelegramGetChatResult;
}

export const TELEGRAM_CAPTION_LIMIT = 1024;
export const TELEGRAM_MESSAGE_LIMIT = 4096;

/** Remove bot tokens (`/bot<id>:<secret>`) from any string before it reaches logs or users. */
export function redactTelegramSecrets(value: string): string {
  return String(value ?? '').replace(/bot[0-9]+:[A-Za-z0-9_-]+/g, 'bot***').replace(/\/bot[^/\s]+/g, '/bot***');
}

function escapeTelegramHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Converts **bold** to Telegram HTML (<b>) and escapes everything else. Pure function. */
export function markdownToTelegramHtml(text: string): string {
  return escapeTelegramHtml(String(text ?? '')).replace(/\*\*([^*\n](?:[^*\n]|\*(?!\*))*?)\*\*/g, '<b>$1</b>');
}

/** Visible length of text once **bold** markers are removed. */
function plainLength(text: string): number {
  return text.replace(/\*\*([^*\n]+?)\*\*/g, '$1').length;
}

/** Splits text into chunks of at most `limit` chars, preferring paragraph/line/space boundaries. */
export function chunkText(text: string, limit: number): string[] {
  const out: string[] = [];
  let rest = String(text ?? '');
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    let cut = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf(' '));
    if (cut < limit * 0.5) cut = limit;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest.trim()) out.push(rest);
  return out;
}

function formatTelegramApiError(description: string | undefined, chatId: string, fallbackStatus: number, action: string): string {
  const message = redactTelegramSecrets(String(description || '').trim());
  if (/unauthorized|token.*(invalid|not valid)|not found: bot/i.test(message) || fallbackStatus === 401) {
    return 'Bot token is invalid. Replace it in Settings.';
  }
  if (/bot was blocked|bot was kicked|kicked from|bot is not a member|have no rights to send/i.test(message)) {
    return 'The bot was blocked or removed from that chat. Add it back (as admin for channels) and try again.';
  }
  if (/not enough rights|need administrator rights|CHAT_WRITE_FORBIDDEN|CHAT_ADMIN_REQUIRED/i.test(message)) {
    return 'The bot does not have permission to post there. Make it an admin with "Post messages" rights.';
  }
  if (/message is too long|caption is too long/i.test(message)) {
    return 'The message is too long for Telegram. Shorten the text and try again.';
  }
  if (/chat not found/i.test(message)) {
    if (chatId.startsWith('@')) {
      return 'Telegram could not find that chat. Use @channelusername only for public channels or supergroups. Personal usernames and bot usernames are not valid delivery targets. For a person or private chat, start the bot first and use the numeric chat ID.';
    }

    return 'Telegram could not find that chat. Make sure the bot has been started by the user or added to the target group/channel, then use that numeric chat ID.';
  }

  return message || `Telegram ${action} failed with status ${fallbackStatus}.`;
}

/** fetch wrapper that never leaks the bot token through thrown network errors. */
async function telegramFetch(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    throw new Error(`Telegram request failed: ${redactTelegramSecrets(error instanceof Error ? error.message : String(error))}`);
  }
}

async function sendTelegramTextMessages(botToken: string, chatId: string, text: string): Promise<string | null> {
  let firstId: string | null = null;
  for (const chunk of chunkText(text, TELEGRAM_MESSAGE_LIMIT)) {
    let response = await telegramFetch(`${integrationBase('TELEGRAM_API_BASE')}/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: markdownToTelegramHtml(chunk),
        parse_mode: 'HTML',
        disable_web_page_preview: false,
      }),
    });
    let payload = (await response.json().catch(() => null)) as TelegramApiResponse | null;
    if ((!response.ok || !payload?.ok) && /parse entities/i.test(String(payload?.description || ''))) {
      response = await telegramFetch(`${integrationBase('TELEGRAM_API_BASE')}/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: chunk, disable_web_page_preview: false }),
      });
      payload = (await response.json().catch(() => null)) as TelegramApiResponse | null;
    }
    if (!response.ok || !payload?.ok) {
      throw new Error(formatTelegramApiError(payload?.description, chatId, response.status, 'delivery'));
    }
    const r = payload.result as { message_id?: number } | undefined;
    if (firstId == null && r?.message_id) firstId = String(r.message_id);
  }
  return firstId;
}

function resolveTelegramPhotoUrls(request: TelegramSendRequest): string[] {
  const fromList = (request.imageUrls || [])
    .map((u) => normalizeDeliveryImageUrl(String(u || '').trim()))
    .filter((u): u is string => Boolean(u));
  if (fromList.length > 0) {
    return fromList.slice(0, 10);
  }
  const one = request.imageUrl ? normalizeDeliveryImageUrl(request.imageUrl) : undefined;
  return one ? [one] : [];
}

/** Telegram fetches URL-based photos from its own servers; many origins (e.g. GCS) block or fail for those requests. Upload bytes from the worker instead. */
function imageFilenameForTelegram(index: number, contentType: string): string {
  const ct = contentType.toLowerCase();
  if (ct.includes('png')) {
    return `photo${index}.png`;
  }
  if (ct.includes('webp')) {
    return `photo${index}.webp`;
  }
  if (ct.includes('gif')) {
    return `photo${index}.gif`;
  }
  return `photo${index}.jpg`;
}

async function fetchTelegramImageParts(
  urls: string[],
): Promise<Array<{ bytes: ArrayBuffer; blob: Blob; filename: string }>> {
  const out: Array<{ bytes: ArrayBuffer; blob: Blob; filename: string }> = [];
  for (let i = 0; i < urls.length; i += 1) {
    const { bytes, contentType } = await fetchImageAsset(urls[i]!);
    const filename = imageFilenameForTelegram(i, contentType);
    out.push({ bytes, blob: new Blob([bytes], { type: contentType }), filename });
  }
  return out;
}

async function postTelegramForm(
  botToken: string,
  method: 'sendPhoto' | 'sendDocument' | 'sendMediaGroup',
  form: FormData,
  chatId: string,
): Promise<TelegramApiResponse | null> {
  const response = await telegramFetch(`${integrationBase('TELEGRAM_API_BASE')}/bot${botToken}/${method}`, {
    method: 'POST',
    body: form,
  });
  const payload = (await response.json().catch(() => null)) as TelegramApiResponse | null;
  if (!response.ok || !payload?.ok) {
    throw new Error(formatTelegramApiError(payload?.description, chatId, response.status, 'delivery'));
  }
  return payload;
}

export async function sendTelegramMessage(request: TelegramSendRequest): Promise<{ messageId: string | null }> {
  const urls = resolveTelegramPhotoUrls(request);

  if (urls.length === 0) {
    return { messageId: await sendTelegramTextMessages(request.botToken, request.chatId, request.text) };
  }

  const captionFits = plainLength(request.text || '') <= TELEGRAM_CAPTION_LIMIT;
  const caption = captionFits ? request.text : '';
  let mediaId: string | null = null;

  if (urls.length === 1) {
    const [{ bytes, blob, filename }] = await fetchTelegramImageParts(urls);
    const asPhoto = rasterBytesQualifyForTelegramPhoto(bytes);
    const form = new FormData();
    form.append('chat_id', request.chatId);
    form.append(asPhoto ? 'photo' : 'document', blob, filename);
    if (caption) {
      form.append('caption', markdownToTelegramHtml(caption));
      form.append('parse_mode', 'HTML');
    }

    const payload = await postTelegramForm(
      request.botToken,
      asPhoto ? 'sendPhoto' : 'sendDocument',
      form,
      request.chatId,
    );
    const r = payload?.result as { message_id?: number } | undefined;
    mediaId = r?.message_id ? String(r.message_id) : null;
  } else {
    const parts = await fetchTelegramImageParts(urls);
    const allAsPhotos = parts.every((p) => rasterBytesQualifyForTelegramPhoto(p.bytes));

    if (allAsPhotos) {
      const media = parts.map((_, index) => {
        const base = { type: 'photo' as const, media: `attach://photo${index}` };
        return index === 0 && caption
          ? { ...base, caption: markdownToTelegramHtml(caption), parse_mode: 'HTML' as const }
          : base;
      });

      const form = new FormData();
      form.append('chat_id', request.chatId);
      form.append('media', JSON.stringify(media));
      parts.forEach((b, index) => {
        form.append(`photo${index}`, b.blob, b.filename);
      });

      const payload = await postTelegramForm(request.botToken, 'sendMediaGroup', form, request.chatId);
      const results = payload?.result;
      const firstId = Array.isArray(results) ? results[0]?.message_id : results?.message_id;
      mediaId = firstId != null ? String(firstId) : null;
    } else {
      for (let i = 0; i < parts.length; i += 1) {
        const { blob, filename } = parts[i]!;
        const form = new FormData();
        form.append('chat_id', request.chatId);
        form.append('document', blob, filename);
        if (i === 0 && caption) {
          form.append('caption', markdownToTelegramHtml(caption));
          form.append('parse_mode', 'HTML');
        }
        const payload = await postTelegramForm(request.botToken, 'sendDocument', form, request.chatId);
        const r = payload?.result as { message_id?: number } | undefined;
        if (r?.message_id != null) {
          mediaId = String(r.message_id);
        }
      }
    }
  }

  // Caption too long for Telegram: media went out bare, send the full text as normal message(s).
  if (!captionFits && request.text.trim()) {
    const textId = await sendTelegramTextMessages(request.botToken, request.chatId, request.text);
    return { messageId: mediaId ?? textId };
  }

  return { messageId: mediaId };
}

export async function verifyTelegramChat(request: TelegramChatVerificationRequest): Promise<TelegramChatVerificationResult> {
  const params = new URLSearchParams({ chat_id: request.chatId });
  const response = await telegramFetch(`${integrationBase('TELEGRAM_API_BASE')}/bot${request.botToken}/getChat?${params.toString()}`);

  const payload = (await response.json().catch(() => null)) as TelegramGetChatResponse | null;
  if (!response.ok || !payload?.ok || !payload.result) {
    throw new Error(formatTelegramApiError(payload?.description, request.chatId, response.status, 'chat verification'));
  }

  const chat = payload.result;
  const title = String(chat.title || `${chat.first_name || ''} ${chat.last_name || ''}`.trim() || '').trim();
  const username = String(chat.username || '').trim();
  const chatId = String(chat.id ?? request.chatId).trim() || request.chatId;

  return {
    chatId,
    title,
    username,
    type: String(chat.type || '').trim(),
  };
}
export const TEST_MESSAGE_TEXT = 'Test message from LinkedInPost: your channel is connected. You can ignore this message.';

/** Sends a short, clearly labelled test message to the configured chat. */
export async function sendTelegramTestMessage(request: { botToken: string; chatId: string; text?: string }): Promise<{ messageId: string | null }> {
  return sendTelegramMessage({ botToken: request.botToken, chatId: request.chatId, text: request.text?.trim() || TEST_MESSAGE_TEXT });
}
