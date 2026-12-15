"""Offline end-to-end tests for Post Time scheduling: `linkedin_bot.py publish` with a frozen clock and PUBLISH_TIMEZONE."""
from __future__ import annotations

import datetime as dt
from zoneinfo import ZoneInfo

import pytest

DATE = '2026-06-15'
SUMMER_NOON_UTC = dt.datetime(2026, 6, 15, 10, 0, tzinfo=dt.timezone.utc)  # 12:00 Berlin, 06:00 New York, 15:30 Kolkata


def frozen(instant):
    def patch(bot):
        bot.publish_now = lambda: instant.astimezone(ZoneInfo(bot.PUBLISH_TIMEZONE))
    return patch


def seed(world, post_time, tid='t1', topic='scheduled topic', row_index=2):
    topics = world.tab_rows('Topics') or [['Topic', 'Date', 'Topic Id']]
    topics.append([topic, DATE, tid])
    world.set_tab('Topics', topics)
    world.seed_d1_row(topicId=tid, topic=topic, date=DATE, topicRowIndex=row_index, postTime=post_time, selectedText=f'text {tid}')


def run(run_bot, world, tz, post_time, instant=SUMMER_NOON_UTC):
    seed(world, post_time)
    res = run_bot('publish', env={'PUBLISH_TIMEZONE': tz}, patch=frozen(instant))
    posted = bool(world.linkedin_posts)
    return res, posted, list(world.worker_schedules)


class TestUtc:
    @pytest.mark.parametrize('post_time', ['', '2026-06-15 09:30', '2026-06-15 10:00', '2026-06-15 00:00', '2026-06-14 23:59', '2026-06-15', '2026-06-14'])
    def test_due_rows_are_published(self, world, run_bot, post_time):
        res, posted, sched = run(run_bot, world, 'UTC', post_time)
        assert res.rc == 0, res.out
        assert posted and world.d1_rows['t1']['status'] == 'Published' and not sched

    @pytest.mark.parametrize('post_time', ['2026-06-15 11:00', '2026-06-15 12:00', '2026-06-15 23:59', '2026-06-16', '2026-06-16 09:00', '2026-07-01 09:00'])
    def test_future_rows_are_left_alone(self, world, run_bot, post_time):
        res, posted, sched = run(run_bot, world, 'UTC', post_time)
        if post_time == '2026-06-15 11:00':
            assert not sched  # top-of-hour slot: the hourly run that lands on it publishes, no worker task needed
        assert res.rc == 0, res.out
        assert not posted and world.d1_rows['t1']['status'] == 'Approved'

    def test_off_hour_slot_within_the_hour_is_handed_to_the_worker(self, world, run_bot):
        res, posted, sched = run(run_bot, world, 'UTC', '2026-06-15 10:30')
        assert res.rc == 0, res.out
        assert not posted and world.d1_rows['t1']['status'] == 'Approved'
        assert sched == [{'topic': 'scheduled topic', 'date': DATE, 'scheduledTime': '2026-06-15 10:30', 'topicId': 't1'}]
        [call] = world.calls('worker', path_contains='schedule-linkedin-publish')
        assert call.headers['x-scheduler-secret'] == world.SECRET

    def test_off_hour_slot_more_than_an_hour_away_is_not_scheduled_yet(self, world, run_bot):
        res, posted, sched = run(run_bot, world, 'UTC', '2026-06-15 11:30')
        assert res.rc == 0 and not posted and not sched

    def test_slot_missed_by_a_late_run_is_still_published(self, world, run_bot):
        res, posted, _ = run(run_bot, world, 'UTC', '2026-06-15 09:47', instant=dt.datetime(2026, 6, 15, 10, 41, tzinfo=dt.timezone.utc))
        assert res.rc == 0 and posted

    def test_worker_handoff_failure_is_reported_and_row_not_posted_early(self, world, run_bot):
        world.fault('worker', 500, {'ok': False, 'error': 'DO unavailable', 'code': 'INTERNAL_ERROR'}, path_contains='schedule-linkedin-publish', times=None)
        res, posted, _ = run(run_bot, world, 'UTC', '2026-06-15 10:30')
        assert res.rc == 1 and 'could not schedule' in res.out and not posted

    def test_malformed_post_time_fails_that_row_but_not_the_rest(self, world, run_bot):
        seed(world, '15/06/2026 09:00', tid='bad', topic='bad row')
        seed(world, '', tid='good', topic='good row', row_index=3)
        res = run_bot('publish', patch=frozen(SUMMER_NOON_UTC))
        assert res.rc == 1 and 'malformed Post Time' in res.out
        assert [p['text'] for p in world.linkedin_posts] == ['text good']
        assert world.d1_rows['bad']['status'] == 'Approved'

    def test_date_only_post_time_from_the_dashboard_calendar_is_accepted(self, world, run_bot):
        """The Worker's validatePostTime allows 'YYYY-MM-DD'; the bot used to treat it as malformed forever."""
        res, posted, _ = run(run_bot, world, 'UTC', '2026-06-15')
        assert res.rc == 0 and posted and 'malformed' not in res.out


