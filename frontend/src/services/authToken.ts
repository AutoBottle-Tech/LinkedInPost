import { getDevGoogleAuthBypassToken } from '../plugins/dev-google-auth-bypass/token';

/** Same key App.tsx uses to persist the Google ID token. */
const STORED_ID_TOKEN_KEY = 'google_id_token';

/** Current ID token (dev bypass token or stored Google token) for features that call the worker outside the dashboard hooks. */
export function readStoredIdToken(): string | null {
  const bypass = getDevGoogleAuthBypassToken();
  if (bypass) return bypass;
  try {
    return localStorage.getItem(STORED_ID_TOKEN_KEY);
  } catch {
    return null;
  }
}
