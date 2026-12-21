/** Telegram video delivery. Default Bot API upload limit is 50 MB (core.telegram.org/bots/api). */
export const TELEGRAM_BOT_API_UPLOAD_LIMIT_BYTES = 50 * 1024 * 1024;
/** Telegram caption limit for media messages. */
export const TELEGRAM_CAPTION_MAX_CHARS = 1024;

export interface TelegramVideoRequest {
  botToken: string;
  chatId: string;
  videoUrl: string;
  caption?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
}

interface TelegramApiResult {
  ok?: boolean;
  description?: string;
  result?: { message_id?: number };
}

export async function sendTelegramVideo(
  request: TelegramVideoRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<{ messageId: string | null }> {
  const source = await fetchImpl(request.videoUrl);
  if (!source.ok) {
    throw new Error(`Could not fetch the video (status ${source.status}).`);
  }
  const declared = Number(source.headers.get('content-length') || 0);
  if (declared > TELEGRAM_BOT_API_UPLOAD_LIMIT_BYTES) {
    throw new Error('Video is larger than the 50 MB Telegram Bot API upload limit.');
  }
  const bytes = await source.arrayBuffer();
  if (bytes.byteLength > TELEGRAM_BOT_API_UPLOAD_LIMIT_BYTES) {
    throw new Error('Video is larger than the 50 MB Telegram Bot API upload limit.');
  }

  const caption = request.caption || '';
  const captionFits = caption.length <= TELEGRAM_CAPTION_MAX_CHARS;

  const form = new FormData();
  form.append('chat_id', request.chatId);
  form.append('video', new Blob([bytes], { type: 'video/mp4' }), 'video.mp4');
  form.append('supports_streaming', 'true');
  if (captionFits && caption) {
    form.append('caption', caption);
  }
  if (request.width) form.append('width', String(request.width));
  if (request.height) form.append('height', String(request.height));
  if (request.durationSeconds) form.append('duration', String(Math.round(request.durationSeconds)));

  const response = await fetchImpl(`https://api.telegram.org/bot${request.botToken}/sendVideo`, {
    method: 'POST',
    body: form,
  });
  const payload = (await response.json().catch(() => null)) as TelegramApiResult | null;
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.description || `Telegram sendVideo failed with status ${response.status}.`);
  }
  const messageId = payload.result?.message_id != null ? String(payload.result.message_id) : null;

  // A caption over the media limit goes out as a follow-up text message instead of being cut off.
  if (!captionFits) {
    await fetchImpl(`https://api.telegram.org/bot${request.botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: request.chatId, text: caption }),
    });
  }
  return { messageId };
}
