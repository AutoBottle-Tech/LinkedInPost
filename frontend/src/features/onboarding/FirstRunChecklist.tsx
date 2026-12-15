import { useState, type FormEvent } from 'react';
import { CheckCircle2, Circle, Link2, Plus, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/cn';

const DISMISS_KEY = 'lip.firstRunChecklist.dismissed';

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

export interface FirstRunChecklistProps {
  /** True once at least one topic exists. */
  hasTopics: boolean;
  linkedinConnected: boolean;
  /** True when a model is already chosen (or the viewer cannot change it). */
  modelChosen: boolean;
  /** Settings is admin-only; non-admins see the step as informational. */
  canOpenSettings: boolean;
  /** When false, topics are stored only in the workspace database (no Google Sheet sync). */
  sheetConnected: boolean;
  loading: boolean;
  newTopic: string;
  setNewTopic: (value: string) => void;
  onAddTopic: (e: FormEvent) => void | Promise<void>;
  addingTopic: boolean;
  onConnectLinkedIn: () => void;
  onPickModel: () => void;
}

function StepIcon({ done }: { done: boolean }) {
  return done ? (
    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-label="Done" />
  ) : (
    <Circle className="mt-0.5 h-5 w-5 shrink-0 text-ink/30" aria-hidden />
  );
}

/**
 * First-run checklist for the Topics page: the three actions that unlock the create -> review -> publish loop.
 * Hides itself once every step is done (or when dismissed), so it never nags returning users.
 */
export function FirstRunChecklist({
  hasTopics,
  linkedinConnected,
  modelChosen,
  canOpenSettings,
  sheetConnected,
  loading,
  newTopic,
  setNewTopic,
  onAddTopic,
  addingTopic,
  onConnectLinkedIn,
  onPickModel,
}: FirstRunChecklistProps) {
  const [dismissed, setDismissed] = useState(readDismissed);

  const done = [hasTopics, linkedinConnected, modelChosen].filter(Boolean).length;
  if (dismissed || loading || done === 3) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* ignore */
    }
  };

  return (
    <section
      aria-labelledby="first-run-heading"
      data-testid="first-run-checklist"
      className="glass-panel mb-5 rounded-2xl border border-white/55 p-4 shadow-card sm:p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="first-run-heading" className="font-heading text-base font-semibold text-ink">
            {hasTopics ? 'Finish setting up' : 'Create your first post'}
          </h2>
          <p className="mt-0.5 text-xs text-muted">{done} of 3 done · it takes about two minutes</p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          className="rounded-lg p-1 text-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          aria-label="Dismiss checklist"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <ol className="mt-4 space-y-4">
        <li className="flex gap-3">
          <StepIcon done={hasTopics} />
          <div className="min-w-0 flex-1">
            <p className={cn('text-sm font-semibold', hasTopics ? 'text-ink/60 line-through' : 'text-ink')}>
              Add your first topic
            </p>
            {!hasTopics ? (
              <form onSubmit={onAddTopic} className="mt-2 flex flex-col gap-2 sm:flex-row">
                <Input
                  value={newTopic}
                  onChange={(e) => setNewTopic(e.target.value)}
                  placeholder="e.g. Why small teams ship faster"
                  aria-label="Topic"
                  disabled={addingTopic}
                  className="h-9 flex-1 text-sm"
                />
                <Button
                  type="submit"
                  size="md"
                  disabled={addingTopic || !newTopic.trim()}
                  className="gap-1.5 rounded-xl"
                >
                  <Plus className="h-4 w-4" aria-hidden />
                  {addingTopic ? 'Adding…' : 'Add topic'}
                </Button>
              </form>
            ) : null}
          </div>
        </li>

        <li className="flex gap-3">
          <StepIcon done={linkedinConnected} />
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
            <div>
              <p className={cn('text-sm font-semibold', linkedinConnected ? 'text-ink/60 line-through' : 'text-ink')}>
                Connect LinkedIn
              </p>
              <p className="text-xs text-muted">Needed to publish. You can draft and review without it.</p>
            </div>
            {!linkedinConnected ? (
              <Button type="button" variant="outline" size="md" className="gap-1.5 rounded-xl" onClick={onConnectLinkedIn}>
                <Link2 className="h-4 w-4" aria-hidden />
                Connect LinkedIn
              </Button>
            ) : null}
          </div>
        </li>

        <li className="flex gap-3">
          <StepIcon done={modelChosen} />
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
            <div>
              <p className={cn('text-sm font-semibold', modelChosen ? 'text-ink/60 line-through' : 'text-ink')}>
                Pick a model
              </p>
              <p className="text-xs text-muted">
                {canOpenSettings
                  ? 'Choose the AI model that writes your drafts.'
                  : 'A workspace admin chooses the AI model that writes drafts.'}
              </p>
            </div>
            {!modelChosen && canOpenSettings ? (
              <Button type="button" variant="outline" size="md" className="gap-1.5 rounded-xl" onClick={onPickModel}>
                <Sparkles className="h-4 w-4" aria-hidden />
                Open settings
              </Button>
            ) : null}
          </div>
        </li>
      </ol>

      {!sheetConnected ? (
        <p className="mt-4 border-t border-border/60 pt-3 text-xs leading-5 text-muted">
          Topics are saved locally in your workspace. Connect a Google Sheet on the Connections page if you also want
          them synced to a spreadsheet.
        </p>
      ) : null}
    </section>
  );
}
