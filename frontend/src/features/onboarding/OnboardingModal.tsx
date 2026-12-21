import { useEffect, useRef, useState } from 'react';
import { useGoogleLogin } from '@react-oauth/google';
import { ConnectAccountsGrid } from './ConnectAccountsGrid';
import type { SocialIntegration } from '@/services/backendApi';
import type { BotConfig } from '@/services/configService';
import type { ChannelCatalogEntry, OAuthChannelId } from './channelCatalog';
import { useAlert } from '@/components/useAlert';

const ONBOARDING_DISMISSED_KEY = 'linkedinpost.onboarding.dismissed';

function readDismissed(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function persistDismissed() {
  try {
    localStorage.setItem(ONBOARDING_DISMISSED_KEY, '1');
  } catch {
    /* storage unavailable; session-level dismissal still applies */
  }
}

interface OnboardingModalProps {
  integrations: SocialIntegration[];
  /** Worker config, so Telegram and WhatsApp show their real status. */
  config?: BotConfig | null;
  /** May return a promise; a rejection is shown inline under the channel card and as a toast. */
  onConnect: (provider: OAuthChannelId) => void | Promise<void>;
  onDisconnect: (provider: string) => void;
  onComplete: (spreadsheetId?: string, driveAccessToken?: string) => void;
  connecting: string | null;
}

export function OnboardingModal({
  integrations,
  config,
  onConnect,
  onDisconnect,
  onComplete,
  connecting,
}: OnboardingModalProps) {
  const { showAlert } = useAlert();
  const [dismissed, setDismissed] = useState(readDismissed);
  const [connectErrors, setConnectErrors] = useState<Partial<Record<string, string>>>({});
  const integrationsRef = useRef(integrations);
  useEffect(() => {
    integrationsRef.current = integrations;
  }, [integrations]);
  const [step, setStep] = useState<1 | 2>(1);
  const [spreadsheetUrl, setSpreadsheetUrl] = useState('');
  const [shareError, setShareError] = useState<string | null>(null);

  const hasAnyConnected = integrations.length > 0;

  function dismiss() {
    persistDismissed();
    setDismissed(true);
  }

  async function handleConnectChannel(provider: OAuthChannelId) {
    setConnectErrors((prev) => ({ ...prev, [provider]: undefined }));
    try {
      await onConnect(provider);
      // Parent swallows errors; if nothing was connected after the popup closed, say so inline.
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (!integrationsRef.current.some((i) => i.provider === provider)) {
        setConnectErrors((prev) => ({
          ...prev,
          [provider]: 'Connection was not completed. Try again, or skip and connect later from Connections.',
        }));
      }
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : 'Connection failed.';
      setConnectErrors((prev) => ({ ...prev, [provider]: message }));
      void showAlert({ title: 'Connection failed', description: message });
    }
  }

  function handleSetupChannel(entry: ChannelCatalogEntry) {
    dismiss();
    window.location.assign(entry.settingsHref ?? '/settings');
  }

  function complete(spreadsheetId?: string, driveAccessToken?: string) {
    dismiss();
    onComplete(spreadsheetId, driveAccessToken);
  }

  useEffect(() => {
    if (dismissed) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') dismiss();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dismissed]);

  function extractSpreadsheetId(url: string): string {
    const match = url.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    return match?.[1] ?? url.trim();
  }

  const triggerDriveConsent = useGoogleLogin({
    scope: 'https://www.googleapis.com/auth/drive',
    flow: 'implicit',
    onSuccess: (tokenResponse) => {
      const spreadsheetId = extractSpreadsheetId(spreadsheetUrl);
      complete(spreadsheetId, tokenResponse.access_token);
    },
    onError: () => {
      setShareError(
        'Drive access was denied. You can connect your sheet later from the Connections page.',
      );
      complete(undefined, undefined);
    },
    onNonOAuthError: () => {
      setShareError('Popup was blocked. Please allow popups and try again, or skip this step.');
    },
  });

  function handleFinish() {
    if (!spreadsheetUrl.trim()) {
      complete(undefined, undefined);
      return;
    }
    setShareError(null);
    triggerDriveConsent();
  }

  if (dismissed) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-title"
        className="glass-panel-strong relative max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-3xl p-6 shadow-2xl sm:p-8"
      >
        <button
          type="button"
          onClick={dismiss}
          aria-label="Close setup"
          className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full text-lg leading-none text-muted transition-colors hover:bg-white/60 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
        >
          ×
        </button>
        <div className="mb-6 flex items-center gap-2">
          {[1, 2].map((s) => (
            <div key={s} className="flex items-center gap-2">
              <div
                className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold transition-colors ${
                  step === s
                    ? 'bg-primary text-primary-fg'
                    : step > s
                    ? 'bg-success-ink text-white'
                    : 'bg-border text-muted'
                }`}
              >
                {step > s ? '✓' : s}
              </div>
              {s < 2 && <div className="h-px w-8 bg-border" />}
            </div>
          ))}
        </div>

        {step === 1 && (
          <>
            <h2 id="onboarding-title" className="mb-1 font-heading text-xl font-semibold text-ink">
              Connect your accounts
            </h2>
            <p className="mb-6 text-sm text-muted">
              Connect a channel to publish from this workspace. You can skip and do this later.
            </p>
            <ConnectAccountsGrid
              integrations={integrations}
              config={config}
              errors={connectErrors}
              onSetupChannel={handleSetupChannel}
              onConnect={(p) => void handleConnectChannel(p)}
              onDisconnect={onDisconnect}
              connecting={connecting}
            />
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setStep(2)}
                autoFocus
                className="rounded-xl bg-primary px-5 py-2 text-sm font-semibold text-primary-fg hover:bg-primary/90 transition-colors"
              >
                {hasAnyConnected ? 'Continue →' : 'Skip for now →'}
              </button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <h2 id="onboarding-title" className="mb-1 font-heading text-xl font-semibold text-ink">
              Content source
            </h2>
            <p className="mb-6 text-sm text-muted">
              Optionally paste a Google Spreadsheet URL. We'll request Drive access to share it with our service account automatically.
            </p>
            <input
              type="url"
              value={spreadsheetUrl}
              onChange={(e) => { setSpreadsheetUrl(e.target.value); setShareError(null); }}
              placeholder="https://docs.google.com/spreadsheets/d/..."
              className="glass-inset w-full rounded-xl border border-violet-200/45 bg-white/50 px-3 py-2 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
            {shareError ? (
              <p className="mt-2 text-xs text-amber-600">{shareError}</p>
            ) : null}
            <div className="mt-6 flex justify-between">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="rounded-xl border border-border px-4 py-2 text-sm text-muted hover:bg-white/45 transition-colors"
              >
                ← Back
              </button>
              <button
                type="button"
                onClick={handleFinish}
                autoFocus
                className="rounded-xl bg-primary px-5 py-2 text-sm font-semibold text-primary-fg hover:bg-primary/90 transition-colors"
              >
                {spreadsheetUrl.trim() ? 'Connect & start →' : "Skip, I'll add later →"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
