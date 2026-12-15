import datetime as dt

import pytest

pytest.importorskip('requests')
from scheduler import cloudflare_publish_scheduler as sched  # noqa: E402
from scheduler.cloudflare_publish_scheduler import decide_publish_timing, parse_post_time  # noqa: E402

NOW = dt.datetime(2026, 6, 15, 10, 30)


class TestParsePostTime:
    def test_blank_is_none(self):
        assert parse_post_time('') is None
        assert parse_post_time('   ') is None
        assert parse_post_time(None) is None

    def test_valid(self):
        assert parse_post_time(' 2026-06-15 14:05 ') == dt.datetime(2026, 6, 15, 14, 5)

    def test_date_only_is_midnight_of_that_day(self):
        # the dashboard calendar stores 'YYYY-MM-DD' when no time is picked (Worker validatePostTime allows it)
        assert parse_post_time('2026-06-15') == dt.datetime(2026, 6, 15, 0, 0)

    @pytest.mark.parametrize('bad', ['tomorrow', '2026-06-31', '2026/06/15 10:00', '2026-06-15T10:00', '2026-13-01 10:00', '2026-06-15 25:00'])
    def test_malformed_raises(self, bad):
        with pytest.raises(ValueError):
            parse_post_time(bad)


class TestDecidePublishTiming:
    def test_blank_publishes_now(self):
        d = decide_publish_timing(NOW, '')
        assert (d.should_publish_now, d.should_schedule_with_worker, d.scheduled_time) == (True, False, None)

    def test_past_publishes_now(self):
        d = decide_publish_timing(NOW, '2026-06-15 09:15')
        assert d.should_publish_now and not d.should_schedule_with_worker

    def test_exactly_now_publishes(self):
        assert decide_publish_timing(NOW, '2026-06-15 10:30').should_publish_now

    def test_past_top_of_hour_publishes(self):
        assert decide_publish_timing(NOW, '2026-06-15 10:00').should_publish_now

    def test_future_top_of_hour_waits_for_hourly_run(self):
        d = decide_publish_timing(NOW, '2026-06-15 11:00')
        assert (d.should_publish_now, d.should_schedule_with_worker) == (False, False)
        assert d.scheduled_time == dt.datetime(2026, 6, 15, 11, 0)

    def test_off_hour_within_next_hour_goes_to_worker(self):
        d = decide_publish_timing(NOW, '2026-06-15 11:15')
        assert (d.should_publish_now, d.should_schedule_with_worker) == (False, True)

    def test_boundary_exactly_one_hour_ahead_is_scheduled(self):
        assert decide_publish_timing(NOW, '2026-06-15 11:30').should_schedule_with_worker

    def test_one_minute_beyond_the_hour_is_left_alone(self):
        d = decide_publish_timing(NOW, '2026-06-15 11:31')
        assert (d.should_publish_now, d.should_schedule_with_worker) == (False, False)

    def test_far_future_left_alone(self):
        assert not decide_publish_timing(NOW, '2026-07-01 08:07').should_schedule_with_worker

    def test_timezone_aware_now_compares_wall_clock(self):
        aware = dt.datetime(2026, 6, 15, 10, 30, tzinfo=dt.timezone(dt.timedelta(hours=5)))
        assert decide_publish_timing(aware, '2026-06-15 10:29').should_publish_now
        assert not decide_publish_timing(aware, '2026-06-15 10:31').should_publish_now

    def test_malformed_raises(self):
        with pytest.raises(ValueError):
            decide_publish_timing(NOW, 'soon')


class _Resp:
    def __init__(self, ok=True, status_code=200, text='', reason='OK'):
        self.ok, self.status_code, self.text, self.reason = ok, status_code, text, reason


class TestScheduleWithWorker:
    def test_requires_url_and_secret(self):
        with pytest.raises(RuntimeError, match='VITE_WORKER_URL'):
            sched.schedule_linkedin_publish_with_worker('', 's', 't', 'd', '2026-06-15 11:15')
        with pytest.raises(RuntimeError, match='WORKER_SCHEDULER_SECRET'):
            sched.schedule_linkedin_publish_with_worker('https://w', '', 't', 'd', '2026-06-15 11:15')

    def test_posts_payload_with_secret(self, monkeypatch):
        seen = {}

        def fake_post(url, headers, json, timeout):
            seen.update(url=url, headers=headers, json=json, timeout=timeout)
            return _Resp()

        monkeypatch.setattr(sched.requests, 'post', fake_post)
        sched.schedule_linkedin_publish_with_worker('https://w.example/', 'sek', 'Topic', '2026-06-15', '2026-06-15 11:15', topic_id=' abc ')
        assert seen['url'] == 'https://w.example/internal/schedule-linkedin-publish'
        assert seen['headers']['X-Scheduler-Secret'] == 'sek'
        assert seen['json'] == {'topic': 'Topic', 'date': '2026-06-15', 'scheduledTime': '2026-06-15 11:15', 'topicId': 'abc'}

    def test_omits_blank_topic_id(self, monkeypatch):
        seen = {}
        monkeypatch.setattr(sched.requests, 'post', lambda url, headers, json, timeout: seen.update(json=json) or _Resp())
        sched.schedule_linkedin_publish_with_worker('https://w', 's', 'T', 'D', 'X', topic_id='  ')
        assert 'topicId' not in seen['json']

    def test_http_error_and_network_error_become_runtime_errors(self, monkeypatch):
        monkeypatch.setattr(sched.requests, 'post', lambda *a, **k: _Resp(ok=False, status_code=401, text='nope'))
        with pytest.raises(RuntimeError, match=r'\(401\): nope'):
            sched.schedule_linkedin_publish_with_worker('https://w', 's', 'T', 'D', 'X')

        def boom(*a, **k):
            raise sched.requests.ConnectionError('down')

        monkeypatch.setattr(sched.requests, 'post', boom)
        with pytest.raises(RuntimeError, match='request failed: down'):
            sched.schedule_linkedin_publish_with_worker('https://w', 's', 'T', 'D', 'X')


