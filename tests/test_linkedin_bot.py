import json
from unittest import mock

import pytest
import requests

import linkedin_bot as bot
import linkedin_d1


class Resp:
    def __init__(self, status=200, body=None, headers=None, content=b'', text=''):
        self.status_code = status
        self._body = body
        self.headers = headers or {}
        self.content = content
        self.text = text or (json.dumps(body) if body is not None else '')

    @property
    def ok(self):
        return self.status_code < 400

    def json(self):
        if self._body is None:
            raise ValueError('no json')
        return self._body

    def raise_for_status(self):
        if not self.ok:
            raise requests.HTTPError(str(self.status_code))

    # requests.get(..., stream=True) is used as a context manager by download_image
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def iter_content(self, chunk_size=1):
        yield self.content


REGISTER = {'value': {
    'asset': 'urn:li:digitalmediaAsset:A1',
    'uploadMechanism': {'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest': {'uploadUrl': 'https://up.example/1'}},
}}


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    for name in ('DRY_RUN', 'DRY_RUN_MERGED_ROWS', 'VITE_WORKER_URL', 'WORKER_SCHEDULER_SECRET', 'LINKEDIN_API_BASE_URL'):
        monkeypatch.delenv(name, raising=False)  # hermetic: no ambient dev/CI configuration
    monkeypatch.setattr(bot, 'LINKEDIN_ACCESS_TOKEN', 'tok')
    monkeypatch.setattr(bot, 'LINKEDIN_PERSON_URN', 'urn:li:person:1')
    monkeypatch.setattr(bot, 'LINKEDIN_API_BASE_URL', 'https://api.linkedin.com')
    monkeypatch.setattr(bot.time, 'sleep', lambda s: None)


def test_parse_selected_image_urls():
    assert bot.parse_selected_image_urls({'selectedImageUrlsJson': '["a","b","a"]', 'selectedImageId': 'z'}) == ['a', 'b']
    assert bot.parse_selected_image_urls({'selectedImageUrlsJson': 'not json', 'selectedImageId': 'z'}) == ['z']
    assert bot.parse_selected_image_urls({}) == []


def test_text_only_post():
    with mock.patch.object(bot.requests, 'post', return_value=Resp(201)) as post:
        assert bot.post_to_linkedin('hello', []).outcome == 'posted'
    payload = post.call_args.kwargs['json']
    sc = payload['specificContent']['com.linkedin.ugc.ShareContent']
    assert sc['shareMediaCategory'] == 'NONE' and 'media' not in sc
    assert post.call_args.kwargs['timeout']


def test_empty_and_oversize_text_rejected():
    with mock.patch.object(bot.requests, 'post') as post:
        assert not bot.post_to_linkedin('  ', [])
        assert not bot.post_to_linkedin('x' * 3001, [])
    post.assert_not_called()


def test_multi_image_carousel_post():
    calls = []

    def fake_request(method, url, **kw):
        calls.append((method, url))
        if 'registerUpload' in url:
            return Resp(200, REGISTER)
        return Resp(201)

    with mock.patch.object(bot.requests, 'request', side_effect=fake_request), \
         mock.patch.object(bot.requests, 'get', return_value=Resp(200, headers={'Content-Type': 'image/png'}, content=b'png')), \
         mock.patch.object(bot.requests, 'post', return_value=Resp(201)) as post:
        assert bot.post_to_linkedin('hi', ['https://i/1.png', 'https://i/2.png']).outcome == 'posted'
    # 2+ images go through the Posts API multiImage content (same shape as the Worker); one image uses the UGC API
    assert post.call_args.args[0].endswith('/rest/posts')
    images = post.call_args.kwargs['json']['content']['multiImage']['images']
    assert len(images) == 2 and images[0]['id'] == 'urn:li:digitalmediaAsset:A1'
    assert [c[0] for c in calls].count('PUT') == 2


def test_single_image_post_uses_ugc_image_share():
    def fake_request(method, url, **kw):
        return Resp(200, REGISTER) if 'registerUpload' in url else Resp(201)

    with mock.patch.object(bot.requests, 'request', side_effect=fake_request), \
         mock.patch.object(bot.requests, 'get', return_value=Resp(200, headers={'Content-Type': 'image/png'}, content=b'png')), \
         mock.patch.object(bot.requests, 'post', return_value=Resp(201)) as post:
        assert bot.post_to_linkedin('hi', 'https://i/1.png').outcome == 'posted'
    sc = post.call_args.kwargs['json']['specificContent']['com.linkedin.ugc.ShareContent']
    assert sc['shareMediaCategory'] == 'IMAGE' and sc['media'][0]['media'] == 'urn:li:digitalmediaAsset:A1'


def test_image_upload_failure_blocks_post():
    with mock.patch.object(bot.requests, 'request', return_value=Resp(403, text='no')), \
         mock.patch.object(bot.requests, 'get', return_value=Resp(200, headers={'Content-Type': 'image/png'}, content=b'png')), \
         mock.patch.object(bot.requests, 'post') as post:
        result = bot.post_to_linkedin('hi', 'https://i/1.png')
    assert not result and result.abort_run  # 403 = bad token: the whole run stops
    post.assert_not_called()


def test_non_image_download_blocks_post():
    with mock.patch.object(bot.requests, 'request', return_value=Resp(200, REGISTER)), \
         mock.patch.object(bot.requests, 'get', return_value=Resp(200, headers={'Content-Type': 'text/html'}, content=b'<html>')), \
         mock.patch.object(bot.requests, 'post') as post:
        assert not bot.post_to_linkedin('hi', ['https://i/page'])
    post.assert_not_called()


