/**
 * API error helper. Expected failures are returned to the client as
 *   { ok: false, error: <message>, code: <CODE>, message: <plain-language message> }
 * Raw provider detail is only written to server logs, never to the client.
 *
 * Error codes (frontend should map these to friendly UI / actions):
 *   SHEETS_NOT_CONFIGURED  - action needs a connected Google Sheet; offer "Connect sheet" or continue without.
 *   CHANNEL_NOT_CONNECTED  - the chosen channel (LinkedIn/Instagram/Telegram/WhatsApp/Gmail) has no usable
 *                            connection; offer "Connect" on the Connections page.
 *   TOKEN_EXPIRED          - provider token expired/revoked; offer "Reconnect" (integration needs_reauth = true).
 *   LINKEDIN_REAUTH        - LinkedIn token expired/rejected; reconnect LinkedIn.
 *   IMAGE_FETCH_FAILED     - an image URL could not be downloaded (promote-image / publish); retry or pick another.
 *   LLM_KEY_INVALID        - the AI provider rejected the API key; admin must fix the key.
 *   LLM_RATE_LIMITED       - the AI provider rate limit/quota was hit; retry later.
 *   INTERNAL_ERROR         - anything unexpected (generic message, detail only in logs).
 */

export type ApiErrorCode =
  | 'SHEETS_NOT_CONFIGURED'
  | 'CHANNEL_NOT_CONNECTED'
  | 'TOKEN_EXPIRED'
  | 'LINKEDIN_REAUTH'
  | 'IMAGE_FETCH_FAILED'
  | 'LLM_KEY_INVALID'
  | 'LLM_RATE_LIMITED'
  | 'INTERNAL_ERROR';

export class AppError extends Error {
  readonly code: ApiErrorCode;
  constructor(code: ApiErrorCode, message: string) {
    super(message);
    this.name = 'AppError';
    this.code = code;
  }
}

export interface ClassifiedError {
  code?: ApiErrorCode;
  message: string;
}

const SECRET_PATTERNS: RegExp[] = [
  /(access_token|refresh_token|client_secret|api[_-]?key|authorization|bearer|token)=?[:=\s"']*[A-Za-z0-9._\-~+/]{16,}/gi,
  /\b(AIza|sk-|EAA|ya29\.)[A-Za-z0-9._\-]{10,}/g,
];

/** Strip anything that looks like a credential from a message. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const re of SECRET_PATTERNS) out = out.replace(re, '[redacted]');
  return out;
}

/** Map any thrown value to a stable code and a plain-language message. */
export function classifyError(error: unknown): ClassifiedError {
  if (error instanceof AppError) return { code: error.code, message: error.message };
  const name = error instanceof Error ? error.name : '';
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const lower = raw.toLowerCase();

  if (name === 'InstagramAuthError' || name === 'LinkedInAuthError' || name === 'GmailAuthError') {
    const who = name.replace('AuthError', '');
    return {
      code: name === 'LinkedInAuthError' ? 'LINKEDIN_REAUTH' : 'TOKEN_EXPIRED',
      message: `Your ${who} connection has expired. Reconnect ${who} on the Connections page and try again.`,
    };
  }
  if (/internal error; reference=/i.test(raw)) {
    return { code: 'INTERNAL_ERROR', message: 'Something went wrong on our side. Please try again in a moment.' };
  }
  if (/(api key|apikey|api_key).*(invalid|not valid|expired)|(invalid|incorrect).*(api key|apikey)|api_key_invalid|permission_denied.*generativelanguage|\b401\b.*(gemini|openrouter|grok|xai)/i.test(raw)) {
    return { code: 'LLM_KEY_INVALID', message: 'The AI provider rejected the API key. Ask an admin to update it in Settings.' };
  }
  if (/\b429\b|rate.?limit|quota|resource_exhausted|too many requests/.test(lower) && !/telegram|whatsapp/.test(lower)) {
    return { code: 'LLM_RATE_LIMITED', message: 'The AI provider is rate limiting requests. Wait a minute and try again.' };
  }
  if (/failed to (fetch|download) image|image fetch|could not (fetch|download).*image/.test(lower)) {
    return { code: 'IMAGE_FETCH_FAILED', message: 'We could not download that image. Try again or pick a different image.' };
  }
  if (/(not connected|not configured|connect .* (account|first)|requires? (a )?connect)/.test(lower)) {
    return { code: 'CHANNEL_NOT_CONNECTED', message: raw };
  }
  if (/token (has )?expired|expired token|invalid.*access token|\b401\b|unauthori[sz]ed/.test(lower)) {
    return { code: 'TOKEN_EXPIRED', message: 'Your connection has expired. Reconnect the channel on the Connections page and try again.' };
  }
  return { message: redactSecrets(raw) || 'Unexpected backend error.' };
}
