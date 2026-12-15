import { Bot, FileText, Send, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface StarterEmptyStateProps {
  /** Focus the Add topic box. */
  onAddTopic: () => void;
  /** Open the campaign planner (week plan). */
  onPlanWeek?: () => void;
  /** Open channel connections. */
  onConnectChannels?: () => void;
}

const STEPS = [
  { icon: FileText, title: 'Add an idea', body: 'Type a topic in the box at the top. A rough thought is enough.' },
  { icon: Sparkles, title: 'Generate a draft', body: 'We write variants in your voice. Pick one and tweak it.' },
  { icon: Send, title: 'Publish or schedule', body: 'Send it to LinkedIn, Instagram, Telegram, WhatsApp or email.' },
] as const;

/** First-run empty state for the topics page: the three core actions. */
export function StarterEmptyState({ onAddTopic, onPlanWeek, onConnectChannels }: StarterEmptyStateProps) {
  return (
    <section
      aria-labelledby="starter-heading"
      className="glass-panel rounded-2xl border border-dashed border-violet-200/50 px-6 py-10 text-center"
    >
      <div className="glass-inset mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full text-muted">
        <Bot className="h-6 w-6" strokeWidth={1.5} aria-hidden />
      </div>
      <h2 id="starter-heading" className="text-base font-semibold text-ink">
        Create your first post in 3 steps
      </h2>
      <ol className="mx-auto mt-6 grid max-w-3xl gap-4 text-left sm:grid-cols-3">
        {STEPS.map((s, i) => (
          <li key={s.title} className="rounded-xl border border-violet-100 bg-white/70 p-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-ink">
              <span className="flex size-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-white">
                {i + 1}
              </span>
              {s.title}
            </p>
            <p className="mt-2 text-xs text-muted">{s.body}</p>
          </li>
        ))}
      </ol>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
        <Button type="button" onClick={onAddTopic}>
          Add your first topic
        </Button>
        {onPlanWeek ? (
          <Button type="button" variant="outline" onClick={onPlanWeek}>
            Plan a week of posts
          </Button>
        ) : null}
        {onConnectChannels ? (
          <Button type="button" variant="ghost" onClick={onConnectChannels}>
            Connect accounts
          </Button>
        ) : null}
      </div>
    </section>
  );
}
