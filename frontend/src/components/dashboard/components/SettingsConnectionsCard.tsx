// frontend/src/components/dashboard/components/SettingsConnectionsCard.tsx
import { cn } from '../../../lib/cn'
import { ConnectAccountsGrid } from '../../../features/onboarding/ConnectAccountsGrid'
import type { OAuthChannelId } from '../../../features/onboarding/channelCatalog'
import type { SocialIntegration } from '../../../services/backendApi'
import type { BotConfig } from '../../../services/configService'

interface SettingsConnectionsCardProps {
  integrations: SocialIntegration[]
  /** Worker config; pass `session.config` so Telegram and WhatsApp show their real status. */
  config?: Pick<BotConfig, 'hasTelegramBotToken' | 'hasWhatsAppAccessToken' | 'whatsappPhoneNumberId'> | null
  onConnect: (provider: OAuthChannelId) => void
  onDisconnect: (provider: string) => void
  connecting: string | null
  className?: string
}

export function SettingsConnectionsCard({
  integrations,
  config,
  onConnect,
  onDisconnect,
  connecting,
  className,
}: SettingsConnectionsCardProps) {
  return (
    <section
      className={cn('border border-white/50 ring-1 ring-white/40', className)}
      aria-labelledby="settings-connections-heading"
    >
      <h2
        id="settings-connections-heading"
        className="border-b border-violet-200/60 px-4 py-3 font-heading text-base font-semibold text-ink"
      >
        Connected Accounts
      </h2>
      <p className="border-b border-violet-200/40 px-4 py-2.5 text-xs leading-relaxed text-muted">
        Connect your channels to publish from this workspace.
      </p>
      <div className="p-4">
        <ConnectAccountsGrid
          integrations={integrations}
          config={config}
          onConnect={onConnect}
          onDisconnect={onDisconnect}
          connecting={connecting}
        />
      </div>
    </section>
  )
}
