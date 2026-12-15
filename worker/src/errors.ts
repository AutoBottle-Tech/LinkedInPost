/**
 * Typed HTTP errors for the Worker API.
 *
 * `dispatchAction` and the `/internal/*` handlers throw these; the top-level fetch handler maps them to
 * `{ ok: false, error, code }` JSON with the matching HTTP status. Any other `Error` becomes a 500.
 */

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = new.target.name;
    this.status = status;
    this.code = code;
  }
}

/** 401 - missing/invalid/expired credentials. */
export class AuthError extends HttpError {
  constructor(message = 'Unauthorized.', code = 'UNAUTHORIZED') {
    super(401, code, message);
  }
}

/** 403 - authenticated but not allowed (e.g. admin-only action). */
export class ForbiddenError extends HttpError {
  constructor(message = 'Forbidden.', code = 'FORBIDDEN') {
    super(403, code, message);
  }
}

/** 400 - bad request payload / unknown action / missing field. */
export class ValidationError extends HttpError {
  constructor(message: string, code = 'VALIDATION_ERROR') {
    super(400, code, message);
  }
}

/** 404 - addressed resource does not exist (or is not visible to the caller). */
export class NotFoundError extends HttpError {
  constructor(message = 'Not found.', code = 'NOT_FOUND') {
    super(404, code, message);
  }
}

/** 400 - a feature/provider/integration the action needs is not configured or connected. */
export class NotConfiguredError extends HttpError {
  constructor(message: string, code = 'NOT_CONFIGURED') {
    super(400, code, message);
  }
}

/** 409 - the provider token is expired/revoked; the user must reconnect the channel. */
export class ReauthRequiredError extends HttpError {
  readonly provider: string;

  constructor(provider: string, message?: string) {
    super(409, 'REAUTH_REQUIRED', message ?? `Reconnect ${providerLabel(provider)}`);
    this.provider = provider;
  }
}

/** 500 - the deployment itself is misconfigured (missing secret/var). Never caused by the caller. */
export class ConfigError extends HttpError {
  constructor(message: string, code = 'SERVER_MISCONFIGURED') {
    super(500, code, message);
  }
}

/** 503 - a dependency (e.g. Google tokeninfo) is temporarily unreachable. */
export class ServiceUnavailableError extends HttpError {
  constructor(message: string, code = 'UPSTREAM_UNAVAILABLE') {
    super(503, code, message);
  }
}

/**
 * 502/504/429 - an upstream dependency (LLM provider, generation worker) failed or returned something unusable.
 * Never 401: the frontend treats 401 as "Google session expired" and would sign the user out.
 */
export class UpstreamError extends HttpError {
  constructor(message: string, code = 'UPSTREAM_ERROR', status = 502) {
    super(status, code, message);
  }
}

/**
 * Turn a raw LLM / generation-worker failure into a typed, user-readable error. The raw provider text (which can
 * embed JSON bodies and model ids) is logged by the caller, never shown. Already-typed errors pass through.
 */
export function classifyLlmFailure(error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  if (/status 429|\b429\b|quota|rate.?limit|resource.?exhausted|too many requests/i.test(raw)) {
    return new UpstreamError('The AI model is rate-limited or out of quota right now. Wait a minute and try again.', 'LLM_RATE_LIMITED', 429);
  }
  if (/TimeoutError|AbortError|timed? ?out|aborted due to timeout/i.test(raw)) {
    return new UpstreamError('The AI model took too long to answer. Try again.', 'LLM_TIMEOUT', 504);
  }
  if (/status 40[13]\b|api key|unauthenticated|permission.?denied|Missing (GEMINI|XAI|OPENROUTER)_API_KEY/i.test(raw)) {
    return new UpstreamError('The AI provider rejected this deployment\'s API key. An admin needs to check the key in the Worker settings.', 'LLM_AUTH_FAILED');
  }
  if (/status 5\d\d\b|overloaded|service unavailable|temporarily unavailable/i.test(raw)) {
    return new UpstreamError('The AI provider is having problems right now. Try again in a moment.', 'LLM_UNAVAILABLE', 502);
  }
  if (/blocked|safety/i.test(raw)) {
    return new UpstreamError('The AI provider blocked this request (safety filter). Try rewording the topic or draft.', 'LLM_BLOCKED');
  }
  if (/non-json|no usable variants|did not return four|empty (generation |multimodal generation )?response|returned empty|invalid response|unusable/i.test(raw)) {
    return new UpstreamError('The AI model returned an unusable answer. Try again, or pick a different model.', 'LLM_BAD_OUTPUT');
  }
  if (/no llm provider is configured|not configured/i.test(raw)) {
    return new UpstreamError('No AI provider is configured for this deployment. An admin needs to add an API key.', 'LLM_NOT_CONFIGURED', 503);
  }
  // The generation worker words some of its own failures for users ("Every generated variant was empty, ...").
  const authored = /^(?:Error: )?(?:Generation failed:\s*)(.+)$/is.exec(raw)?.[1]?.trim();
  if (authored && authored.length <= 240 && !/[{}]|status \d{3}|https?:\/\/|\bat \w+\.\w+/.test(authored)) {
    return new UpstreamError(authored, 'LLM_FAILED');
  }
  return new UpstreamError('The AI request failed. Try again in a moment.', 'LLM_FAILED');
}

/** Run an LLM-backed action; any non-HttpError failure is logged in full and rethrown as a typed UpstreamError. */
export async function withLlmErrors<T>(label: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof HttpError || error instanceof ProviderAuthError) throw error;
    const typed = classifyLlmFailure(error);
    console.error(`[llm] ${label} failed`, { code: typed.code, detail: error instanceof Error ? error.message.slice(0, 400) : String(error).slice(0, 400) });
    throw typed;
  }
}

/** Thrown by provider clients when the upstream API rejected the access token (HTTP 401). */
export class ProviderAuthError extends Error {
  readonly provider: string;
  readonly upstreamStatus: number;

  constructor(provider: string, message: string, upstreamStatus = 401) {
    super(message);
    this.name = 'ProviderAuthError';
    this.provider = provider;
    this.upstreamStatus = upstreamStatus;
  }
}

export function providerLabel(provider: string): string {
  switch (provider) {
    case 'linkedin':
      return 'LinkedIn';
    case 'instagram':
      return 'Instagram';
    case 'gmail':
      return 'Gmail';
    case 'whatsapp':
      return 'WhatsApp';
    default:
      return provider;
  }
}

export interface ErrorDescription {
  status: number;
  code: string;
  message: string;
}

/** Map any thrown value to a status/code/message triple for the JSON envelope. */
export function describeError(error: unknown): ErrorDescription {
  if (error instanceof HttpError) {
    return { status: error.status, code: error.code, message: error.message };
  }
  if (error instanceof ProviderAuthError) {
    return {
      status: 409,
      code: 'REAUTH_REQUIRED',
      message: `Reconnect ${providerLabel(error.provider)}`,
    };
  }
  if (error instanceof Error) {
    return { status: 500, code: 'INTERNAL_ERROR', message: error.message || 'Unexpected backend error.' };
  }
  return { status: 500, code: 'INTERNAL_ERROR', message: 'Unexpected backend error.' };
}
