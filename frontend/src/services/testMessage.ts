import { normalizeWorkerApiUrl } from './backendApi';

export type TestMessageChannel = 'telegram' | 'whatsapp' | 'gmail';

export const TEST_MESSAGE_CHANNELS: TestMessageChannel[] = ['telegram', 'whatsapp', 'gmail'];

export function supportsTestMessage(channel: string): channel is TestMessageChannel {
  return (TEST_MESSAGE_CHANNELS as string[]).includes(channel);
}

export interface TestMessageResult {
  ok: boolean;
  /** Plain-language message, safe to show in a toast. */
  message: string;
  code?: string;
}

interface Envelope {
  ok?: boolean;
  data?: { ok?: boolean } | null;
  error?: string;
  code?: string;
  message?: string;
}

function labelFor(channel: TestMessageChannel): string {
  return channel === 'gmail' ? 'Gmail' : channel === 'whatsapp' ? 'WhatsApp' : 'Telegram';
}

/** Calls the worker action `sendTestMessage`. Never throws: returns a result the UI can toast. */
export async function sendTestMessage(
  idToken: string,
  channel: TestMessageChannel,
  options: { text?: string; endpointUrl?: string; fetchImpl?: typeof fetch } = {},
): Promise<TestMessageResult> {
  const label = labelFor(channel);
  const endpoint = normalizeWorkerApiUrl(options.endpointUrl ?? import.meta.env.VITE_WORKER_URL ?? '');
  if (!endpoint) {
    return { ok: false, message: 'The backend URL is not configured, so the test message could not be sent.' };
  }
  const doFetch = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await doFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'sendTestMessage',
        idToken,
        payload: { channel, ...(options.text ? { text: options.text } : {}) },
      }),
    });
  } catch {
    return { ok: false, message: `Could not reach the server to send the ${label} test message. Check your connection and try again.` };
  }
  let body: Envelope = {};
  try {
    body = (await response.json()) as Envelope;
  } catch {
    // fall through to the generic failure below
  }
  if (response.ok && body.ok !== false && !body.error && (body.data === undefined || body.data === null || body.data.ok !== false)) {
    return { ok: true, message: `Test message sent to ${label}. Check the destination to confirm it arrived.` };
  }
  const detail = (body.message || body.error || '').trim();
  return {
    ok: false,
    code: body.code,
    message: detail || `The ${label} test message could not be sent (status ${response.status}).`,
  };
}
