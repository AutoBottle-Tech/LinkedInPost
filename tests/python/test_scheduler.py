import datetime as dt

import pytest
from zoneinfo import ZoneInfo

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
    def __init__(self, ok=True, status_code=200, text='', reason='OK', body=None):
        self.ok, self.status_code, self.text, self.reason, self._body = ok, status_code, text, reason, body

    def json(self):
        if self._body is None:
            raise ValueError('no json')
        return self._body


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

    def test_time_zone_is_sent_only_when_given_and_the_response_is_returned(self, monkeypatch):
        seen = []
        reply = {'success': True, 'scheduledAtUtc': '2026-06-15T10:30:00.000Z'}
        monkeypatch.setattr(sched.requests, 'post', lambda url, headers, json, timeout: seen.append(json) or _Resp(body=reply))
        out = sched.schedule_linkedin_publish_with_worker('https://w', 's', 'T', 'D', '2026-06-15 12:30', topic_id='x', time_zone=' Europe/Berlin ')
        assert seen[-1]['timeZone'] == 'Europe/Berlin' and out == reply
        assert sched.schedule_linkedin_publish_with_worker('https://w', 's', 'T', 'D', '2026-06-15 12:30', topic_id='x') == reply
        assert 'timeZone' not in seen[-1]

    def test_non_json_success_body_is_an_empty_dict(self, monkeypatch):
        monkeypatch.setattr(sched.requests, 'post', lambda *a, **k: _Resp(text='ok'))
        assert sched.schedule_linkedin_publish_with_worker('https://w', 's', 'T', 'D', 'X') == {}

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
    """Slots are resolved to UTC instants in the zone of ``now`` and handed to the Worker with that IANA zone."""

    @staticmethod
    def at(tz, *args):
        return dt.datetime(*args, tzinfo=ZoneInfo(tz))

    def test_utc_aware_now_hands_off_with_utc_zone(self):
        now = dt.datetime(2026, 6, 15, 10, 30, tzinfo=dt.timezone.utc)
        d = decide_publish_timing(now, '2026-06-15 10:45')
        assert d.should_schedule_with_worker and d.time_zone == 'UTC'
        assert d.scheduled_at_utc == dt.datetime(2026, 6, 15, 10, 45, tzinfo=dt.timezone.utc)

    def test_naive_now_is_utc_and_has_no_zone(self):
        d = decide_publish_timing(NOW, '2026-06-15 11:15')
        assert d.should_schedule_with_worker and d.time_zone is None

    @pytest.mark.parametrize('tz, now_args, slot, utc_slot', [
        ('Europe/Berlin', (2026, 6, 15, 12, 0), '2026-06-15 12:30', dt.datetime(2026, 6, 15, 10, 30)),
        ('Europe/Berlin', (2026, 1, 15, 12, 0), '2026-01-15 12:30', dt.datetime(2026, 1, 15, 11, 30)),
        ('America/New_York', (2026, 6, 15, 6, 0), '2026-06-15 06:30', dt.datetime(2026, 6, 15, 10, 30)),
        ('America/New_York', (2026, 1, 15, 6, 0), '2026-01-15 06:30', dt.datetime(2026, 1, 15, 11, 30)),
        ('Asia/Kolkata', (2026, 6, 15, 15, 40), '2026-06-15 16:05', dt.datetime(2026, 6, 15, 10, 35)),
        ('Asia/Kathmandu', (2026, 6, 15, 16, 0), '2026-06-15 16:20', dt.datetime(2026, 6, 15, 10, 35)),
    ])
    def test_off_hour_slot_is_handed_off_in_every_zone(self, tz, now_args, slot, utc_slot):
        d = decide_publish_timing(self.at(tz, *now_args), slot)
        assert (d.should_publish_now, d.should_schedule_with_worker, d.note) == (False, True, None)
        assert d.time_zone == tz
        assert d.scheduled_at_utc == utc_slot.replace(tzinfo=dt.timezone.utc)

    def test_kolkata_local_top_of_hour_is_not_a_utc_hour_so_it_is_armed(self):
        # 16:00 IST = 10:30 UTC; the hourly cron (at :00 UTC) would only get to it at 11:00 UTC (16:30 IST)
        d = decide_publish_timing(self.at('Asia/Kolkata', 2026, 6, 15, 15, 40), '2026-06-15 16:00')
        assert d.should_schedule_with_worker and d.scheduled_at_utc.minute == 30

    def test_berlin_local_top_of_hour_is_a_utc_hour_and_left_to_the_cron(self):
        d = decide_publish_timing(self.at('Europe/Berlin', 2026, 6, 15, 12, 10), '2026-06-15 13:00')
        assert (d.should_publish_now, d.should_schedule_with_worker, d.note) == (False, False, None)

    def test_slot_more_than_an_hour_away_is_left_alone_everywhere(self):
        assert not decide_publish_timing(self.at('America/New_York', 2026, 6, 15, 6, 0), '2026-06-15 07:15').should_schedule_with_worker
        assert not decide_publish_timing(self.at('Asia/Kolkata', 2026, 6, 15, 15, 0), '2026-06-15 16:20').should_schedule_with_worker

    def test_due_slot_publishes_in_any_zone(self):
        assert decide_publish_timing(self.at('Europe/Berlin', 2026, 6, 15, 12, 0), '2026-06-15 11:30').should_publish_now
        assert decide_publish_timing(self.at('America/New_York', 2026, 6, 15, 6, 0), '2026-06-15 05:59').should_publish_now
        assert not decide_publish_timing(self.at('America/New_York', 2026, 6, 15, 6, 0), '2026-06-15 08:00').should_publish_now

    def test_slot_is_never_due_early_in_a_non_utc_zone(self):
        # 08:00 would be due if read as UTC (10:00 UTC now) but is two hours away in New York
        d = decide_publish_timing(self.at('America/New_York', 2026, 6, 15, 6, 0), '2026-06-15 08:00')
        assert not d.should_publish_now

    def test_spring_forward_gap_slot_shifts_forward(self):
        # Berlin 02:00 -> 03:00 on 2026-03-29: 02:30 does not exist and resolves to 03:30 CEST = 01:30 UTC
        d = decide_publish_timing(self.at('Europe/Berlin', 2026, 3, 29, 1, 50), '2026-03-29 02:30')
        assert d.scheduled_at_utc == dt.datetime(2026, 3, 29, 1, 30, tzinfo=dt.timezone.utc)
        assert d.should_schedule_with_worker  # 00:50 UTC now, 40 minutes away in real time

    def test_fall_back_ambiguous_slot_picks_the_first_occurrence(self):
        # Berlin 02:15 on 2026-10-25 happens twice; the first is CEST = 00:15 UTC
        d = decide_publish_timing(self.at('Europe/Berlin', 2026, 10, 25, 1, 50), '2026-10-25 02:15')
        assert d.scheduled_at_utc == dt.datetime(2026, 10, 25, 0, 15, tzinfo=dt.timezone.utc)
        assert d.should_schedule_with_worker

    def test_real_elapsed_time_not_wall_clock_decides_the_hour_window_across_dst(self):
        # 01:50 CET + 70 wall minutes = 03:00 CEST would look 70 minutes away; in real time (spring-forward) it is 10.
        now = dt.datetime(2026, 3, 29, 0, 50, tzinfo=dt.timezone.utc).astimezone(ZoneInfo('Europe/Berlin'))
        d = decide_publish_timing(now, '2026-03-29 03:05')
        assert d.should_schedule_with_worker

    def test_zone_without_iana_name_is_not_handed_off_and_says_why(self):
        fixed = dt.datetime(2026, 6, 15, 12, 0, tzinfo=dt.timezone(dt.timedelta(hours=2)))
        d = decide_publish_timing(fixed, '2026-06-15 12:30')
        assert not d.should_publish_now and not d.should_schedule_with_worker
        assert d.note and 'IANA' in d.note and d.time_zone is None
        assert decide_publish_timing(fixed, '2026-06-15 14:30').note is None
        assert decide_publish_timing(fixed, '2026-06-15 13:00').note is None
        assert decide_publish_timing(fixed, '2026-06-15 11:30').should_publish_now

    def test_date_only_post_time_is_never_handed_off(self):
        # 00:00 IST is 18:30 UTC, an off-hour instant, but the Worker route needs 'YYYY-MM-DD HH:mm'
        d = decide_publish_timing(self.at('Asia/Kolkata', 2026, 6, 15, 23, 50), '2026-06-16')
        assert not d.should_publish_now and not d.should_schedule_with_worker and d.note

    def test_resolve_local_instant_and_zone_name_helpers(self):
        assert sched.zone_name(None) is None and sched.zone_name(dt.timezone.utc) == 'UTC'
        assert sched.zone_name(ZoneInfo('Asia/Kolkata')) == 'Asia/Kolkata'
        assert sched.zone_name(dt.timezone(dt.timedelta(hours=1))) is None
        assert sched.resolve_local_instant(dt.datetime(2026, 6, 15, 12, 30), ZoneInfo('Europe/Berlin')) == dt.datetime(2026, 6, 15, 10, 30, tzinfo=dt.timezone.utc)
        assert sched.resolve_local_instant(dt.datetime(2026, 6, 15, 12, 30), None) == dt.datetime(2026, 6, 15, 12, 30, tzinfo=dt.timezone.utc)


