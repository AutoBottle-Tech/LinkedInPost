"""The real Python bot against the REAL Worker (`wrangler dev --local`: local D1 migrations, Durable Object alarms,
dev bypass auth) and the real generation-worker, with every upstream (Gemini / xAI / OpenRouter / LinkedIn / GitHub /
SerpApi) replaced by scripts/fake-upstream. Google Sheets / Docs / GCS / SerpApi / LinkedIn *for the bot itself* are the
in-process fakes from ``tests/python/fakes``.

This is the contract test between ``linkedin_bot.py`` / ``linkedin_d1.py`` / ``scheduler/`` and ``worker/src``:
``/internal/*`` routes, SheetRow validation, ``scheduledTime`` format, status codes and the minute-level alarm hand-off.

Booting wrangler takes ~1 minute, so the stack is started once per session. Needs ``npm ci`` (wrangler) and node.
"""
from __future__ import annotations

import datetime as dt
import importlib
import time
import types
from zoneinfo import ZoneInfo

import pytest

pytest.importorskip('requests')
pytest.importorskip('googleapiclient')
pytest.importorskip('google.cloud.storage')
pytest.importorskip('cryptography')

from tests.python.fakes import real_stack  # noqa: E402

_missing = real_stack.prerequisites_missing()
pytestmark = pytest.mark.skipif(_missing is not None, reason=f'real Worker stack unavailable: {_missing}')

_PROXY_VARS = ('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy')
DATE = '2026-06-15'


@pytest.fixture(scope='session')
def stack():
    s = real_stack.RealStack.start()
    yield s
    s.stop()


@pytest.fixture
def rw(stack, world, monkeypatch, capsys):
    """(stack, run) where run(action, env=..., patch=...) runs linkedin_bot.main() against the real Worker."""
    stack.wait_ready()
    stack.fake_reset()
    stack.retire_rows()
    touched: set[str] = set()

    def run(action, env=None, patch=None):
        for name in _PROXY_VARS:
            monkeypatch.delenv(name, raising=False)
        full = world.env(**{**stack.env, 'LINKEDIN_API_BASE_URL': world.url('linkedin'), **(env or {})})
        for name, value in full.items():
            monkeypatch.setenv(name, value)
            touched.add(name)
        import linkedin_bot

        importlib.reload(linkedin_bot)
        if patch:
            patch(linkedin_bot)
        capsys.readouterr()
        rc = linkedin_bot.main(['linkedin_bot.py', action])
        return types.SimpleNamespace(rc=rc, out=capsys.readouterr().out)

    yield stack, run

    with pytest.MonkeyPatch.context() as mp:
        for name in touched:
            mp.delenv(name, raising=False)
        import linkedin_bot

        importlib.reload(linkedin_bot)


def uid(prefix: str) -> str:
    return f'{prefix}-{int(time.time() * 1000) % 10**9}'


def sheet_row(**fields):
    """A Worker SheetRow exactly as linkedin_d1.build_worker_sheet_row produces it."""
    import linkedin_d1

    base = dict(
        topic_row_index=2, topic_id=uid('tid'), topic='Real worker topic', date=DATE, status='Approved',
        variant1='v1', variant2='v2', variant3='v3', variant4='v4', image_link1='', image_link2='', image_link3='', image_link4='',
        selected_text='Final text from the real worker run', source_sheet='Draft',
    )
    base.update(fields)
    return linkedin_d1.build_worker_sheet_row(**base)


def seed_topic(world, row):
    topics = world.tab_rows('Topics') or [['Topic', 'Date', 'Topic Id']]
    topics.append([row['topic'], row['date'], row['topicId']])
    world.set_tab('Topics', topics)


