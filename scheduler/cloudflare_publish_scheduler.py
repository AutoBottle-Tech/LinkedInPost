from __future__ import annotations

import datetime as dt
from dataclasses import dataclass

import requests


@dataclass(frozen=True)
class SchedulerDecision:
    should_publish_now: bool
    should_schedule_with_worker: bool
    # The Post Time as LOCAL wall time (naive), exactly as the row carries it.
    scheduled_time: dt.datetime | None
    # Set when a minute-level slot could NOT be handed to the Worker (so it goes out on the next hourly run instead).
    note: str | None = None
    # IANA zone ``scheduled_time`` is local to; this is what the Worker is told (``timeZone``) so it arms the alarm at the
    # right UTC instant. None when ``now`` was naive (wall time == UTC) or has no IANA name.
    time_zone: str | None = None
    # The UTC instant ``scheduled_time`` resolves to (DST-safe, see ``resolve_local_instant``); None without a Post Time.
    scheduled_at_utc: dt.datetime | None = None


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


def has_time_of_day(value: str) -> bool:
    """True for ``YYYY-MM-DD HH:MM`` (what the Worker's schedule route accepts), False for a date-only value."""
    try:
        dt.datetime.strptime((value or '').strip(), POST_TIME_FORMAT)
        return True
    except ValueError:
        return False


def zone_name(tzinfo: dt.tzinfo | None) -> str | None:
    """The IANA name of ``tzinfo`` (what the Worker's ``timeZone`` needs), or None when it has none (fixed offsets)."""
    if tzinfo is None:
        return None
    if tzinfo is dt.timezone.utc:
        return 'UTC'
    key = getattr(tzinfo, 'key', None)
    return key if isinstance(key, str) and key else None


def resolve_local_instant(wall: dt.datetime, tzinfo: dt.tzinfo | None) -> dt.datetime:
    """The UTC instant a local wall time denotes, with the same DST rules as the Worker.

    * ambiguous wall time (fall-back repeat)  -> the FIRST occurrence (``fold=0``);
    * nonexistent wall time (spring-forward gap) -> shifted forward by the gap: read with the pre-transition
      offset, which lands just after the gap (02:30 in a 02:00->03:00 jump is 03:30).
    """
    if tzinfo is None:
        return wall.replace(tzinfo=dt.timezone.utc)
    return wall.replace(tzinfo=tzinfo, fold=0).astimezone(dt.timezone.utc)


def decide_publish_timing(now: dt.datetime, post_time_str: str) -> SchedulerDecision:
    """Decide what the hourly bot should do with an approved row.

    Post Time is a wall-clock value in the timezone of ``now`` (the bot passes a tz-aware ``now`` built from
    PUBLISH_TIMEZONE; a naive ``now`` is treated as UTC). All comparisons are made on UTC INSTANTS, so DST
    transitions never make a slot early or hours late. Rules:

    * Empty Post Time            -> publish immediately.
    * Post Time already reached  -> publish now (``now >= slot``), regardless of minute.
      This also catches rows whose slot was missed because a run was delayed or skipped.
    * Slot that falls exactly on a UTC hour boundary -> do nothing; the hourly cron run (``0 * * * *``) that lands
      on/after it publishes it. (In a zone with a 30/45 minute offset such as Asia/Kolkata the local top of the
      hour is NOT a UTC hour boundary, so it takes the minute-level path below.)
    * Any other slot due within the next hour -> hand it to the Cloudflare minute-level scheduler together with
      the IANA ``timeZone`` so the Worker arms its Durable Object alarm at the exact UTC instant. Anything further
      out is left alone until a later run. The hourly run stays the safety net: if the hand-off fails or the alarm
      is lost, the next run after the slot publishes it (late, never early; the Worker's claim and the row status
      make a second publish impossible).
    * A zone without an IANA name (a bare fixed UTC offset) or a date-only Post Time cannot be handed over
      faithfully, so it is left to the hourly run too (explained in ``note``).
    """
    scheduled_time = parse_post_time(post_time_str)
    if scheduled_time is None:
        return SchedulerDecision(
            should_publish_now=True,
            should_schedule_with_worker=False,
            scheduled_time=None,
        )

    tzinfo = now.tzinfo
    zone = zone_name(tzinfo)
    scheduled_at = resolve_local_instant(scheduled_time, tzinfo)
    now_utc = now.astimezone(dt.timezone.utc) if tzinfo is not None else now.replace(tzinfo=dt.timezone.utc)
    common = {'scheduled_time': scheduled_time, 'time_zone': zone, 'scheduled_at_utc': scheduled_at}

    if now_utc >= scheduled_at:
        return SchedulerDecision(should_publish_now=True, should_schedule_with_worker=False, **common)

    if scheduled_at.minute == 0 and scheduled_at.second == 0:
        return SchedulerDecision(should_publish_now=False, should_schedule_with_worker=False, **common)

    if scheduled_at > now_utc + dt.timedelta(hours=1):
        return SchedulerDecision(should_publish_now=False, should_schedule_with_worker=False, **common)

    note = None
    if tzinfo is not None and zone is None:
        note = (
            'PUBLISH_TIMEZONE has no IANA name, so the Worker cannot arm a minute-level alarm for it; '
            'this slot is published by the first hourly run on/after it (up to 1h late, never early)'
        )
    elif not has_time_of_day(post_time_str):
        note = 'a date-only Post Time has no minute to arm; the first hourly run on/after it publishes it'
    if note:
        return SchedulerDecision(should_publish_now=False, should_schedule_with_worker=False, note=note, **common)
    return SchedulerDecision(should_publish_now=False, should_schedule_with_worker=True, **common)


def schedule_linkedin_publish_with_worker(
    worker_url: str,
    scheduler_secret: str,
    topic: str,
    date_str: str,
    scheduled_time: str,
    topic_id: str | None = None,
    time_zone: str | None = None,
) -> dict:
    """Arm the Worker's minute-level publish alarm; returns the Worker's JSON response (``scheduledAtUtc`` etc.).

    ``time_zone`` is the IANA zone ``scheduled_time`` (``YYYY-MM-DD HH:MM``) is LOCAL wall time in. Without it the
    Worker reads the string as UTC.
    """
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
    zone = (time_zone or '').strip()
    if zone:
        payload['timeZone'] = zone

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
    try:
        body = response.json()
    except ValueError:
        return {}
    return body if isinstance(body, dict) else {}
