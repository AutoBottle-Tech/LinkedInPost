/**
 * Render job HTTP handlers. Dependencies (D1, secrets, GitHub dispatch) are injected so the
 * logic is testable and index.ts only wires them. Auth: creation/status use the scheduler secret
 * (internal automation); the callback uses an HMAC signature from the Actions job.
 */
import { verifyRenderCallback } from './hmac';
import {
  canonicalJson, canTransition, findActiveJobBySpec, getJob, insertJob, isRenderStatus, sha256Hex, updateJob,
  type RenderJobRow,
} from './jobs';

/** GitHub caps repository_dispatch client_payload at roughly 64 KB; stay well under it. */
export const MAX_INLINE_SPEC_BYTES = 48 * 1024;
export const RENDER_EVENT_TYPE = 'render_video';

export interface RenderDeps {
  db: D1Database;
  schedulerSecret: string;
  callbackSecret: string;
  /** Sends `repository_dispatch` with the given event type and client_payload. */
  dispatch: (eventType: string, clientPayload: Record<string, unknown>) => Promise<unknown>;
  newJobId: () => string;
  nowSeconds: () => number;
}

export const json = (body: unknown, status = 200) => Response.json(body, { status });

export function publicJob(row: RenderJobRow) {
  return {
    jobId: row.job_id,
    scriptId: row.script_id,
    status: row.status,
    attempts: row.attempts,
    ghaRunId: row.gha_run_id,
    outputPrefix: row.output_prefix,
    outputs: row.outputs_json ? JSON.parse(row.outputs_json) : null,
    qa: row.qa_json ? JSON.parse(row.qa_json) : null,
    publish: row.publish_json ? JSON.parse(row.publish_json) : null,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function authorizeScheduler(request: Request, deps: RenderDeps): Response | null {
  const provided = String(request.headers.get('X-Scheduler-Secret') || '').trim();
  if (!deps.schedulerSecret || provided !== deps.schedulerSecret) {
    return json({ ok: false, error: 'Unauthorized scheduler request.' }, 401);
  }
  return null;
}

export interface CoreResult {
  status: number;
  body: { ok: boolean; error?: string; data?: unknown };
}

const asResponse = (r: CoreResult) => json(r.body, r.status);

/** Shared by the internal HTTP endpoint and the session-authenticated dashboard action. */
export async function createRenderJobCore(
  deps: RenderDeps,
  input: { script?: unknown; topic?: unknown; profile?: unknown; userId?: unknown; force?: unknown },
): Promise<CoreResult> {
  const topic = typeof input.topic === 'string' ? input.topic.trim() : '';
  const profile = input.profile === 'linkedin_b2b' ? 'linkedin_b2b' : 'reel_short';
  const script = input.script;
  let scriptId: string;
  let specText: string;
  let hashText: string;
  if (!script && topic) {
    // Topic-only: the Actions job drafts and validates the script itself.
    if (topic.length > 300) return { status: 400, body: { ok: false, error: 'topic must be at most 300 characters.' } };
    specText = '';
    hashText = canonicalJson({ topic, profile });
    scriptId = `topic-${(await sha256Hex(hashText)).slice(0, 10)}`;
  } else {
    if (!script || typeof script !== 'object' || Array.isArray(script)) {
      return { status: 400, body: { ok: false, error: 'Provide a VideoScript JSON object or a topic.' } };
    }
    scriptId = String((script as Record<string, unknown>).id || '').trim();
    if (!scriptId) {
      return { status: 400, body: { ok: false, error: 'script.id is required.' } };
    }
    specText = canonicalJson(script);
    hashText = specText;
  }
  if (new TextEncoder().encode(specText).byteLength > MAX_INLINE_SPEC_BYTES) {
    return { status: 413, body: { ok: false, error: `script is larger than ${MAX_INLINE_SPEC_BYTES} bytes; inline dispatch is limited.` } };
  }
  const userId = String(input.userId || '').trim();
  const specHash = await sha256Hex(hashText);

  if (!input.force) {
    const existing = await findActiveJobBySpec(deps.db, userId, specHash);
    if (existing) {
      return { status: 200, body: { ok: true, data: { ...publicJob(existing), reused: true } } };
    }
  }

  const jobId = deps.newJobId();
  // Separate prefix: the existing bucket prefix is an image archive with its own cleanup rules.
  const outputPrefix = `video-renders/${jobId}`;
  await insertJob(deps.db, { jobId, userId, scriptId, specHash, outputPrefix });
  try {
    await deps.dispatch(RENDER_EVENT_TYPE, { job_id: jobId, output_prefix: outputPrefix, spec: specText, topic: specText ? '' : topic, profile });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'dispatch failed';
    await updateJob(deps.db, jobId, { status: 'failed', error: `dispatch: ${message}` });
    return { status: 502, body: { ok: false, error: message, data: { jobId } } };
  }
  await updateJob(deps.db, jobId, { incrementAttempts: true });
  const row = (await getJob(deps.db, jobId))!;
  return { status: 202, body: { ok: true, data: { ...publicJob(row), reused: false } } };
}

export async function handleCreateRenderJob(request: Request, deps: RenderDeps): Promise<Response> {
  const denied = authorizeScheduler(request, deps);
  if (denied) return denied;
  let body: { script?: unknown; topic?: unknown; profile?: unknown; userId?: unknown; force?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'Body must be JSON.' }, 400);
  }
  return asResponse(await createRenderJobCore(deps, body));
}