# ---------------------------------------------------------------------------------------------------------------------
# Python <-> Worker contract
# ---------------------------------------------------------------------------------------------------------------------
class TestInternalContract:
    def test_wrong_or_missing_secret_is_401(self, stack):
        assert stack.internal('merged-rows', secret='nope')[0] == 401
        assert stack.internal('merged-rows', secret=None)[0] == 401

    def test_unknown_internal_route_is_404_json(self, stack):
        status, body = stack.internal('no-such-route')
        assert status == 404 and body['ok'] is False

    def test_upsert_then_merged_rows_roundtrips_a_bot_built_row(self, stack):
        row = sheet_row(post_time='2026-06-15 09:30')
        status, body = stack.upsert(row)
        assert (status, body) == (200, {'ok': True}), body
        got = stack.rows()[row['topicId']]
        for key in ('topic', 'date', 'status', 'variant1', 'selectedText', 'postTime', 'sourceSheet'):
            assert got[key] == row[key], key

    @pytest.mark.parametrize('missing', ['topic', 'date', 'topicId'])
    def test_upsert_rejects_rows_missing_required_fields(self, stack, missing):
        row = sheet_row()
        del row[missing]
        status, body = stack.upsert(row)
        assert status == 400 and body['code'] == 'VALIDATION_ERROR' and missing in body['error']

    def test_bot_client_surfaces_worker_errors(self, stack, monkeypatch):
        import linkedin_d1

        monkeypatch.setenv('VITE_WORKER_URL', stack.worker_url)
        monkeypatch.setenv('WORKER_SCHEDULER_SECRET', 'wrong-secret')
        monkeypatch.setenv('WORKER_RETRY_BACKOFF_SECONDS', '0')
        with pytest.raises(RuntimeError, match='401.*WORKER_SCHEDULER_SECRET'):
            linkedin_d1.worker_get_merged_rows()

    def test_schedule_endpoint_validates_scheduled_time_and_topic(self, stack):
        row = sheet_row(post_time='2026-06-15 09:30')
        assert stack.upsert(row)[0] == 200
        bad_time, body = stack.internal('schedule-linkedin-publish', {'topic': row['topic'], 'date': DATE, 'scheduledTime': '15/06/2026 09:30', 'topicId': row['topicId']})
        assert bad_time == 400 and 'YYYY-MM-DD HH:mm' in body['error']
        no_time, _ = stack.internal('schedule-linkedin-publish', {'topic': row['topic'], 'date': DATE, 'topicId': row['topicId']})
        assert no_time == 400
        unknown, body = stack.internal('schedule-linkedin-publish', {'scheduledTime': '2030-01-01 10:30'})
        assert unknown == 400 and 'topicId' in body['error']

    @pytest.mark.parametrize('tz, local, utc', [
        ('America/New_York', '2030-07-15 06:30', '2030-07-15T10:30:00.000Z'),
        ('America/New_York', '2030-01-15 06:30', '2030-01-15T11:30:00.000Z'),
        ('Asia/Kolkata', '2030-07-15 16:00', '2030-07-15T10:30:00.000Z'),
        ('Europe/Berlin', '2030-07-15 12:30', '2030-07-15T10:30:00.000Z'),
        ('Europe/Berlin', '2030-03-31 02:30', '2030-03-31T01:30:00.000Z'),   # spring-forward gap shifts forward
        ('Europe/Berlin', '2030-10-27 02:15', '2030-10-27T00:15:00.000Z'),   # fall-back repeat: first occurrence
        ('UTC', '2030-07-15 10:30', '2030-07-15T10:30:00.000Z'),
        (None, '2030-07-15 10:30', '2030-07-15T10:30:00.000Z'),              # no zone: unchanged UTC behaviour
    ])
    def test_schedule_endpoint_resolves_the_time_zone_to_a_utc_instant(self, stack, tz, local, utc):
        row = sheet_row(post_time=local)
        assert stack.upsert(row)[0] == 200
        payload = {'topic': row['topic'], 'date': DATE, 'scheduledTime': local, 'topicId': row['topicId'], **({'timeZone': tz} if tz else {})}
        status, body = stack.internal('schedule-linkedin-publish', payload)
        assert status == 200, body
        assert body['scheduledAtUtc'] == utc and body['scheduledTime'] == local

    def test_schedule_endpoint_rejects_an_unknown_time_zone(self, stack):
        row = sheet_row(post_time='2030-07-15 10:30')
        assert stack.upsert(row)[0] == 200
        status, body = stack.internal('schedule-linkedin-publish', {'topic': row['topic'], 'date': DATE, 'scheduledTime': '2030-07-15 10:30', 'topicId': row['topicId'], 'timeZone': 'Mars/Olympus_Mons'})
        assert status == 400 and 'timeZone' in str(body), body


