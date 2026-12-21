import { executeScheduledPublish, type Env } from '../index';
import {
  buildScheduledPublishTaskName,
  canonicalizeTimeZone,
  parseScheduledTimeToTimestamp,
  resolveTaskInstantMs,
  toUtcIso,
} from './time';
import type { CancelScheduledPublishPayload, ScheduledPublishTask } from './types';

const TASK_STORAGE_KEY = 'scheduled-linkedin-task';
const ATTEMPTS_STORAGE_KEY = 'scheduled-linkedin-attempts';
/** Max times the alarm may throw (and be retried by the runtime) for transient pre-publish errors. */
export const MAX_ALARM_ATTEMPTS = 3;

/**
 * A cancel targets the armed task when it quotes the same schedule string, or - when it names a time zone -
 * resolves to the same UTC instant. Anything else must not clear a newer schedule.
 */
function cancelMatchesArmedTask(stored: ScheduledPublishTask, scheduledTime: string, timeZone: unknown): boolean {
  if (stored.scheduledTime.trim() === scheduledTime) {
    return true;
  }
  const zone = typeof timeZone === 'string' ? canonicalizeTimeZone(timeZone) : null;
  if (!zone) {
    return false;
  }
  const requested = parseScheduledTimeToTimestamp(scheduledTime, zone);
  const armed = resolveTaskInstantMs(stored);
  return requested !== null && armed !== null && requested === armed;
}

export class ScheduledPublishAlarm {
  private state: DurableObjectState;
  private env: Env;

  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== 'POST') {
      return new Response('Not found', { status: 404 });
    }
    if (url.pathname === '/arm') {
      return this.handleArm(request);
    }
    if (url.pathname === '/cancel') {
      return this.handleCancel(request);
    }
    return new Response('Not found', { status: 404 });
  }

  private async handleArm(request: Request): Promise<Response> {
    const task = await request.json<ScheduledPublishTask>();
    const rawZone = typeof task.timeZone === 'string' ? task.timeZone.trim() : '';
    const timeZone = rawZone ? canonicalizeTimeZone(rawZone) : undefined;
    if (rawZone && !timeZone) {
      return Response.json({ success: false, error: `Unknown timeZone "${rawZone.slice(0, 64)}".` }, { status: 400 });
    }
    const scheduledAt = parseScheduledTimeToTimestamp(String(task.scheduledTime || ''), timeZone ?? undefined);
    if (!task.topicId?.trim() || scheduledAt === null) {
      return new Response('Invalid scheduled task payload.', { status: 400 });
    }
    const scheduledAtUtc = toUtcIso(scheduledAt);

    await this.state.storage.put(TASK_STORAGE_KEY, {
      topicId: task.topicId.trim(),
      topic: String(task.topic || '').trim(),
      date: String(task.date || '').trim(),
      scheduledTime: task.scheduledTime.trim(),
      ...(timeZone ? { timeZone } : {}),
      scheduledAtUtc,
      intent: task.intent || 'publish',
      channel: task.channel,
      recipientId: task.recipientId,
      userId: String(task.userId || '').trim().toLowerCase() || undefined,
      documentUrl: task.documentUrl,
      documentTitle: task.documentTitle,
    } satisfies ScheduledPublishTask);
    await this.state.storage.delete(ATTEMPTS_STORAGE_KEY);
    await this.state.storage.setAlarm(scheduledAt);

    return Response.json({
      success: true,
      taskName: buildScheduledPublishTaskName(task.topicId, task.channel),
      scheduledTime: task.scheduledTime.trim(),
      scheduledAtUtc,
      ...(timeZone ? { timeZone } : {}),
    });
  }

  private async handleCancel(request: Request): Promise<Response> {
    const body = await request.json<CancelScheduledPublishPayload>();
    const topicId = String(body.topicId || '').trim();
    const scheduledTime = String(body.scheduledTime || '').trim();
    if (!topicId || !scheduledTime) {
      return Response.json({ success: false, error: 'Missing topicId or scheduledTime.' }, { status: 400 });
    }

    const stored = await this.state.storage.get<ScheduledPublishTask>(TASK_STORAGE_KEY);
    if (!stored) {
      await this.state.storage.deleteAlarm();
      return Response.json({ success: true, cancelled: false });
    }

    if (!cancelMatchesArmedTask(stored, scheduledTime, body.timeZone)) {
      return Response.json(
        { success: false, error: 'Scheduled time does not match the armed task. Refresh and try again.' },
        { status: 409 },
      );
    }

    if (stored.topicId.trim() !== topicId) {
      return Response.json({ success: false, error: 'Row identity does not match the armed task.' }, { status: 409 });
    }

    const requester = String(body.userId || '').trim().toLowerCase();
    if (requester && stored.userId && stored.userId.trim().toLowerCase() !== requester) {
      return Response.json({ success: false, error: 'This scheduled post belongs to another account.' }, { status: 403 });
    }

    await this.state.storage.delete(TASK_STORAGE_KEY);
    await this.state.storage.delete(ATTEMPTS_STORAGE_KEY);
    await this.state.storage.deleteAlarm();
    return Response.json({ success: true, cancelled: true });
  }

  async alarm(): Promise<void> {
    const task = await this.state.storage.get<ScheduledPublishTask>(TASK_STORAGE_KEY);
    if (!task) {
      console.warn('[scheduled-publish] alarm fired but no task is stored (cancelled or already handled)');
      return;
    }

    const clear = async () => {
      await this.state.storage.delete(TASK_STORAGE_KEY);
      await this.state.storage.delete(ATTEMPTS_STORAGE_KEY);
    };

    try {
      const outcome = await executeScheduledPublish(this.env, task);
      console.log('[scheduled-publish] alarm finished', { topicId: task.topicId, userId: task.userId, outcome });
      // Every outcome (published / skipped / failed) is final: failures are recorded on the row and are
      // NOT retried, because a retry could double-post after an ambiguous provider error.
      await clear();
    } catch (error) {
      // Only transient infrastructure errors before the publish claim reach this point.
      const attempts = ((await this.state.storage.get<number>(ATTEMPTS_STORAGE_KEY)) ?? 0) + 1;
      console.error('Scheduled publish alarm errored', {
        topicId: task.topicId,
        userId: task.userId,
        attempt: attempts,
        error: error instanceof Error ? error.message : String(error),
      });
      if (attempts >= MAX_ALARM_ATTEMPTS) {
        console.error('[scheduled-publish] giving up after repeated errors', { topicId: task.topicId, userId: task.userId });
        await clear();
        return;
      }
      await this.state.storage.put(ATTEMPTS_STORAGE_KEY, attempts);
      throw error;
    }
  }
}