class TestTimezoneAwareDecisions:
    """The Worker reads the scheduled time as UTC wall time, so a hand-off is only safe where wall time == UTC."""

    BERLIN = dt.datetime(2026, 6, 15, 12, 0, tzinfo=dt.timezone(dt.timedelta(hours=2)))
    NEW_YORK_WINTER = dt.datetime(2026, 1, 15, 6, 0, tzinfo=dt.timezone(dt.timedelta(hours=-5)))

    def test_utc_aware_now_still_hands_off(self):
        now = dt.datetime(2026, 6, 15, 10, 30, tzinfo=dt.timezone.utc)
        assert decide_publish_timing(now, '2026-06-15 10:45').should_schedule_with_worker

    def test_non_utc_offset_never_hands_off(self):
        d = decide_publish_timing(self.BERLIN, '2026-06-15 12:30')
        assert not d.should_publish_now and not d.should_schedule_with_worker

    def test_non_utc_deferral_is_explained(self):
        d = decide_publish_timing(self.BERLIN, '2026-06-15 12:30')
        assert d.note and 'UTC' in d.note
        assert decide_publish_timing(self.BERLIN, '2026-06-15 14:30').note is None  # more than an hour away: nothing to explain yet
        assert decide_publish_timing(self.BERLIN, '2026-06-15 13:00').note is None  # top of the hour: the hourly run is the plan
        utc_now = dt.datetime(2026, 6, 15, 10, 30, tzinfo=dt.timezone.utc)
        assert decide_publish_timing(utc_now, '2026-06-15 10:45').note is None

    def test_non_utc_due_slot_still_publishes(self):
        assert decide_publish_timing(self.BERLIN, '2026-06-15 11:30').should_publish_now

    def test_zero_offset_zone_in_winter_can_hand_off(self):
        from zoneinfo import ZoneInfo

        london_winter = dt.datetime(2026, 1, 15, 10, 30, tzinfo=ZoneInfo('Europe/London'))
        london_summer = dt.datetime(2026, 7, 15, 10, 30, tzinfo=ZoneInfo('Europe/London'))
        assert decide_publish_timing(london_winter, '2026-01-15 10:45').should_schedule_with_worker
        assert not decide_publish_timing(london_summer, '2026-07-15 10:45').should_schedule_with_worker

    def test_wall_time_is_utc_helper(self):
        from zoneinfo import ZoneInfo

        w = dt.datetime(2026, 6, 15, 12, 30)
        assert sched.wall_time_is_utc(None, w)
        assert sched.wall_time_is_utc(dt.timezone.utc, w)
        assert not sched.wall_time_is_utc(ZoneInfo('Europe/Berlin'), w)


class TestScheduleWithWorkerAgainstFake:
    def test_posts_expected_payload_and_secret(self, world):
        sched.schedule_linkedin_publish_with_worker(world.url('worker'), world.SECRET, 'T', '2026-06-15', '2026-06-15 10:30', topic_id='tid')
        assert world.worker_schedules == [{'topic': 'T', 'date': '2026-06-15', 'scheduledTime': '2026-06-15 10:30', 'topicId': 'tid'}]

    def test_wrong_secret_raises_with_status(self, world):
        with pytest.raises(RuntimeError, match=r'\(401\)'):
            sched.schedule_linkedin_publish_with_worker(world.url('worker'), 'bad', 'T', 'd', '2026-06-15 10:30')

    def test_bad_time_is_rejected_by_the_worker(self, world):
        with pytest.raises(RuntimeError, match=r'\(400\)'):
            sched.schedule_linkedin_publish_with_worker(world.url('worker'), world.SECRET, 'T', 'd', 'tomorrow')

    def test_connection_failure_is_wrapped(self):
        with pytest.raises(RuntimeError, match='request failed'):
            sched.schedule_linkedin_publish_with_worker('http://127.0.0.1:9', 's', 'T', 'd', '2026-06-15 10:30')