export async function handleRenderCallback(request: Request, deps: RenderDeps): Promise<Response> {
  const raw = await request.text();
  const verdict = await verifyRenderCallback(deps.callbackSecret, request.headers.get('X-Render-Signature'), raw, deps.nowSeconds());
  if (!verdict.ok) {
    return json({ ok: false, error: `Unauthorized: ${verdict.reason}.` }, 401);
  }
  // Replay protection: a given signature is accepted once (the signer stamps a fresh timestamp per call).
  const sigHash = await sha256Hex(request.headers.get('X-Render-Signature') || '');
  const inserted = await deps.db
    .prepare('INSERT OR IGNORE INTO render_callback_nonces (sig_hash, seen_at) VALUES (?1, ?2)')
    .bind(sigHash, deps.nowSeconds())
    .run();
  const changes = Number((inserted as { meta?: { changes?: number }; changes?: number }).meta?.changes ?? (inserted as { changes?: number }).changes ?? 1);
  if (changes === 0) {
    return json({ ok: false, error: 'Replayed callback.' }, 409);
  }
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: 'Body must be JSON.' }, 400);
  }
  const jobId = String(body.job_id || '').trim();
  const next = body.status;
  if (!jobId || !isRenderStatus(next) || !['rendering', 'ready', 'qa_failed', 'failed'].includes(next)) {
    return json({ ok: false, error: 'job_id and a callback status (rendering, ready, qa_failed, failed) are required.' }, 400);
  }
  const job = await getJob(deps.db, jobId);
  if (!job) {
    return json({ ok: false, error: 'Unknown job.' }, 404);
  }
  if (!canTransition(job.status, next)) {
    return json({ ok: false, error: `Cannot move job from ${job.status} to ${next}.` }, 409);
  }
  // A late failure report from the runner must never overwrite a finished render or an approved job.
  if (next === 'failed' && !['queued', 'rendering', 'failed'].includes(job.status)) {
    return json({ ok: false, error: `Ignoring runner failure for a job that is already ${job.status}.` }, 409);
  }
  await updateJob(deps.db, jobId, {
    status: next,
    gha_run_id: body.gha_run_id != null ? String(body.gha_run_id) : undefined,
    outputs_json: body.outputs ? JSON.stringify(body.outputs) : undefined,
    qa_json: body.qa ? JSON.stringify(body.qa) : undefined,
    error: body.error != null ? String(body.error).slice(0, 2000) : undefined,
  });
  return json({ ok: true, data: publicJob((await getJob(deps.db, jobId))!) });
}

export async function handleRenderJobStatus(request: Request, deps: RenderDeps): Promise<Response> {
  const denied = authorizeScheduler(request, deps);
  if (denied) return denied;
  const body = (await request.json().catch(() => ({}))) as { job_id?: unknown };
  const row = await getJob(deps.db, String(body.job_id || '').trim());
  return row ? json({ ok: true, data: publicJob(row) }) : json({ ok: false, error: 'Unknown job.' }, 404);
}
