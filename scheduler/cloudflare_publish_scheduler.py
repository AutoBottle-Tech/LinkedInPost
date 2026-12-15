from __future__ import annotations

import datetime as dt
from dataclasses import dataclass

import requests


@dataclass(frozen=True)
class SchedulerDecision:
    should_publish_now: bool
    should_schedule_with_worker: bool
    scheduled_time: dt.datetime | None
    # Set when a minute-level slot could NOT be handed to the Worker (so it goes out on the next hourly run instead).
    note: str | None = None


POST_TIME_FORMAT = '%Y-%m-%d %H:%M'
POST_DATE_FORMAT = '%Y-%m-%d'


def parse_post_time(value: str) -> dt.datetime | None:
    """Parse a Post Time cell. Empty -> None; malformed -> ValueError.

    Accepted shapes match the Worker's ``validatePostTime``: ``YYYY-MM-DD HH:MM`` and the date-only
    ``YYYY-MM-DD`` that the dashboard calendar writes when no time of day is chosen. A date-only value
    means "any time on that day" and is treated as 00:00, i.e. due from the first run on that date.
    """
    trimmed = (value or '').strip()
    if not trimmed:
        return None

    try:
        return dt.datetime.strptime(trimmed, POST_TIME_FORMAT)
    except ValueError:
        return dt.datetime.strptime(trimmed, POST_DATE_FORMAT)


def decide_publish_timing(now: dt.datetime, post_time_str: str) -> SchedulerDecision:
    """Decide what the hourly bot should do with an approved row.

    Post Time is a wall-clock value in the timezone of ``now`` (the bot passes a tz-aware
    ``now`` built from PUBLISH_TIMEZONE; naive ``now`` is also accepted). Rules:

    * Empty Post Time            -> publish immediately.
    * Post Time already reached  -> publish now (``now >= scheduled``), regardless of minute.
      This also catches rows whose slot was missed because a run was delayed or skipped.
    * Top-of-the-hour slot (minute == 0) in the future -> do nothing; the hourly cron run that
      lands on/after that hour publishes it (no minute-level worker task is needed).
    * Off-hour slot (minute != 0) due within the next hour -> hand off to the Cloudflare
      minute-level scheduler. Anything further out is left alone until a later run.

    The Worker interprets the scheduled time it is given as UTC wall time. When ``now`` is in a timezone
    whose offset at the slot is not zero, handing the wall-clock string over would fire the alarm at the
    wrong instant (hours early when the zone is behind UTC, i.e. the post goes out before its time). In
    that case no hand-off is requested and the slot is simply picked up by the first hourly run on/after
    it, which is late by at most an hour but never early.
    """
    scheduled_time = parse_post_time(post_time_str)
    if scheduled_time is None:
        return SchedulerDecision(
            should_publish_now=True,
            should_schedule_with_worker=False,
            scheduled_time=None,
        )

    # Compare wall-clock values; drop tzinfo from ``now`` so aware/naive inputs both work.
    now_wall = now.replace(tzinfo=None)

    if now_wall >= scheduled_time:
        return SchedulerDecision(
            should_publish_now=True,
            should_schedule_with_worker=False,
            scheduled_time=scheduled_time,
        )

    if scheduled_time.minute == 0:
        return SchedulerDecision(
            should_publish_now=False,
            should_schedule_with_worker=False,
            scheduled_time=scheduled_time,
        )

    within_next_hour = scheduled_time <= (now_wall + dt.timedelta(hours=1))
    worker_understands_wall_time = wall_time_is_utc(now.tzinfo, scheduled_time)
    note = None
    if within_next_hour and not worker_understands_wall_time:
        note = (
            'the Worker minute scheduler only understands UTC and PUBLISH_TIMEZONE is not UTC at this time, '
            'so this slot is published by the first hourly run on/after it (up to 1h late, never early)'
        )
    return SchedulerDecision(
        should_publish_now=False,
        should_schedule_with_worker=within_next_hour and worker_understands_wall_time,
        scheduled_time=scheduled_time,
        note=note,
    )


def wall_time_is_utc(tzinfo: dt.tzinfo | None, wall_time: dt.datetime) -> bool:
    """True when ``wall_time`` in ``tzinfo`` denotes the same clock reading in UTC (naive/None counts as UTC)."""
    if tzinfo is None:
        return True
    offset = wall_time.replace(tzinfo=tzinfo).utcoffset()
    return offset is None or offset == dt.timedelta(0)


def schedule_linkedin_publish_with_worker(
    worker_url: str,
    scheduler_secret: str,
    topic: str,
    date_str: str,
    scheduled_time: str,
    topic_id: str | None = None,
) -> None:
    if not worker_url:
        raise RuntimeError(
            'VITE_WORKER_URL is required to schedule minute-level Cloudflare publish tasks.'
        )
    if not scheduler_secret:
        raise RuntimeError(
            'WORKER_SCHEDULER_SECRET is required to schedule minute-level Cloudflare publish tasks.'
        )

    endpoint = f'{worker_url.rstrip("/")}/internal/schedule-linkedin-publish'
    payload: dict[str, str] = {
        'topic': topic,
        'date': date_str,
        'scheduledTime': scheduled_time,
    }
    tid = (topic_id or '').strip()
    if tid:
        payload['topicId'] = tid

    try:
        response = requests.post(
            endpoint,
            headers={
                'Content-Type': 'application/json',
                'X-Scheduler-Secret': scheduler_secret,
            },
            json=payload,
            timeout=30,
        )
    except requests.RequestException as exc:
        raise RuntimeError(f'Cloudflare scheduler request failed: {exc}') from exc
    if not response.ok:
        raise RuntimeError(
            f'Cloudflare scheduler request failed ({response.status_code}): {response.text[:500] or response.reason}'
        )
