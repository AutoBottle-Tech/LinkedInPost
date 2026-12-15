import { useState, type FormEvent } from 'react';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export interface FirstPostCtaProps {
  /** Adds the topic, drafts it (when AI drafting is available) and opens the editor. */
  onCreateFirstPost: (topic: string) => void | Promise<unknown>;
  stage: 'idle' | 'adding' | 'generating';
  /** True when AI drafting is available, so the copy can promise a draft instead of a blank editor. */
  willGenerate: boolean;
}

/**
 * The empty Topics page's one obvious next step: type a topic, press the primary button, land in the editor
 * with a draft (add topic -> generate -> editor). Only rendered while the workspace has no topics.
 */
export function FirstPostCta({ onCreateFirstPost, stage, willGenerate }: FirstPostCtaProps) {
  const [topic, setTopic] = useState('');
  const busy = stage !== 'idle';

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!topic.trim() || busy) return;
    void onCreateFirstPost(topic);
  };

  return (
    <div
      data-testid="first-post-cta"
      className="glass-panel rounded-2xl border border-dashed border-violet-200/50 px-5 py-10 text-center sm:px-6 sm:py-14"
    >
      <div className="glass-inset mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full text-primary">
        <Sparkles className="h-6 w-6" strokeWidth={1.5} aria-hidden />
      </div>
      <h2 className="text-base font-semibold text-ink">No topics yet</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted">
        {willGenerate
          ? 'Tell us what you want to post about. We will write a first draft and open it for you to edit.'
          : 'Tell us what you want to post about. We will save it and open the editor so you can write it.'}
      </p>
      <form onSubmit={submit} className="mx-auto mt-5 flex max-w-xl flex-col gap-2 sm:flex-row">
        <Input
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="e.g. Why small teams ship faster"
          aria-label="Your first topic"
          disabled={busy}
          className="h-11 flex-1 text-sm sm:h-10"
        />
        <Button
          type="submit"
          size="md"
          disabled={busy || !topic.trim()}
          className="min-h-11 gap-1.5 rounded-xl px-5 sm:min-h-10"
        >
          <Sparkles className="h-4 w-4" aria-hidden />
          {stage === 'adding' ? 'Adding topic…' : stage === 'generating' ? 'Writing your draft…' : 'Create your first post'}
        </Button>
      </form>
      <p className="mt-3 text-xs text-muted" role="status" aria-live="polite">
        {stage === 'generating' ? 'This usually takes under a minute.' : ''}
      </p>
    </div>
  );
}