class TestScheduleWithWorkerAgainstFake:
    def test_posts_expected_payload_and_secret(self, world):
        sched.schedule_linkedin_publish_with_worker(world.url('worker'), world.SECRET, 'T', '2026-06-15', '2026-06-15 10:30', topic_id='tid')
        assert world.worker_schedules == [{'topic': 'T', 'date': '2026-06-15', 'scheduledTime': '2026-06-15 10:30', 'topicId': 'tid'}]

    def test_wrong_secret_raises_with_status(self, world):
        with pytest.raises(RuntimeError, match=r'\(401\)'):
            sched.schedule_linkedin_publish_with_worker(world.url('worker'), 'bad', 'T', 'd', '2026-06-15 10:30')

    def test_time_zone_is_sent_and_the_utc_instant_comes_back(self, world):
        out = sched.schedule_linkedin_publish_with_worker(world.url('worker'), world.SECRET, 'T', '2026-06-15', '2026-06-15 06:30', topic_id='tid', time_zone='America/New_York')
        assert world.worker_schedules[-1]['timeZone'] == 'America/New_York'
        assert out['scheduledAtUtc'] == '2026-06-15T10:30:00.000Z'

    def test_unknown_time_zone_is_rejected_by_the_worker(self, world):
        with pytest.raises(RuntimeError, match=r'\(400\).*timeZone'):
            sched.schedule_linkedin_publish_with_worker(world.url('worker'), world.SECRET, 'T', 'd', '2026-06-15 10:30', time_zone='Mars/Base')

    def test_bad_time_is_rejected_by_the_worker(self, world):
        with pytest.raises(RuntimeError, match=r'\(400\)'):
            sched.schedule_linkedin_publish_with_worker(world.url('worker'), world.SECRET, 'T', 'd', 'tomorrow')

    def test_connection_failure_is_wrapped(self):
        with pytest.raises(RuntimeError, match='request failed'):
            sched.schedule_linkedin_publish_with_worker('http://127.0.0.1:9', 's', 'T', 'd', '2026-06-15 10:30')