# ---------------------------------------------------------------------------------------------------------------------
# bot draft -> real generation pipeline
# ---------------------------------------------------------------------------------------------------------------------
class TestDraftAgainstRealWorker:
    def test_draft_generates_four_variants_through_the_real_pipeline(self, rw, world):
        stack, run = rw
        topic = uid('Real pipeline topic')
        world.seed_topics([(topic, DATE)])
        res = run('draft')
        assert res.rc == 0, res.out

        topics = world.tab_rows('Topics')
        tid = topics[1][2]
        assert tid, 'the bot must stamp a Topic Id on the Topics row'
        row = stack.rows()[tid]
        assert row['status'] == 'Drafted' and row['topic'] == topic and row['date'] == DATE
        assert all(row[f'variant{i}'].strip() for i in range(1, 5)), row
        assert len({row[f'variant{i}'] for i in range(1, 5)}) == 4, 'variants must be distinct'
        assert sum(1 for i in range(1, 5) if row[f'imageLink{i}']) >= 1
        assert len(world.gcs_objects) >= 1
        # the draft tab mirror is written from the same row
        draft = world.tab_rows('Draft')
        assert len(draft) >= 2 and draft[1][0] == topic

    def test_draft_is_idempotent_and_never_regenerates_existing_rows(self, rw, world):
        stack, run = rw
        topic = uid('Idempotent topic')
        world.seed_topics([(topic, DATE)])
        assert run('draft').rc == 0
        first = dict(stack.rows()[world.tab_rows('Topics')[1][2]])
        requests_before = len(stack.fake_state()['llm']['requests'])
        res = run('draft')
        assert res.rc == 0, res.out
        assert len(stack.fake_state()['llm']['requests']) == requests_before, 'second run must not call the LLM again'
        assert stack.rows()[first['topicId']]['variant1'] == first['variant1']

    def test_llm_failure_is_reported_and_leaves_no_half_row(self, rw, world):
        stack, run = rw
        topic = uid('LLM down topic')
        world.seed_topics([(topic, DATE)])
        stack.fake_control(llm='http500')
        res = run('draft')
        assert res.rc != 0, res.out
        assert not [r for r in stack.rows().values() if r['topic'] == topic and r['status'] == 'Drafted']
        stack.fake_control(llm='ok')
        res = run('draft')  # recovers on the next run
        assert res.rc == 0, res.out
        assert [r for r in stack.rows().values() if r['topic'] == topic and r['status'] == 'Drafted']


# ---------------------------------------------------------------------------------------------------------------------
# bot publish against real D1
# ---------------------------------------------------------------------------------------------------------------------
class TestPublishAgainstRealWorker:
    def test_approved_row_is_published_and_marked_in_real_d1(self, rw, world):
        stack, run = rw
        row = sheet_row(topic=uid('Publish topic'))
        seed_topic(world, row)
        assert stack.upsert(row)[0] == 200
        res = run('publish')
        assert res.rc == 0, res.out
        assert [p['text'] for p in world.linkedin_posts] == [row['selectedText']]
        got = stack.rows()[row['topicId']]
        assert got['status'] == 'Published' and got['publishedAt'] and got['sourceSheet'] == 'Post'
        assert run('publish').rc == 0 and len(world.linkedin_posts) == 1, 'a second run must never post again'

    def test_off_hour_slot_is_armed_on_the_real_alarm_and_the_worker_publishes_it(self, rw, world):
        """bot -> /internal/schedule-linkedin-publish -> Durable Object alarm -> the Worker posts to LinkedIn itself."""
        stack, run = rw
        now = dt.datetime.now(dt.timezone.utc).replace(second=0, microsecond=0)
        slot = now + dt.timedelta(minutes=2)
        if slot.minute == 0:
            slot += dt.timedelta(minutes=1)
        row = sheet_row(topic=uid('Alarm topic'), post_time=slot.strftime('%Y-%m-%d %H:%M'))
        seed_topic(world, row)
        assert stack.upsert(row)[0] == 200

        res = run('publish')
        assert res.rc == 0, res.out
        assert 'Scheduled Cloudflare minute-level publish' in res.out
        assert not world.linkedin_posts, 'the bot must not post a future slot itself'
        assert stack.rows()[row['topicId']]['status'] == 'Approved'

        deadline = time.time() + 240
        while time.time() < deadline:
            if stack.rows()[row['topicId']]['status'] == 'Published':
                break
            time.sleep(3)
        got = stack.rows()[row['topicId']]
        assert got['status'] == 'Published', got
        posts = stack.fake_state()['linkedin']['posts']
        assert len(posts) == 1, posts
        assert row['selectedText'] in str(posts[0])


