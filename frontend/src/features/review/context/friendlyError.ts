/**
 * Maps worker / provider errors to short, human-friendly copy.
 * Worker errors are `{ error, code, message }`; the frontend client currently only preserves the
 * message text, so we match on a `code` property when present and fall back to message patterns.
 */
export type FriendlyErrorKind =
  | 'sheets'
  | 'channel-not-connected'
  | 'image-fetch'
  | 'token-expired'
  | 'llm-key'
  | 'llm-rate-limit'
  | 'generic';

export interface FriendlyError {
  kind: FriendlyErrorKind;
  /** One-sentence cause + next step. */
  description: string;
  /** Raw text for the collapsible Details section. */
  details: string;
  /** True when the failure is about a channel connection (offer "Go to Connections"). */
  needsConnections: boolean;
}

const CODE_KIND: Record<string, FriendlyErrorKind> = {
  SHEETS_NOT_CONFIGURED: 'sheets',
  CHANNEL_NOT_CONNECTED: 'channel-not-connected',
  IMAGE_FETCH_FAILED: 'image-fetch',
  TOKEN_EXPIRED: 'token-expired',
  LLM_KEY_INVALID: 'llm-key',
  LLM_RATE_LIMITED: 'llm-rate-limit',
};

function readCode(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return undefined;
}

function kindFromMessage(message: string): FriendlyErrorKind {
  const m = message.toLowerCase();
  const embedded = /\b(SHEETS_NOT_CONFIGURED|CHANNEL_NOT_CONNECTED|IMAGE_FETCH_FAILED|TOKEN_EXPIRED|LLM_KEY_INVALID|LLM_RATE_LIMITED)\b/.exec(message);
  if (embedded) return CODE_KIND[embedded[1]];
  if (/not connected|connect (your|the) .* account|no .*connection/.test(m)) return 'channel-not-connected';
  if (/token.*(expired|invalid|revoked)|expired.*token|oauth|reconnect/.test(m)) return 'token-expired';
  if (/rate.?limit|quota|429|too many requests|resource.?exhausted/.test(m)) return 'llm-rate-limit';
  if (/api key|api_key|invalid key|unauthori[sz]ed.*(llm|gemini|openai)|permission_denied/.test(m)) return 'llm-key';
  if (/spreadsheet|sheets? .*not configured/.test(m)) return 'sheets';
  if (/fetch.*image|image.*(fetch|download|copy)|workspace storage/.test(m)) return 'image-fetch';
  return 'generic';
}

const DESCRIPTIONS: Record<FriendlyErrorKind, string> = {
  sheets: 'Your Google Sheet is not set up yet. Finish the sheet setup in Settings, then try again.',
  'channel-not-connected': 'This channel is not connected yet. Connect it, then try again.',
  'image-fetch': 'We could not fetch the selected image. Pick another image or continue with text only.',
  'token-expired': 'The connection to this channel has expired. Reconnect it, then try again.',
  'llm-key': 'The AI provider key is missing or invalid. Check it in Settings, then try again.',
  'llm-rate-limit': 'The AI provider is busy or over its limit right now. Wait a moment and retry.',
  generic: 'Something went wrong on our side. Try again in a moment.',
};

export function friendlyError(error: unknown, fallbackDetails = ''): FriendlyError {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : fallbackDetails;
  const code = readCode(error);
  const kind = (code && CODE_KIND[code]) || kindFromMessage(raw || '');
  return {
    kind,
    description: DESCRIPTIONS[kind],
    details: raw || fallbackDetails,
    needsConnections: kind === 'channel-not-connected' || kind === 'token-expired',
  };
}
