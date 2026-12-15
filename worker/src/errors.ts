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
