import { useState } from 'react';
import { Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAlert } from '@/components/useAlert';
import { getChannelLabel, type ChannelId } from '@/integrations/channels';
import { useReviewHost } from '../../review/context/reviewHostContext';
import { supportsTestMessage } from '@/services/testMessage';

/** "Send test message" for Telegram, WhatsApp and Gmail; hidden for other channels or when no host is available. */
export function SendTestMessageButton({ channel }: { channel: ChannelId }) {
  const host = useReviewHost();
  const { showToast } = useAlert();
  const [busy, setBusy] = useState(false);
  if (!supportsTestMessage(channel) || !host?.sendTestMessage) return null;
  const label = getChannelLabel(channel);
  const send = host.sendTestMessage;

  const run = async () => {
    setBusy(true);
    try {
      const result = await send(channel);
      showToast({ message: result.message, tone: result.ok ? 'success' : 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-1 rounded-xl border border-border bg-white px-3 py-2 shadow-sm">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        data-testid="send-test-message"
        disabled={busy}
        onClick={() => void run()}
        title={`Sends a short, clearly labelled test message to your ${label} destination. Your draft is not sent.`}
        className="min-h-[36px] justify-center"
      >
        <Send className="mr-1.5 size-3.5" aria-hidden />
        {busy ? 'Sending test…' : `Send test message to ${label}`}
      </Button>
      <p className="text-[11px] leading-snug text-muted">Checks that {label} is set up. Your draft is not sent.</p>
    </div>
  );
}
