import json

import pytest

pytest.importorskip('requests')
import linkedin_d1 as d1  # noqa: E402


class _Resp:
    def __init__(self, status_code=200, payload=None, text=None):
        self.status_code = status_code
        self._payload = payload
        self.text = text if text is not None else json.dumps(payload)
        self.ok = 200 <= status_code < 300

    def json(self):
        if self._payload is None:
            raise ValueError('no json')
        return self._payload


@pytest.fixture
def worker_env(monkeypatch):
    monkeypatch.setenv('VITE_WORKER_URL', 'https://worker.example/')
    monkeypatch.setenv('WORKER_SCHEDULER_SECRET', 'sek')
    monkeypatch.setattr(d1.time, 'sleep', lambda s: None)


class TestFlags:
    @pytest.mark.parametrize('value,expected', [('1', True), ('true', True), ('YES', True), ('on', True), ('0', False), ('', False), ('nope', False)])
    def test_dry_run(self, monkeypatch, value, expected):
        monkeypatch.setenv('DRY_RUN', value)
        assert d1.dry_run_enabled() is expected

    @pytest.mark.parametrize('value,expected', [(None, True), ('true', True), ('0', False), ('false', False), ('No', False)])
    def test_mirror_sheet(self, monkeypatch, value, expected):
        if value is not None:
            monkeypatch.setenv('LINKEDIN_BOT_MIRROR_SHEET', value)
        assert d1.mirror_sheet_enabled() is expected


class TestWorkerInternalPost:
    def test_requires_config(self, monkeypatch):
        with pytest.raises(RuntimeError, match='VITE_WORKER_URL'):
            d1.worker_internal_post('/internal/x')
        monkeypatch.setenv('VITE_WORKER_URL', 'https://w')
        with pytest.raises(RuntimeError, match='WORKER_SCHEDULER_SECRET'):
            d1.worker_internal_post('/internal/x')

    def test_success_sends_secret(self, worker_env, monkeypatch):
        seen = {}

        def fake_post(url, headers, json, timeout):
            seen.update(url=url, headers=headers, json=json)
            return _Resp(200, {'ok': True, 'data': 1})

        monkeypatch.setattr(d1.requests, 'post', fake_post)
        assert d1.worker_internal_post('/internal/x', {'a': 1}) == {'ok': True, 'data': 1}
        assert seen['url'] == 'https://worker.example/internal/x'
        assert seen['headers']['X-Scheduler-Secret'] == 'sek'
        assert seen['json'] == {'a': 1}

    def test_retries_503_then_succeeds(self, worker_env, monkeypatch):
        calls = []

        def fake_post(*a, **k):
            calls.append(1)
            return _Resp(503, {'ok': False}) if len(calls) < 3 else _Resp(200, {'ok': True})

        monkeypatch.setattr(d1.requests, 'post', fake_post)
        assert d1.worker_internal_post('/p')['ok'] is True
        assert len(calls) == 3

    def test_gives_up_after_max_attempts_on_connection_errors(self, worker_env, monkeypatch):
        calls = []

        def boom(*a, **k):
            calls.append(1)
            raise d1.requests.ConnectionError('refused')

        monkeypatch.setattr(d1.requests, 'post', boom)
        with pytest.raises(RuntimeError, match='failed after 3 attempts'):
            d1.worker_internal_post('/p')
        assert len(calls) == d1.MAX_ATTEMPTS

    def test_does_not_retry_client_errors(self, worker_env, monkeypatch):
        calls = []
        monkeypatch.setattr(d1.requests, 'post', lambda *a, **k: calls.append(1) or _Resp(401, {'ok': False, 'error': 'Unauthorized'}))
        with pytest.raises(RuntimeError, match=r'\(401\): Unauthorized'):
            d1.worker_internal_post('/p')
        assert len(calls) == 1

    def test_non_json_and_non_object(self, worker_env, monkeypatch):
        monkeypatch.setattr(d1.requests, 'post', lambda *a, **k: _Resp(200, None, text='<html>'))
        with pytest.raises(RuntimeError, match='non-JSON'):
            d1.worker_internal_post('/p')
        monkeypatch.setattr(d1.requests, 'post', lambda *a, **k: _Resp(200, [1, 2]))
        with pytest.raises(RuntimeError, match='unexpected JSON'):
            d1.worker_internal_post('/p')

    def test_ok_false_body_is_an_error(self, worker_env, monkeypatch):
        monkeypatch.setattr(d1.requests, 'post', lambda *a, **k: _Resp(200, {'ok': False, 'error': 'bad'}))
        with pytest.raises(RuntimeError, match='bad'):
            d1.worker_internal_post('/p')


