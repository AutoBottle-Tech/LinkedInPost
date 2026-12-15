import { getDevGoogleAuthBypassToken } from '@/plugins/dev-google-auth-bypass';

/** Same lookup App.tsx uses at startup; the review context does not expose the token. */
export function readIdToken(): string {
  const bypass = getDevGoogleAuthBypassToken();
  if (bypass) return bypass;
  try {
    return localStorage.getItem('google_id_token') ?? '';
  } catch {
    return '';
  }
}
