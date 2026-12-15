/** WhatsApp Cloud API video message by link. Keep the file under 16 MB (the pipeline's whatsapp variant). */
export interface WhatsAppVideoRequest {
  accessToken: string;
  phoneNumberId: string;
  to: string;
  videoUrl: string;
  caption?: string;
}

export async function sendWhatsAppVideo(
  request: WhatsAppVideoRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<{ messageId: string | null }> {
  const response = await fetchImpl(`https://graph.facebook.com/v22.0/${encodeURIComponent(request.phoneNumberId)}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${request.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: request.to,
      type: 'video',
      video: request.caption ? { link: request.videoUrl, caption: request.caption } : { link: request.videoUrl },
    }),
  });
  const payload = (await response.json().catch(() => null)) as {
    error?: { message?: string };
    messages?: Array<{ id?: string }>;
  } | null;
  if (!response.ok) {
    throw new Error(payload?.error?.message || `WhatsApp video delivery failed with status ${response.status}.`);
  }
  return { messageId: payload?.messages?.[0]?.id ?? null };
}