class TestRowsAndDryRun:
    def test_merged_rows_from_worker(self, worker_env, monkeypatch):
        monkeypatch.setattr(d1.requests, 'post', lambda *a, **k: _Resp(200, {'ok': True, 'data': [{'topic': 'a'}]}))
        assert d1.worker_get_merged_rows() == [{'topic': 'a'}]
        monkeypatch.setattr(d1.requests, 'post', lambda *a, **k: _Resp(200, {'ok': True, 'data': 'nope'}))
        with pytest.raises(RuntimeError, match='missing data array'):
            d1.worker_get_merged_rows()

    def test_merged_rows_fixture_only_in_dry_run(self, worker_env, monkeypatch, tmp_path):
        fixture = tmp_path / 'rows.json'
        fixture.write_text(json.dumps([{'topic': 'fixture'}]))
        monkeypatch.setenv('DRY_RUN_MERGED_ROWS', str(fixture))
        monkeypatch.setattr(d1.requests, 'post', lambda *a, **k: _Resp(200, {'ok': True, 'data': [{'topic': 'live'}]}))
        assert d1.worker_get_merged_rows() == [{'topic': 'live'}]
        monkeypatch.setenv('DRY_RUN', '1')
        assert d1.worker_get_merged_rows() == [{'topic': 'fixture'}]
        fixture.write_text('{"not": "a list"}')
        with pytest.raises(RuntimeError, match='JSON array'):
            d1.worker_get_merged_rows()

    def test_upsert_is_skipped_in_dry_run(self, monkeypatch, capsys):
        monkeypatch.setenv('DRY_RUN', '1')
        monkeypatch.setattr(d1, 'worker_internal_post', lambda *a, **k: pytest.fail('must not call the worker'))
        d1.worker_pipeline_upsert({'topic': 'T', 'status': 'Approved'})
        assert '[DRY_RUN]' in capsys.readouterr().out

    def test_gemini_model_strips_prefix_and_validates(self, monkeypatch):
        monkeypatch.setattr(d1, 'worker_internal_post', lambda *a, **k: {'data': {'googleModel': 'models/gemini-2.5-flash'}})
        assert d1.worker_github_automation_gemini_model() == 'gemini-2.5-flash'
        monkeypatch.setattr(d1, 'worker_internal_post', lambda *a, **k: {'data': {'googleModel': ' '}})
        with pytest.raises(RuntimeError, match='empty googleModel'):
            d1.worker_github_automation_gemini_model()


class TestRowConversion:
    @pytest.mark.parametrize(
        'row,blocks',
        [
            ({'status': 'Drafted'}, True),
            ({'status': ' APPROVED '}, True),
            ({'status': 'Published'}, True),
            ({'status': 'Pending'}, False),
            ({'status': '', 'variant3': ' x '}, True),
            ({'status': '', 'selectedText': 'x'}, True),
            ({'status': '', 'variant1': '   '}, False),
            ({}, False),
        ],
    )
    def test_merged_row_blocks_new_draft(self, row, blocks):
        assert d1.merged_row_blocks_new_draft(row) is blocks

    def _kwargs(self, **over):
        base = dict(
            topic_row_index=5, topic_id=' id-1 ', topic='T', date='2026-06-15', status='Drafted',
            variant1='a', variant2='b', variant3='c', variant4='d',
            image_link1='1', image_link2='2', image_link3='3', image_link4='4',
        )
        base.update(over)
        return base

    def test_build_worker_sheet_row_shape(self):
        row = d1.build_worker_sheet_row(**self._kwargs())
        assert row['topicId'] == 'id-1'
        assert row['rowIndex'] == row['topicRowIndex'] == 5
        assert row['sourceSheet'] == 'Draft'
        assert row['variant4'] == 'd' and row['imageLink2'] == '2'
        assert row['publishedAt'] is None
        assert row['emailTo'] == '' and row['topicGenerationRules'] == '' and row['selectedImageUrlsJson'] == ''

    def test_build_worker_sheet_row_carries_fields(self):
        carry = {'emailTo': 'a@b.c', 'topicGenerationRules': 'be brief', 'generationTemplateId': 'tpl', 'selectedImageUrlsJson': '["x"]'}
        row = d1.build_worker_sheet_row(**self._kwargs(), carry_from=carry)
        assert (row['emailTo'], row['topicGenerationRules'], row['generationTemplateId'], row['selectedImageUrlsJson']) == ('a@b.c', 'be brief', 'tpl', '["x"]')

    def test_row_14_roundtrip(self):
        row = d1.build_worker_sheet_row(**self._kwargs(selected_text='sel', selected_image_id='img', post_time='2026-06-15 10:00'))
        cells = d1.merged_dict_to_sheet_row_14(row)
        assert cells == ['T', '2026-06-15', 'Drafted', 'a', 'b', 'c', 'd', '1', '2', '3', '4', 'sel', 'img', '2026-06-15 10:00']
        assert d1.merged_dict_to_sheet_row_14({}) == [''] * 14

    def test_upsert_row_after_publish(self):
        base = d1.build_worker_sheet_row(**self._kwargs(), carry_from={'emailTo': 'keep@x.y'})
        published = ['T2', '2026-06-16', 'ignored', 'v1', 'v2', 'v3', 'v4', 'i1', 'i2', 'i3', 'i4', 'final', 'img', '2026-06-16 09:00']
        out = d1.upsert_row_after_publish(base, published, 9, '2026-06-16T09:00:00Z')
        assert out['status'] == 'Published' and out['sourceSheet'] == 'Post'
        assert out['rowIndex'] == out['topicRowIndex'] == 9
        assert (out['topic'], out['date'], out['selectedText'], out['postTime']) == ('T2', '2026-06-16', 'final', '2026-06-16 09:00')
        assert out['publishedAt'] == '2026-06-16T09:00:00Z'
        assert out['emailTo'] == 'keep@x.y'
        assert base['status'] == 'Drafted'  # input untouched