def wait_published(stack, topic_id, timeout=240):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if stack.rows()[topic_id]['status'] == 'Published':
            break
        time.sleep(3)
    return stack.rows()[topic_id]


class TestTimezoneAgainstRealWorker:
    @pytest.mark.parametrize('tz', ['Europe/Berlin', 'Asia/Kolkata'])
    def test_future_off_hour_local_slot_arms_the_utc_alarm_and_publishes_exactly_once(self, rw, world, tz):
        """PUBLISH_TIMEZONE slot -> bot hands the LOCAL wall time + IANA zone to the Worker -> the Durable Object alarm
        fires at the right UTC instant (never early) -> the Worker posts once -> later hourly runs never post it again."""
        zone = ZoneInfo(tz)
        stack, run = rw
        now_utc = dt.datetime.now(dt.timezone.utc).replace(second=0, microsecond=0)
        slot_utc = now_utc + dt.timedelta(minutes=2)
        if slot_utc.minute == 0:  # a UTC hour boundary is the hourly cron's job, not the alarm's
            slot_utc += dt.timedelta(minutes=1)
        slot_local = slot_utc.astimezone(zone)
        row = sheet_row(topic=uid(f'{tz} topic'), post_time=slot_local.strftime('%Y-%m-%d %H:%M'))
        seed_topic(world, row)
        assert stack.upsert(row)[0] == 200

        res = run('publish', env={'PUBLISH_TIMEZONE': tz})
        assert res.rc == 0, res.out
        assert 'Scheduled Cloudflare minute-level publish' in res.out
        assert slot_utc.strftime('%Y-%m-%dT%H:%M:00.000Z') in res.out, res.out
        assert 'WARNING' not in res.out
        assert not world.linkedin_posts and stack.rows()[row['topicId']]['status'] == 'Approved', 'the bot must not post a future slot itself'

        # An hourly run in between must neither post early nor disturb the armed alarm.
        assert run('publish', env={'PUBLISH_TIMEZONE': tz}).rc == 0
        assert not world.linkedin_posts and not stack.fake_state()['linkedin']['posts']

        got = wait_published(stack, row['topicId'])
        assert got['status'] == 'Published', got
        assert dt.datetime.now(dt.timezone.utc) >= slot_utc, 'the alarm fired before the slot'
        posts = stack.fake_state()['linkedin']['posts']
        assert len(posts) == 1 and row['selectedText'] in str(posts[0]), posts

        # The hourly run after the alarm sees a Published row and posts nothing more.
        res = run('publish', env={'PUBLISH_TIMEZONE': tz})
        assert res.rc == 0, res.out
        assert len(stack.fake_state()['linkedin']['posts']) == 1 and not world.linkedin_posts

    def test_due_local_slot_is_published_by_the_hourly_run_and_future_hour_slot_is_not(self, rw, world):
        stack, run = rw
        berlin = dt.datetime.now(dt.timezone.utc).astimezone(ZoneInfo('Europe/Berlin')).replace(second=0, microsecond=0)
        past = (berlin - dt.timedelta(minutes=5)).strftime('%Y-%m-%d %H:%M')
        due = sheet_row(topic=uid('Berlin due topic'), topic_id=uid('tid-due'), post_time=past)
        top_of_next_hour = (berlin + dt.timedelta(hours=1)).replace(minute=0)
        later = sheet_row(topic=uid('Berlin next-hour topic'), topic_id=uid('tid-later'), post_time=top_of_next_hour.strftime('%Y-%m-%d %H:%M'))
        for r in (due, later):
            seed_topic(world, r)
            assert stack.upsert(r)[0] == 200
        res = run('publish', env={'PUBLISH_TIMEZONE': 'Europe/Berlin'})
        assert res.rc == 0, res.out
        assert stack.rows()[due['topicId']]['status'] == 'Published', res.out
        assert stack.rows()[later['topicId']]['status'] == 'Approved' and 'Scheduled Cloudflare' not in res.out
        assert [p['text'] for p in world.linkedin_posts] == [due['selectedText']]


