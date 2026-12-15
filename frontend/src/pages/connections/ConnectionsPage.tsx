import { useEffect, useState } from 'react';
import type { BackendApi, SocialIntegration, SpreadsheetStatus } from '@/services/backendApi';
import type { BotConfig } from '@/services/configService';
import { CHANNEL_CATALOG, getChannelStatus, type OAuthChannelId } from '@/features/onboarding/channelCatalog';
import { SheetConnectionCard } from './SheetConnectionCard';
import { SocialAccountCard } from './SocialAccountCard';

interface ConnectionsPageProps {
  idToken: string;
  api: BackendApi;
  integrations: SocialIntegration[];
  /** Worker config; when omitted the page loads it itself so Telegram/WhatsApp status is accurate. */
  config?: BotConfig | null;
  onConnect: (provider: OAuthChannelId) => void;
  onDisconnect: (provider: string) => void;
  connecting: string | null;
}

export function ConnectionsPage({
  idToken,
  api,
  integrations,
  config: configProp,
  onConnect,
  onDisconnect,
  connecting,
}: ConnectionsPageProps) {
  const [sheetStatus, setSheetStatus] = useState<SpreadsheetStatus>({ accessible: false, title: '' });

  const [loadedConfig, setLoadedConfig] = useState<BotConfig | null>(null);
  const config = configProp ?? loadedConfig;

  useEffect(() => {
    if (configProp) return;
    api.bootstrap(idToken).then((s) => setLoadedConfig(s.config)).catch(() => {});
  }, [idToken, api, configProp]);

  useEffect(() => {
    api.getSpreadsheetStatus(idToken).then(setSheetStatus).catch(() => {});
  }, [idToken, api]);

  function getIntegration(provider: string): SocialIntegration | undefined {
    return integrations.find((i) => i.provider === provider);
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      {/* Page header */}
      <div className="mb-6">
        <h2 className="text-2xl font-bold text-slate-900">Connections</h2>
        <p className="mt-1 text-sm text-slate-500">Manage your integrations and publishing channels</p>
      </div>

      <hr className="mb-8 border-slate-200" />

      {/* Section: Content Source */}
      <section className="mb-8">
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-widest text-slate-500">
          Content Source
        </h3>
        <SheetConnectionCard
          idToken={idToken}
          api={api}
          status={sheetStatus}
          onConnected={(title) =>
            setSheetStatus(title ? { accessible: true, title } : { accessible: false, title: '' })
          }
        />
      </section>

      {/* Section: Publishing Channels */}
      <section>
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-widest text-slate-500">
          Publishing Channels
        </h3>
        <div className="flex flex-col gap-3">
          {CHANNEL_CATALOG.map((entry) => {
            const isToken = entry.kind === 'token';
            const status = getChannelStatus(
              entry,
              integrations,
              config
                ? { ...config, hasWhatsAppAccessToken: config.hasWhatsAppAccessToken && Boolean(config.whatsappPhoneNumberId) }
                : config,
            );
            return (
              <SocialAccountCard
                key={entry.id}
                provider={entry.id}
                label={entry.label}
                integration={getIntegration(entry.id)}
                onConnect={() => onConnect(entry.id as OAuthChannelId)}
                onDisconnect={() => onDisconnect(entry.id)}
                connecting={connecting === entry.id}
                setupHref={isToken ? entry.settingsHref : undefined}
                tokenConnected={isToken ? status.connected : undefined}
              />
            );
          })}
        </div>
      </section>
    </div>
  );
}
