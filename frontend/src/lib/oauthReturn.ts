import { WORKSPACE_PATHS } from '../features/topic-navigation/utils/workspaceRoutes';

/** Provider ids the app can connect via OAuth. */
export const OAUTH_PROVIDER_LABELS: Record<string, string> = {
  linkedin: 'LinkedIn',
  instagram: 'Instagram',
  gmail: 'Gmail',
  whatsapp: 'WhatsApp',
};

export function oauthProviderLabel(provider: string): string {
  return OAUTH_PROVIDER_LABELS[provider] ?? provider;
}

/**
 * Same-origin URL the worker redirects to when the OAuth popup was blocked (full-page fallback).
 * It must live on the app origin; `/oauth/callback` forwards to /connections with the result params.
 */
export function oauthReturnUrl(): string {
  const base = (import.meta.env.BASE_URL ?? '/').replace(/\/$/, '');
  return `${window.location.origin}${base}/oauth/callback`;
}

export const CONNECTIONS_PATH = WORKSPACE_PATHS.connections;
