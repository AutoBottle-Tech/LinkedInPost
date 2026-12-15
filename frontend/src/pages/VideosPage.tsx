import { useCallback, useEffect, useRef, useState } from 'react';
import type { BackendApi, RenderJob, VideoChannel } from '../services/backendApi';
import { Button } from '@/components/ui/button';
import {
  VIDEO_CHANNELS, buildPublishChannels, canPublish, isActiveJob, parseScriptJson, statusLabel, type ChannelDraft,
} from './videoJobs';

const POLL_MS = 10_000;

function JobCard({ job, idToken, api, onChanged }: { job: RenderJob; idToken: string; api: BackendApi; onChanged: (j: RenderJob) => void }) {
  const [drafts, setDrafts] = useState<Partial<Record<VideoChannel, ChannelDraft>>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const master = job.outputs?.['master.mp4']?.signed_url;
  const failedChecks = job.qa?.checks.filter((c) => !c.passed && c.severity === 'error') ?? [];
  const draft = (id: VideoChannel): ChannelDraft => drafts[id] ?? { selected: false, caption: '', recipientId: '' };
  const patch = (id: VideoChannel, p: Partial<ChannelDraft>) => setDrafts((d) => ({ ...d, [id]: { ...draft(id), ...p } }));

  const publish = async () => {
    const { channels, error } = buildPublishChannels(drafts, job.publish ?? {});
    if (error) return setMessage(error);
    const names = channels.map((c) => c.channel).join(', ');
    if (!window.confirm(`Approve this video and publish it to: ${names}? This posts publicly.`)) return;
    setBusy(true);
    setMessage(null);
    try {
      onChanged(await api.publishRenderJob(idToken, job.jobId, channels, job.status === 'ready'));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Publish failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="glass-panel rounded-2xl p-5 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-heading text-base font-semibold text-ink">{job.scriptId}</p>
          <p className="text-xs text-muted">{new Date(job.createdAt.replace(' ', 'T') + 'Z').toLocaleString()} · job {job.jobId}</p>
        </div>
        <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary" data-testid="job-status">
          {statusLabel(job.status)}
        </span>
      </div>

      {job.error ? <p className="mt-3 text-sm text-red-600">{job.error}</p> : null}
      {job.status === 'qa_failed' && failedChecks.length > 0 ? (
        <ul className="mt-3 list-disc pl-5 text-sm text-red-600">
          {failedChecks.map((c) => <li key={c.name}>{c.name}: {c.detail}</li>)}
        </ul>
      ) : null}

      {master ? (
        <video className="mt-4 max-h-[28rem] rounded-xl bg-black" src={master} controls playsInline preload="metadata" />
      ) : null}

      {canPublish(job) ? (
        <div className="mt-4 space-y-3">
          {VIDEO_CHANNELS.map((def) => {
            const d = draft(def.id);
            const result = job.publish?.[def.id];
            return (
              <div key={def.id} className="rounded-xl border border-border/60 p-3">
                <label className="flex items-center gap-2 text-sm font-medium text-ink">
                  <input type="checkbox" checked={d.selected} disabled={result?.status === 'published'} onChange={(e) => patch(def.id, { selected: e.target.checked })} />
                  {def.label}
                  {result?.status === 'published' ? <span className="text-xs text-green-600">published</span> : null}
                  {result?.status === 'failed' ? <span className="text-xs text-red-600">failed: {result.error}</span> : null}
                </label>
                {d.selected ? (
                  <div className="mt-2 grid gap-2">
                    {def.needsRecipient ? (
                      <input className="rounded-lg border border-border/60 bg-transparent px-3 py-2 text-sm" placeholder={def.recipientLabel} value={d.recipientId} onChange={(e) => patch(def.id, { recipientId: e.target.value })} />
                    ) : null}
                    <textarea className="min-h-16 rounded-lg border border-border/60 bg-transparent px-3 py-2 text-sm" placeholder="Caption" value={d.caption} onChange={(e) => patch(def.id, { caption: e.target.value })} />
                  </div>
                ) : null}
              </div>
            );
          })}
          <Button type="button" onClick={publish} disabled={busy}>{busy ? 'Publishing…' : job.status === 'ready' ? 'Approve and publish' : 'Publish'}</Button>
          {message ? <p className="text-sm text-red-600">{message}</p> : null}
        </div>
      ) : null}
    </li>
  );
}

export function VideosPage({ idToken, api }: { idToken: string; api: BackendApi }) {
  const [jobs, setJobs] = useState<RenderJob[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scriptText, setScriptText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [topic, setTopic] = useState('');
  const [profile, setProfile] = useState<'reel_short' | 'linkedin_b2b'>('reel_short');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    try {
      setJobs(await api.listRenderJobs(idToken));
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load videos.');
    }
  }, [api, idToken]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Keep polling only while something is rendering.
  const anyActive = jobs.some(isActiveJob);
  useEffect(() => {
    if (!anyActive) return;
    timer.current = setTimeout(() => void refresh(), POLL_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [anyActive, jobs, refresh]);

  const create = async () => {
    const { script, error } = parseScriptJson(scriptText);
    if (error || !script) return setFormError(error);
    setCreating(true);
    setFormError(null);
    try {
      await api.createRenderJob(idToken, { script });
      setScriptText('');
      await refresh();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not start the render.');
    } finally {
      setCreating(false);
    }
  };

  const createFromTopic = async () => {
    setCreating(true);
    setFormError(null);
    try {
      await api.createRenderJob(idToken, { topic: topic.trim(), profile });
      setTopic('');
      await refresh();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not start the render.');
    } finally {
      setCreating(false);
    }
  };

  const replace = (next: RenderJob) => setJobs((all) => all.map((j) => (j.jobId === next.jobId ? next : j)));

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4">
      <section className="glass-panel rounded-2xl p-5 shadow-card">
        <h2 className="font-heading text-lg font-semibold text-ink">New video</h2>
        <p className="mt-1 text-sm text-muted">Give a topic and the script is drafted, validated and rendered for you.</p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input aria-label="Video topic" className="flex-1 rounded-lg border border-border/60 bg-transparent px-3 py-2 text-sm" maxLength={300} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Why retries need jitter" />
          <select aria-label="Profile" className="rounded-lg border border-border/60 bg-transparent px-2 py-2 text-sm" value={profile} onChange={(e) => setProfile(e.target.value as 'reel_short' | 'linkedin_b2b')}>
            <option value="reel_short">Short reel (12–30 s)</option>
            <option value="linkedin_b2b">LinkedIn B2B (30–75 s)</option>
          </select>
          <Button type="button" onClick={createFromTopic} disabled={creating || !topic.trim()}>{creating ? 'Starting…' : 'Draft and render'}</Button>
        </div>
        <h3 className="mt-5 text-sm font-semibold text-ink">Or paste a script</h3>
        <p className="mt-1 text-sm text-muted">Paste a VideoScript JSON. It renders in GitHub Actions, then appears below for review.</p>
        <textarea className="mt-3 min-h-40 w-full rounded-lg border border-border/60 bg-transparent px-3 py-2 font-mono text-xs" value={scriptText} onChange={(e) => setScriptText(e.target.value)} placeholder='{"id": "my-video", "profile": "reel_short", ...}' />
        {formError ? <p className="mt-2 text-sm text-red-600">{formError}</p> : null}
        <Button className="mt-3" type="button" onClick={create} disabled={creating || !scriptText.trim()}>{creating ? 'Starting…' : 'Render video'}</Button>
      </section>
      {loadError ? <p className="text-sm text-red-600">{loadError}</p> : null}
      <ul className="flex list-none flex-col gap-4 p-0">
        {jobs.map((j) => <JobCard key={j.jobId} job={j} idToken={idToken} api={api} onChanged={replace} />)}
      </ul>
      {jobs.length === 0 && !loadError ? <p className="text-sm text-muted">No videos yet.</p> : null}
    </div>
  );
}
