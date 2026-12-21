export interface ScheduledPublishTask {
  /** Stable row identity (Topics column C / D1 topic_id). */
  topicId: string;
  topic: string;
  date: string;
  /**
   * "YYYY-MM-DD HH:mm". UTC wall time when `timeZone` is absent; LOCAL wall time in `timeZone` otherwise.
   */
  scheduledTime: string;
  /** Optional canonical IANA zone `scheduledTime` (and the row's Post Time) is expressed in. */
  timeZone?: string;
  /**
   * The armed UTC instant (ISO-8601). Set by the Durable Object on arm; the alarm and the "was it rescheduled?"
   * check compare INSTANTS, never raw strings.
   */
  scheduledAtUtc?: string;
  intent?: 'publish' | 'republish';
  channel?: string;
  recipientId?: string;
  /** LinkedIn native document (PDF carousel): public URL + title, used at execution time. */
  documentUrl?: string;
  documentTitle?: string;
  /** The user who scheduled the post — used to resolve per-user social tokens at execution time. */
  userId?: string;
}

/** Client + DO `/cancel` body — `scheduledTime` must match the armed task to avoid clearing a newer schedule. */
export interface CancelScheduledPublishPayload {
  topicId: string;
  scheduledTime: string;
  /** Zone `scheduledTime` is expressed in (same meaning as on the task). When given, the armed INSTANT is compared. */
  timeZone?: string;
  channel?: string;
  /** Owner of the armed task; the DO refuses to cancel it for anyone else. */
  userId?: string;
}