class TestOtherTimezones:
    def test_berlin_wall_clock_is_interpreted_in_berlin(self, world, run_bot):
        # 10:00 UTC is 12:00 in Berlin, so '11:30' is already due there (it would still be 90 minutes away in UTC)
        res, posted, _ = run(run_bot, world, 'Europe/Berlin', '2026-06-15 11:30')
        assert res.rc == 0 and posted

    def test_berlin_future_slot_is_not_published_early(self, world, run_bot):
        res, posted, _ = run(run_bot, world, 'Europe/Berlin', '2026-06-15 13:00')
        assert res.rc == 0 and not posted

    @pytest.mark.parametrize('tz, post_time', [
        ('Europe/Berlin', '2026-06-15 12:30'),
        ('America/New_York', '2026-06-15 06:30'),
        ('Asia/Kolkata', '2026-06-15 16:00'),
    ])
    def test_no_worker_handoff_when_the_worker_would_read_the_time_as_utc(self, world, run_bot, tz, post_time):
        """The Worker arms alarms from the string as UTC. Handing a New York 06:30 to it would fire at 06:30 UTC,
        i.e. hours in the past, and post immediately. In non-UTC zones the hourly run picks the slot up instead."""
        res, posted, sched = run(run_bot, world, tz, post_time)
        assert res.rc == 0, res.out
        assert not sched and not posted and world.d1_rows['t1']['status'] == 'Approved'

    def test_new_york_row_due_in_local_time_is_published(self, world, run_bot):
        res, posted, _ = run(run_bot, world, 'America/New_York', '2026-06-15 05:59')
        assert res.rc == 0 and posted

    def test_new_york_row_is_not_published_while_utc_reading_would_say_due(self, world, run_bot):
        # '08:00' is in the past if read as UTC (10:00) but 2 hours away in New York (06:00)
        res, posted, _ = run(run_bot, world, 'America/New_York', '2026-06-15 08:00')
        assert res.rc == 0 and not posted

    def test_kolkata_half_hour_offset(self, world, run_bot):
        res, posted, _ = run(run_bot, world, 'Asia/Kolkata', '2026-06-15 15:30')
        assert res.rc == 0 and posted

    def test_slot_inside_the_spring_forward_gap_publishes_after_the_gap(self, world, run_bot):
        # Berlin clocks jump 02:00 -> 03:00 on 2026-03-29; 02:30 never exists but must not wedge the row.
        after_gap = dt.datetime(2026, 3, 29, 1, 30, tzinfo=dt.timezone.utc)  # 03:30 CEST
        res, posted, _ = run(run_bot, world, 'Europe/Berlin', '2026-03-29 02:30', instant=after_gap)
        assert res.rc == 0 and posted

    def test_slot_in_the_repeated_fall_back_hour(self, world, run_bot):
        # 2026-10-25 02:15 happens twice in Berlin; 00:30 UTC is 02:30 CEST (first pass) -> already due.
        first_pass = dt.datetime(2026, 10, 25, 0, 30, tzinfo=dt.timezone.utc)
        res, posted, _ = run(run_bot, world, 'Europe/Berlin', '2026-10-25 02:15', instant=first_pass)
        assert res.rc == 0 and posted

    def test_invalid_timezone_fails_before_anything_is_posted(self, world, run_bot):
        seed(world, '')
        res = run_bot('publish', env={'PUBLISH_TIMEZONE': 'Mars/Olympus_Mons'})
        assert res.rc == 1 and 'not a valid IANA timezone' in res.out and not world.linkedin_posts