# ---------------------------------------------------------------------------------------------------------------------
# Whole loop + failure modes
# ---------------------------------------------------------------------------------------------------------------------
class TestFullLoopAgainstRealWorker:
    def test_topic_to_draft_to_approved_to_published(self, rw, world):
        """topic -> bot draft (real pipeline) -> user approves variant 2 + an image (as the dashboard would, through the
        Worker's own upsert contract) -> bot publish -> LinkedIn."""
        stack, run = rw
        topic = uid('Full loop topic')
        world.seed_topics([(topic, DATE)])
        assert run('draft').rc == 0
        tid = world.tab_rows('Topics')[1][2]
        row = stack.rows()[tid]
        assert row['status'] == 'Drafted'
        chosen = next(row[f'imageLink{i}'] for i in range(1, 5) if row[f'imageLink{i}'])

        status, body = stack.upsert({**row, 'status': 'Approved', 'selectedText': row['variant2'], 'selectedImageId': chosen, 'selectedImageUrlsJson': f'["{chosen}"]'})
        assert status == 200, body
        res = run('publish')
        assert res.rc == 0, res.out
        [post] = world.linkedin_posts
        assert post['text'] == row['variant2'] and post['media'] == 'IMAGE'
        got = stack.rows()[tid]
        assert got['status'] == 'Published' and got['publishedAt']
        assert run('publish').rc == 0 and len(world.linkedin_posts) == 1

    def test_refine_rewrites_variants_through_the_real_worker(self, rw, world):
        stack, run = rw
        topic = uid('Refine topic')
        world.seed_topics([(topic, DATE)])
        assert run('draft').rc == 0
        tid = world.tab_rows('Topics')[1][2]
        before = stack.rows()[tid]
        res = run('draft', env={'DRAFT_MODE': 'refine', 'REFINE_TOPIC': topic, 'REFINE_DATE': DATE, 'REFINE_BASE_TEXT': 'Shorter please.', 'REFINE_INSTRUCTIONS': 'Make it punchier'})
        assert res.rc == 0, res.out
        after = stack.rows()[tid]
        assert after['status'] == 'Drafted' and all(after[f'variant{i}'].strip() for i in range(1, 5))
        assert after['imageLink1'] == before['imageLink1'], 'refine must keep the already generated images'


class TestFailureModesAgainstRealWorker:
    def test_wrong_scheduler_secret_fails_loudly_with_a_hint(self, rw, world):
        stack, run = rw
        world.seed_topics([(uid('Bad secret topic'), DATE)])
        res = run('draft', env={'WORKER_SCHEDULER_SECRET': 'not-the-secret'})
        assert res.rc != 0
        assert '401' in res.out and 'WORKER_SCHEDULER_SECRET' in res.out
        assert not world.gcs_objects and not world.linkedin_posts

    def test_unreachable_worker_exits_nonzero_and_posts_nothing(self, rw, world):
        stack, run = rw
        row = sheet_row(topic=uid('Unreachable topic'))
        seed_topic(world, row)
        assert stack.upsert(row)[0] == 200
        res = run('publish', env={'VITE_WORKER_URL': 'http://127.0.0.1:9'})
        assert res.rc != 0 and not world.linkedin_posts

    def test_linkedin_rejection_leaves_the_real_row_approved_for_the_next_run(self, rw, world):
        stack, run = rw
        row = sheet_row(topic=uid('LinkedIn 500 topic'))
        seed_topic(world, row)
        assert stack.upsert(row)[0] == 200
        world.fault('linkedin', 401, {'message': 'token expired'}, path_contains='ugcPosts', times=None)
        res = run('publish')
        assert res.rc != 0 and not world.linkedin_posts
        assert stack.rows()[row['topicId']]['status'] == 'Approved'
        world.clear_faults()
        assert run('publish').rc == 0
        assert stack.rows()[row['topicId']]['status'] == 'Published' and len(world.linkedin_posts) == 1

    def test_blocked_and_text_less_rows_are_never_posted(self, rw, world):
        stack, run = rw
        for status, text in (('Blocked', 'x'), ('Drafted', 'x'), ('Approved', '')):
            row = sheet_row(topic=uid(f'{status} {bool(text)}'), status=status, selected_text=text)
            seed_topic(world, row)
            assert stack.upsert(row)[0] == 200
        res = run('publish')
        assert res.rc == 0, res.out
        assert not world.linkedin_posts
