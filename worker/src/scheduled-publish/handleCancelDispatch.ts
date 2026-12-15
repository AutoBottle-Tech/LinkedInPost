import { ForbiddenError, ValidationError } from '../errors';
import { resolveTimeZoneInput } from './time';
import { cancelScheduledPublish } from './durablePublishScheduler';
import type { ScheduledPublishSchedulerEnv } from './durablePublishScheduler';

export async function handleCancelScheduledPublishDispatch(
  env: ScheduledPublishSchedulerEnv,
  payload: Record<string, unknown>,
): Promise<{ success: true; cancelled: boolean }> {
  const topicId = String(payload.topicId || '').trim();
  const scheduledTime = String(payload.scheduledTime || '').trim();
  const channelRaw = payload.channel;
  const channel = typeof channelRaw === 'string' && channelRaw.trim() ? channelRaw.trim() : undefined;
  if (!topicId || !scheduledTime) {
    throw new ValidationError('Missing topicId or scheduledTime to cancel scheduled publish.');
  }
  const timeZone = resolveTimeZoneInput(payload.timeZone);
  const userId = typeof payload.userId === 'string' && payload.userId.trim() ? payload.userId.trim() : undefined;
  const response = await cancelScheduledPublish(env, { topicId, scheduledTime, timeZone, channel, userId });
  const body = (await response.json()) as { success?: boolean; cancelled?: boolean; error?: string };
  if (!response.ok) {
    const message = body.error || `Could not cancel scheduled publish (${response.status}).`;
    if (response.status === 403) throw new ForbiddenError(message);
    if (response.status >= 400 && response.status < 500) throw new ValidationError(message, 'CANCEL_CONFLICT');
    throw new Error(message);
  }
  if (!body.success) {
    throw new Error(body.error || 'Could not cancel scheduled publish.');
  }
  return { success: true, cancelled: Boolean(body.cancelled) };
}
