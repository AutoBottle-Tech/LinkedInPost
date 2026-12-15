import { decryptSecret, SecretDecryptError } from '../auth/crypto';
import { getSocialIntegration, markSocialIntegrationNeedsReauth } from '../db/socialIntegrations';
import { ConfigError, ReauthRequiredError } from '../errors';

/** A decrypted per-user provider credential. */
export interface UserCredential {
  accessToken: string;
  /** Provider account id: LinkedIn person URN, Instagram user id, Gmail address. */
  internalId: string;
  displayName: string;
  /** Still-encrypted refresh token ('' when none). */
  refreshTokenEnc: string;
  /** True when token_expires_at has passed (only returned when `allowExpired`). */
  expired: boolean;
}

export function requireEncryptionKey(env: { GITHUB_TOKEN_ENCRYPTION_KEY?: string }): string {
  if (!env.GITHUB_TOKEN_ENCRYPTION_KEY) {
    throw new ConfigError('Missing GITHUB_TOKEN_ENCRYPTION_KEY in the Worker environment.');
  }
  return env.GITHUB_TOKEN_ENCRYPTION_KEY;
}

/** `token_expires_at` is an ISO string or ''. Unknown/unparseable expiry is treated as "not expired". */
export function isTokenExpired(tokenExpiresAt: string | null | undefined, now = Date.now()): boolean {
  const raw = String(tokenExpiresAt ?? '').trim();
  if (!raw) return false;
  const t = Date.parse(raw);
  return Number.isFinite(t) && t <= now;
}

/**
 * Load the caller's own credential for a provider from `social_integrations`.
 *
 * - Returns `null` when the user never connected the provider.
 * - Throws ReauthRequiredError when the row is flagged `needs_reauth`, the token is expired
 *   (unless `allowExpired`, used by Gmail which can refresh), or the ciphertext cannot be decrypted.
 *   There is deliberately NO silent fallback to another credential: a broken user token must be loud.
 */
export async function loadUserCredential(
  db: D1Database,
  env: { GITHUB_TOKEN_ENCRYPTION_KEY?: string },
  userId: string,
  provider: string,
  opts: { allowExpired?: boolean } = {},
): Promise<UserCredential | null> {
  const uid = String(userId || '').trim();
  if (!uid) return null;
  const row = await getSocialIntegration(db, uid, provider);
  if (!row) return null;

  if (row.needs_reauth) {
    throw new ReauthRequiredError(provider);
  }

  const expired = isTokenExpired(row.token_expires_at);
  if (expired && !opts.allowExpired) {
    await markSocialIntegrationNeedsReauth(db, uid, provider);
    throw new ReauthRequiredError(provider);
  }

  let accessToken: string;
  try {
    accessToken = await decryptSecret(row.access_token_enc, requireEncryptionKey(env), `${provider} token could not be decrypted.`);
  } catch (error) {
    if (error instanceof SecretDecryptError) {
      await markSocialIntegrationNeedsReauth(db, uid, provider);
      throw new ReauthRequiredError(provider);
    }
    throw error;
  }

  return {
    accessToken,
    internalId: row.internal_id,
    displayName: row.display_name,
    refreshTokenEnc: row.refresh_token_enc,
    expired,
  };
}
