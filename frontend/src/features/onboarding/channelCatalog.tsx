import type { ReactNode } from 'react'
import type { SocialIntegration } from '@/services/backendApi'
import type { BotConfig } from '@/services/configService'

export type OAuthChannelId = 'linkedin' | 'instagram' | 'gmail'
export type TokenChannelId = 'telegram' | 'whatsapp'
export type ConnectableChannelId = OAuthChannelId | TokenChannelId

export interface ChannelCatalogEntry {
  id: ConnectableChannelId
  label: string
  /** 'oauth' channels connect through a popup; 'token' channels are configured in Settings. */
  kind: 'oauth' | 'token'
  /** CSS background value for the icon circle (supports gradients). */
  background: string
  lightBg?: boolean
  icon: ReactNode
  /** Settings deep-link used by token channels ("Set up"). */
  settingsHref?: string
}

const whiteGlyph = (path: string) => (
  <svg viewBox="0 0 24 24" className="h-6 w-6" fill="white" aria-hidden>
    <path d={path} />
  </svg>
)

/** Single source of truth for every channel shown in onboarding, Settings and Connections. */
export const CHANNEL_CATALOG: ChannelCatalogEntry[] = [
  {
    id: 'linkedin',
    label: 'LinkedIn',
    kind: 'oauth',
    background: '#0A66C2',
    icon: whiteGlyph(
      'M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z',
    ),
  },
  {
    id: 'instagram',
    label: 'Instagram',
    kind: 'oauth',
    background: 'linear-gradient(135deg, #f9ce34 0%, #ee2a7b 50%, #6228d7 100%)',
    icon: whiteGlyph(
      'M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0 3.675a6.162 6.162 0 1 0 0 12.324 6.162 6.162 0 0 0 0-12.324zM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm6.406-11.845a1.44 1.44 0 1 0 0 2.881 1.44 1.44 0 0 0 0-2.881z',
    ),
  },
  {
    id: 'gmail',
    label: 'Gmail',
    kind: 'oauth',
    background: '#EA4335',
    icon: whiteGlyph('M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4-8 5-8-5V6l8 5 8-5v2z'),
  },
  {
    id: 'telegram',
    label: 'Telegram',
    kind: 'token',
    background: '#2AABEE',
    settingsHref: '/settings#telegram',
    icon: whiteGlyph(
      'M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z',
    ),
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    kind: 'token',
    background: '#25D366',
    settingsHref: '/settings#whatsapp',
    icon: whiteGlyph(
      'M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413z',
    ),
  },
]

export interface ChannelStatus {
  connected: boolean
  needsReauth: boolean
  displayName: string
  profilePicture: string
}

/** Resolves connected / reauth state for any channel from OAuth integrations or Worker config. */
export function getChannelStatus(
  entry: ChannelCatalogEntry,
  integrations: SocialIntegration[],
  config?: Pick<BotConfig, 'hasTelegramBotToken' | 'hasWhatsAppAccessToken'> | null,
): ChannelStatus {
  if (entry.kind === 'token') {
    const connected =
      entry.id === 'telegram' ? Boolean(config?.hasTelegramBotToken) : Boolean(config?.hasWhatsAppAccessToken)
    return { connected, needsReauth: false, displayName: '', profilePicture: '' }
  }
  const integration = integrations.find((i) => i.provider === entry.id)
  return {
    connected: Boolean(integration),
    needsReauth: integration?.needsReauth ?? false,
    displayName: integration?.displayName ?? '',
    profilePicture: integration?.profilePicture ?? '',
  }
}