def test_request_retry_on_429_then_success():
    seq = [Resp(429), Resp(200, {'ok': 1})]
    with mock.patch.object(bot.requests, 'request', side_effect=seq) as req:
        r = bot._request_with_retry('POST', 'https://x')
    assert r.status_code == 200 and req.call_count == 2


def test_request_retry_exhausted_returns_last_response():
    with mock.patch.object(bot.requests, 'request', return_value=Resp(503)) as req:
        assert bot._request_with_retry('POST', 'https://x').status_code == 503
    assert req.call_count == bot.LINKEDIN_MAX_ATTEMPTS


def test_post_network_error_returns_false():
    with mock.patch.object(bot.requests, 'post', side_effect=requests.ConnectionError('boom')):
        result = bot.post_to_linkedin('hi', [])
    assert not result and not result.abort_run  # retried by the next run (and de-duplicated by LinkedIn if it did get through)


def test_post_server_error_not_retried():
    with mock.patch.object(bot.requests, 'post', return_value=Resp(500, text='x')) as post:
        assert not bot.post_to_linkedin('hi', [])
    assert post.call_count == 1


def test_delete_unused_keeps_all_selected():
    bucket = mock.Mock()
    bucket.name = 'b'
    urls = [f'https://storage.googleapis.com/b/o{i}.jpg' for i in range(4)]
    deleted = bot.delete_unused_gcs_images(bucket, urls, urls[:2])
    assert deleted == set(urls[2:])


def test_normalize_variants_and_word_limit():
    out = bot.normalize_generated_variants({'variant1': {'post': 'a', 'hashtags': ['#x', '#y']}, 'variant2': ['p', 'q']})
    assert out['variant1'] == 'a\n\n#x #y' and out['variant2'] == 'p\nq' and out['variant4'] == ''
    assert bot.extract_requested_word_limit('under 50 words') == 50
    with pytest.raises(ValueError):
        bot.normalize_generated_variants([])


def _publish_row(**over):
    row = {'topic': 'T', 'date': '2026-01-01', 'status': 'Approved', 'selectedText': 'body',
           'selectedImageId': 'https://i/1.png', 'topicId': 'tid', 'topicRowIndex': 2,
           'imageLink1': 'https://i/1.png'}
    row.update(over)
    return row


def _run_publish(rows, post_result=True, monkeypatch=None):
    if isinstance(post_result, bool):  # post_to_linkedin returns a LinkedInResult (truthy when published)
        post_result = bot.LinkedInResult('posted' if post_result else 'failed', '' if post_result else 'mock failure')
    upserts = []
    with mock.patch.object(bot, 'ensure_required_sheets'), \
         mock.patch.object(bot, 'ensure_topic_ids_in_topics_sheet'), \
         mock.patch.object(linkedin_d1, 'mirror_sheet_enabled', return_value=False), \
         mock.patch.object(linkedin_d1, 'worker_get_merged_rows', return_value=rows), \
         mock.patch.object(linkedin_d1, 'worker_pipeline_upsert', side_effect=upserts.append), \
         mock.patch.object(bot, 'log_to_google_doc'), \
         mock.patch.object(bot, 'post_to_linkedin', return_value=post_result) as posted:
        bot.process_publishing(mock.Mock(), mock.Mock(), None)
    return posted, upserts


def test_publish_marks_published():
    posted, upserts = _run_publish([_publish_row()])
    assert posted.call_args.args[1] == ['https://i/1.png']
    assert upserts[0]['status'] == 'Published'


def test_publish_failure_does_not_mark_published():
    _, upserts = _run_publish([_publish_row()], post_result=False)
    assert upserts == []


def test_unresolvable_row_does_not_post_and_does_not_block_next_row():
    bad = _publish_row(topic='Bad', topicRowIndex=0, rowIndex=0)
    good = _publish_row(topic='Good')
    with mock.patch.object(bot, 'read_topics_with_ids', return_value=[]):
        posted, upserts = _run_publish([bad, good])
    assert posted.call_count == 1
    assert [u['topic'] for u in upserts] == ['Good']


def test_published_and_blocked_rows_skipped():
    posted, upserts = _run_publish([_publish_row(status='Published'), _publish_row(status='Blocked')])
    posted.assert_not_called()
    assert upserts == []


def test_d1_worker_errors(monkeypatch):
    monkeypatch.setenv('WORKER_SCHEDULER_SECRET', 'secret')
    monkeypatch.setenv('WORKER_RETRY_BACKOFF_SECONDS', '0')
    with mock.patch.object(linkedin_d1, 'worker_base_url', return_value='https://w'), \
         mock.patch.object(linkedin_d1.requests, 'post', return_value=Resp(200, {'ok': False, 'error': 'nope'})):
        with pytest.raises(RuntimeError, match='nope'):
            linkedin_d1.worker_internal_post('/x')
    with mock.patch.object(linkedin_d1, 'worker_base_url', return_value='https://w'), \
         mock.patch.object(linkedin_d1.requests, 'post', return_value=Resp(502, text='bad gateway')):
        with pytest.raises(RuntimeError, match='non-JSON'):
            linkedin_d1.worker_internal_post('/x')


def test_merged_row_blocks_new_draft():
    assert linkedin_d1.merged_row_blocks_new_draft({'status': 'Approved'})
    assert linkedin_d1.merged_row_blocks_new_draft({'variant2': 'x'})
    assert not linkedin_d1.merged_row_blocks_new_draft({'status': '', 'variant1': ' '})
