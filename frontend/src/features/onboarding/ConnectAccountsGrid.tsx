import { Link } from 'react-router-dom'
import { cn } from '@/lib/cn'
import type { SocialIntegration } from '@/services/backendApi'
import type { BotConfig } from '@/services/configService'
import {
  CHANNEL_CATALOG,
  getChannelStatus,
  type ChannelCatalogEntry,
  type OAuthChannelId,
} from './channelCatalog'

interface ConnectAccountsGridProps {
  integrations: SocialIntegration[]
  /** Worker config; needed to show Telegram / WhatsApp as connected. */
  config?: Pick<BotConfig, 'hasTelegramBotToken' | 'hasWhatsAppAccessToken' | 'whatsappPhoneNumberId'> | null
  onConnect: (provider: OAuthChannelId) => void
  onDisconnect: (provider: string) => void
  connecting: string | null
  /** Inline connect errors keyed by channel id. */
  errors?: Partial<Record<string, string>>
  /** Called instead of navigating when a token channel's "Set up" link is clicked (e.g. to dismiss a modal first). */
  onSetupChannel?: (entry: ChannelCatalogEntry) => void
}

const actionBase = 'rounded-lg border px-2 py-0.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50'

export function ConnectAccountsGrid({
  integrations,
  config,
  onConnect,
  onDisconnect,
  connecting,
  errors,
  onSetupChannel,
}: ConnectAccountsGridProps) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {CHANNEL_CATALOG.map((entry) => {
        const configKnown = entry.kind === 'oauth' || config != null
        const status = getChannelStatus(
          entry,
          integrations,
          config ? { ...config, hasWhatsAppAccessToken: config.hasWhatsAppAccessToken && Boolean(config.whatsappPhoneNumberId) } : config,
        )
        const { connected, needsReauth } = status
        const isConnecting = connecting === entry.id
        const error = errors?.[entry.id]
        const isToken = entry.kind === 'token'

        return (
          <div
            key={entry.id}
            className={cn(
              'glass-inset flex min-w-0 flex-col items-center gap-2 rounded-2xl border p-4 text-center transition-all',
              needsReauth
                ? 'border-amber-300 bg-amber-50/60'
                : connected
                  ? 'border-success-border bg-success-surface'
                  : 'border-violet-200/45 hover:bg-white/45',
            )}
          >
            <div className="relative">
              {status.profilePicture ? (
                <img src={status.profilePicture} alt="" className="h-10 w-10 rounded-full object-cover" />
              ) : (
                <div
                  className="flex h-10 w-10 items-center justify-center rounded-full"
                  style={{ background: entry.background }}
                >
                  {entry.icon}
                </div>
              )}
              {connected && !needsReauth ? (
                <span className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-success-ink text-white">
                  <svg viewBox="0 0 12 12" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                    <path d="M2 6l3 3 5-5" />
                  </svg>
                </span>
              ) : null}
              {needsReauth ? (
                <span className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 text-[9px] font-bold text-white" aria-hidden>
                  !
                </span>
              ) : null}
            </div>

            <span className="max-w-full truncate text-xs font-medium text-ink">{entry.label}</span>
            <span className="max-w-full break-words text-[11px] leading-tight text-muted">
              {needsReauth
                ? `Reconnect ${entry.label}`
                : connected
                  ? status.displayName || 'Connected'
                  : configKnown
                    ? 'Not connected'
                    : 'Not set up'}
            </span>

            {isToken ? (
              onSetupChannel ? (
                <button
                  type="button"
                  onClick={() => onSetupChannel(entry)}
                  className={cn(actionBase, 'border-primary/40 text-primary hover:bg-primary/10')}
                >
                  {connected ? 'Manage' : 'Set up'}
                </button>
              ) : (
                <Link
                  to={entry.settingsHref ?? '/settings'}
                  className={cn(actionBase, 'border-primary/40 text-primary hover:bg-primary/10')}
                >
                  {connected ? 'Manage' : 'Set up'}
                </Link>
              )
            ) : needsReauth ? (
              <button
                type="button"
                onClick={() => onConnect(entry.id as OAuthChannelId)}
                disabled={isConnecting}
                className={cn(actionBase, 'border-amber-400 text-amber-800 hover:bg-amber-100')}
              >
                {isConnecting ? 'Connecting…' : `Reconnect ${entry.label}`}
              </button>
            ) : connected ? (
              <button
                type="button"
                onClick={() => onDisconnect(entry.id)}
                className={cn(actionBase, 'border-border text-muted hover:border-red-300 hover:text-red-600')}
              >
                Disconnect
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onConnect(entry.id as OAuthChannelId)}
                disabled={isConnecting}
                className={cn(
                  actionBase,
                  isConnecting
                    ? 'cursor-not-allowed border-border text-muted'
                    : 'border-primary/40 text-primary hover:bg-primary/10',
                )}
              >
                {isConnecting ? 'Connecting…' : 'Connect'}
              </button>
            )}

            {error ? (
              <p role="alert" className="w-full break-words text-[11px] leading-snug text-rose-700">
                {error}
              </p>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
