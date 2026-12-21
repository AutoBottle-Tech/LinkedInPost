import { MessageCircle, Phone } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { ChipToggle } from '@/components/ui/ChipToggle';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { type ChannelId, CHANNEL_OPTIONS, getChannelLabel, type ChannelOption } from '../../../integrations/channels';
import { type RecipientOption } from '../types';
import { getInstagramDeliveryDescription, getInstagramDeliveryHint } from '../../../integrations/instagram';
import { getLinkedInDeliveryDescription, getLinkedInDeliveryHint } from '../../../integrations/linkedin';
import { getGmailDeliveryDescription, getGmailDeliveryHint } from '../../../integrations/gmail';
import { type DeliverySummary } from '../types';
import { Button } from '@/components/ui/button';
import { ScheduledPublishBanner, type PendingScheduledPublish } from '@/features/scheduled-publish';

export function DashboardDelivery({
  selectedChannel,
  setSelectedChannel,
  deliveryTargetSummary,
  selectedChannelOption,
  recipientMode,
  setRecipientMode,
  selectedRecipientId,
  setSelectedRecipientId,
  activeRecipientOptions,
  manualRecipientId,
  setManualRecipientId,
  lastDeliverySummary,
  pendingScheduledPublish = null,
  scheduledPublishCancelBusy = false,
  onCancelScheduledPublish,
  embedded = false,
  compact = false,
  channelCredentialsConfigured = true,
  onOpenConnections,
  channelReadiness,
}: {
  selectedChannel: ChannelId;
  setSelectedChannel: (val: ChannelId) => void;
  deliveryTargetSummary: string;
  selectedChannelOption: ChannelOption;
  recipientMode: 'saved' | 'manual';
  setRecipientMode: (mode: 'saved' | 'manual') => void;
  selectedRecipientId: string;
  setSelectedRecipientId: (val: string) => void;
  activeRecipientOptions: RecipientOption[];
  manualRecipientId: string;
  setManualRecipientId: (val: string) => void;
  lastDeliverySummary: DeliverySummary | null;
  pendingScheduledPublish?: PendingScheduledPublish | null;
  scheduledPublishCancelBusy?: boolean;
  onCancelScheduledPublish?: () => void | Promise<void>;
  /** Flatten chrome when nested in the Topics right rail. */
  embedded?: boolean;
  /** Tighter spacing and padding (e.g. settings sidebar). */
  compact?: boolean;
  /** False when the selected channel has no API credentials in workspace config. */
  channelCredentialsConfigured?: boolean;
  /** Navigates to /connections. The CTA is hidden when omitted. */
  onOpenConnections?: () => void;
  /** Per-channel ready (connected) state; renders a status dot in the Target dropdown. */
  channelReadiness?: Partial<Record<ChannelId, boolean>>;
}) {
  const targetBlockClass = embedded
    ? compact
      ? 'flex flex-col gap-2 rounded-lg bg-gradient-to-br from-white/70 to-indigo-50/60 p-3 ring-1 ring-indigo-200/40 shadow-sm backdrop-blur-sm'
      : 'flex flex-col gap-3 rounded-xl bg-gradient-to-br from-white/70 to-indigo-50/60 p-4 ring-1 ring-indigo-200/40 shadow-md backdrop-blur-sm transition-all duration-200 hover:ring-indigo-200/60 hover:shadow-lg'
    : 'rounded-2xl border border-indigo-200/40 bg-gradient-to-br from-white/80 to-indigo-50/60 p-6 shadow-lg backdrop-blur-xl transition-all duration-300 hover:shadow-xl hover:border-indigo-200/60';

  const rootGap = compact ? 'gap-2' : 'gap-4';
  const sectionGap = compact ? 'gap-2' : 'gap-3';
  const afterTargetMargin = compact ? 'mt-2' : 'mt-4';
  const recipientTogglesMargin = compact ? 'mt-2' : 'mt-4';
  const recipientBlockMargin = compact ? 'mt-2' : 'mt-3';
  const descMargin = compact ? 'mt-2' : 'mt-4';
  const descHintMargin = compact ? 'mt-1' : 'mt-2';
  const descTextClass = compact ? 'text-xs leading-5 text-ink' : 'text-sm leading-6 text-ink';
  const hintTextClass = compact ? 'text-[11px] leading-4 text-muted' : 'text-xs leading-5 text-muted';

  return (
    <div className={`flex flex-col ${rootGap}`}>
      {!channelCredentialsConfigured ? (
        <div
          className={compact ? 'rounded-lg border border-amber-200/90 bg-amber-50/95 p-2.5 text-[11px] leading-snug text-amber-950' : 'rounded-xl border border-amber-200/90 bg-amber-50/95 p-3 text-xs leading-relaxed text-amber-950'}
          role="status"
        >
          <p className="font-medium text-amber-950">
            {getChannelLabel(selectedChannel)} is not connected for publishing.
          </p>
          {onOpenConnections ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onOpenConnections}
              className={`${compact ? 'mt-2 h-8 min-h-8 rounded-lg' : 'mt-3 h-9 min-h-9 rounded-xl'} w-full cursor-pointer border-amber-300/80 bg-white/90 text-amber-950 hover:bg-white sm:w-auto`}
            >
              Go to Connections
            </Button>
          ) : null}
        </div>
      ) : null}

      {onCancelScheduledPublish ? (
        <ScheduledPublishBanner
          pending={pendingScheduledPublish ?? null}
          onCancel={onCancelScheduledPublish}
          cancelBusy={scheduledPublishCancelBusy}
        />
      ) : null}

      <div className={targetBlockClass}>
        <div className={`flex flex-col ${sectionGap}`}>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink/70">Target</p>
            <Select
              value={selectedChannel}
              onValueChange={(val) => setSelectedChannel(val as ChannelId)}
              itemToStringLabel={(v) => getChannelLabel(v as ChannelId)}
            >
              <SelectTrigger aria-label="Delivery channel" className={compact ? 'mt-1 h-9 min-h-9' : 'mt-1'}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CHANNEL_OPTIONS.map((channel) => (
                  <SelectItem key={channel.value} value={channel.value}>
                    <span className="flex items-center gap-2">
                      {channelReadiness ? (
                        <span
                          className={`size-2 shrink-0 rounded-full ${channelReadiness[channel.value] ? 'bg-emerald-500' : 'bg-slate-300'}`}
                          aria-hidden
                        />
                      ) : null}
                      {channel.label}
                      {channelReadiness ? (
                        <span className="text-[10px] text-muted">
                          {channelReadiness[channel.value] ? 'Ready' : 'Not connected'}
                        </span>
                      ) : null}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className={afterTargetMargin}>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink/70">Current destination</p>
          <p className={`mt-1 font-semibold text-ink ${compact ? 'text-xs' : 'text-sm'}`}>{deliveryTargetSummary}</p>
          
          {selectedChannelOption.requiresRecipient ? (
            <>
              <div className={`${recipientTogglesMargin} flex flex-wrap items-center gap-1.5`}>
                <ChipToggle
                  type="button"
                  selected={recipientMode === 'saved'}
                  onClick={() => setRecipientMode('saved')}
                  className={compact ? 'min-h-8 px-2.5 py-1 text-[11px]' : 'min-h-9 px-3 py-1.5 text-xs'}
                >
                  {selectedChannel === 'telegram' ? 'Saved chat' : 'Saved recipient'}
                </ChipToggle>
                <ChipToggle
                  type="button"
                  selected={recipientMode === 'manual'}
                  onClick={() => setRecipientMode('manual')}
                  className={compact ? 'min-h-8 px-2.5 py-1 text-[11px]' : 'min-h-9 px-3 py-1.5 text-xs'}
                >
                  {selectedChannel === 'telegram' ? 'Manual chat ID' : 'Manual number'}
                </ChipToggle>
              </div>

              {recipientMode === 'saved' ? (
                <label className={`${recipientBlockMargin} block`}>
                  <span className={`mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-ink/70 ${compact ? '[&_svg]:h-3.5 [&_svg]:w-3.5' : ''}`}>
                    <MessageCircle className="h-4 w-4" /> {selectedChannel === 'telegram' ? 'Chat' : 'Recipient'}
                  </span>
                  <Select
                    value={selectedRecipientId}
                    onValueChange={(val) => setSelectedRecipientId(val as string)}
                    disabled={activeRecipientOptions.length === 0}
                    itemToStringLabel={(v) => {
                      const r = activeRecipientOptions.find((opt) => opt.value === v);
                      return r ? `${r.label} (${r.value})` : String(v ?? '');
                    }}
                  >
                    <SelectTrigger className={compact ? 'h-9 min-h-9' : undefined}>
                      <SelectValue placeholder={`No saved ${selectedChannel === 'telegram' ? 'chats' : 'recipients'} configured yet`} />
                    </SelectTrigger>
                    <SelectContent>
                      {activeRecipientOptions.map((recipient) => (
                        <SelectItem key={`${recipient.label}-${recipient.value}`} value={recipient.value}>
                          {recipient.label} ({recipient.value})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
              ) : (
                <label className={`${recipientBlockMargin} block`}>
                  <span className={`mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-ink/70 ${compact ? '[&_svg]:h-3.5 [&_svg]:w-3.5' : ''}`}>
                    {selectedChannel === 'telegram' ? <MessageCircle className="h-4 w-4" /> : <Phone className="h-4 w-4" />}{' '}
                    {selectedChannel === 'telegram' ? 'Chat ID' : 'Phone number'}
                  </span>
                  <Input
                    type="text"
                    value={manualRecipientId}
                    onChange={(e) => setManualRecipientId(e.target.value)}
                    placeholder={selectedChannel === 'telegram' ? '@my_channel or -1001234567890' : '+14155550101'}
                    className={`w-full rounded-lg border border-violet-200/55 bg-white/85 px-3 text-ink shadow-sm outline-none backdrop-blur-md transition-[border-color,box-shadow] duration-200 placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-primary/20 focus:ring-offset-2 focus:ring-offset-canvas ${compact ? 'min-h-8 py-1.5 text-xs' : 'min-h-9 py-2 text-sm'}`}
                  />
                </label>
              )}
            </>
          ) : selectedChannel === 'instagram' ? (
            <>
              <p className={`${descMargin} ${descTextClass}`}>{getInstagramDeliveryDescription()}</p>
              <p className={`${descHintMargin} ${hintTextClass}`}>{getInstagramDeliveryHint()}</p>
            </>
          ) : selectedChannel === 'gmail' ? (
            <>
              <p className={`${descMargin} ${descTextClass}`}>{getGmailDeliveryDescription()}</p>
              <p className={`${descHintMargin} ${hintTextClass}`}>{getGmailDeliveryHint()}</p>
            </>
          ) : (
            <>
              <p className={`${descMargin} ${descTextClass}`}>{getLinkedInDeliveryDescription()}</p>
              <p className={`${descHintMargin} ${hintTextClass}`}>{getLinkedInDeliveryHint()}</p>
            </>
          )}
        </div>
      </div>

      {lastDeliverySummary ? (
        <div
          className={
            compact
              ? 'rounded-lg border border-success-border/90 bg-success-surface/95 p-2.5'
              : 'rounded-2xl border border-success-border/90 bg-success-surface/95 p-4'
          }
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <p
              className={
                compact
                  ? 'text-[10px] font-semibold uppercase tracking-wider text-success-ink'
                  : 'text-[11px] font-semibold uppercase tracking-wider text-success-ink'
              }
            >
              Last delivery
            </p>
            <Badge variant="neutral" size="sm" className="border-success-border/80 bg-white/90 text-ink normal-case">
              {getChannelLabel(lastDeliverySummary.channel)}
            </Badge>
            <Badge variant="neutral" size="sm" className="border-success-border/80 bg-white/90 text-ink normal-case">
              {lastDeliverySummary.mediaMode === 'image' ? 'Image post' : 'Text post'}
            </Badge>
          </div>
          <p className={`${compact ? 'mt-1 text-[11px] leading-4' : 'mt-2 text-xs leading-5'} text-muted`}>
            {lastDeliverySummary.channel === 'whatsapp' || lastDeliverySummary.channel === 'telegram'
              ? `Delivered to ${lastDeliverySummary.recipientLabel}.`
              : lastDeliverySummary.channel === 'instagram'
                ? lastDeliverySummary.recipientLabel === 'connected account'
                  ? 'Published to Instagram using the connected professional account.'
                  : `Published to Instagram as @${lastDeliverySummary.recipientLabel}.`
                : lastDeliverySummary.channel === 'gmail'
                  ? `Sent to ${lastDeliverySummary.recipientLabel} via Gmail.`
                  : 'Delivered to LinkedIn using the approved text and selected media.'}
          </p>
        </div>
      ) : null}
    </div>
  );
}
