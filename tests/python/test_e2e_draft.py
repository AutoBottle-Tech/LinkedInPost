"""Offline end-to-end tests: the real `linkedin_bot.py draft` against local fake Google/SerpApi/Worker servers."""
from __future__ import annotations

import json

from tests.python.fakes import Resp

TOPIC = 'AI in hiring'
DATE = '2026-06-15'


def seed_one(world, topic=TOPIC, date=DATE):
    world.seed_topics([(topic, date)])


def draft_rows(world):
    return list(world.d1_rows.values())


class TestDraftHappyPath:
    def test_drafts_four_variants_with_images_and_mirrors(self, world, run_bot):
        seed_one(world)
        res = run_bot('draft')
        assert res.rc == 0, res.out

        [row] = draft_rows(world)
        assert row['status'] == 'Drafted'
        assert row['topic'] == TOPIC and row['date'] == DATE
        assert all(row[f'variant{i}'].startswith(f'Variant {i} about {TOPIC}') for i in range(1, 5))
        links = [row[f'imageLink{i}'] for i in range(1, 5)]
        assert all(link.startswith(world.url('gcs') + '/public/test-bucket/linkedin-images/') for link in links), links
        assert len(world.gcs_objects) == 4
        # every stored object really is the image that SerpApi pointed at
        assert all(content.startswith(b'\x89PNG') for content, _ in world.gcs_objects.values())

        # Topics sheet got a stable Topic Id that D1 uses as primary key
        topics = world.tab_rows('Topics')
        assert topics[1][2] and topics[1][2] == row['topicId']
        assert row['topicRowIndex'] == 2

        # the Draft tab mirrors D1
        draft = world.tab_rows('Draft')
        assert len(draft) == 2 and draft[1][:3] == [TOPIC, DATE, 'Drafted'] and draft[1][3] == row['variant1']
        assert world.tab_rows('Post')[0][0] == 'Topic'

    def test_web_research_and_image_queries_reach_the_llm_and_serpapi(self, world, run_bot):
        seed_one(world)
        assert run_bot('draft').rc == 0

        [req] = world.worker_variant_requests
        assert req['topic'] == TOPIC
        assert f'Snippet 1 about {TOPIC}' in req['webResearch']
        assert req['recipeContent'].strip()  # recipe.md was read
        assert req['imageSearchQueryMaxChars'] == 120
        image_queries = [c.query['q'][0] for c in world.calls('serpapi') if c.query['engine'] == ['google_images']]
        assert image_queries[0] == f'{TOPIC} office'  # LLM keyword query is tried first

    def test_second_run_does_not_redraft_or_re_spend_llm_and_images(self, world, run_bot):
        seed_one(world)
        assert run_bot('draft').rc == 0
        before = (len(world.worker_variant_requests), len(world.gcs_objects), len(world.calls('serpapi')))
        res = run_bot('draft')
        assert res.rc == 0 and 'already has pipeline content' in res.out
        assert (len(world.worker_variant_requests), len(world.gcs_objects), len(world.calls('serpapi'))) == before
        assert len(draft_rows(world)) == 1 and len(world.tab_rows('Draft')) == 2

    def test_duplicate_topic_rows_are_drafted_once(self, world, run_bot):
        world.seed_topics([(TOPIC, DATE), (TOPIC, DATE)])
        assert run_bot('draft').rc == 0
        assert len(world.worker_variant_requests) == 1 and len(draft_rows(world)) == 1

    def test_empty_topics_sheet_is_a_clean_noop(self, world, run_bot):
        world.seed_topics([])
        res = run_bot('draft')
        assert res.rc == 0 and 'nothing to draft' in res.out
        assert not world.worker_variant_requests and not draft_rows(world)

    def test_topics_below_row_1000_are_still_read(self, world, run_bot):
        rows = [(f'filler {i}', DATE, f'id-{i}') for i in range(1200)] + [('late topic', DATE, 'late-id')]
        world.seed_topics(rows)
        res = run_bot('draft', env={'TARGET_TOPIC': 'late topic', 'TARGET_DATE': DATE})
        assert res.rc == 0, res.out[-500:]
        assert [r['topic'] for r in draft_rows(world)] == ['late topic']

    def test_mirror_can_be_disabled(self, world, run_bot):
        seed_one(world)
        assert run_bot('draft', env={'LINKEDIN_BOT_MIRROR_SHEET': 'false'}).rc == 0
        assert len(draft_rows(world)) == 1
        assert 'Draft' not in world.sheet_tabs and 'Post' not in world.sheet_tabs

    def test_uniform_bucket_access_acl_errors_do_not_break_uploads(self, world, run_bot):
        world.gcs_uniform_bucket_access = True
        seed_one(world)
        assert run_bot('draft').rc == 0 and len(world.gcs_objects) == 4

    def test_gcs_public_acl_when_bucket_allows_it(self, world, run_bot):
        world.gcs_uniform_bucket_access = False
        seed_one(world)
        assert run_bot('draft').rc == 0 and len(world.gcs_objects) == 4


class TestDraftTargetAndRefine:
    def test_target_topic_only_drafts_that_topic(self, world, run_bot):
        world.seed_topics([('first', DATE), ('second', DATE)])
        res = run_bot('draft', env={'TARGET_TOPIC': 'second', 'TARGET_DATE': DATE})
        assert res.rc == 0
        assert [r['topic'] for r in draft_rows(world)] == ['second']

    def test_unknown_target_fails_loudly(self, world, run_bot):
        seed_one(world)
        res = run_bot('draft', env={'TARGET_TOPIC': 'nope', 'TARGET_DATE': DATE})
        assert res.rc == 1 and "Unable to find topic 'nope'" in res.out
        assert not draft_rows(world)

    def test_refine_rewrites_variants_keeps_images_and_selection(self, world, run_bot):
        world.seed_topics([(TOPIC, DATE, 'tid-r')])
        world.seed_d1_row(
            topicId='tid-r', topic=TOPIC, date=DATE, status='Drafted', topicRowIndex=2,
            imageLink1='http://old/1.png', selectedText='keep me', postTime='2026-07-01 09:00',
        )
        res = run_bot('draft', env={
            'DRAFT_MODE': 'refine', 'REFINE_TOPIC': TOPIC, 'REFINE_DATE': DATE,
            'REFINE_BASE_TEXT': 'old text', 'REFINE_INSTRUCTIONS': 'make it 40 words or less',
        })
        assert res.rc == 0, res.out
        row = world.d1_rows['tid-r']
        assert row['status'] == 'Drafted' and row['variant1'].startswith('Variant 1')
        assert row['imageLink1'] == 'http://old/1.png'  # reused, no new uploads
        assert row['selectedText'] == 'keep me' and row['postTime'] == '2026-07-01 09:00'
        assert not world.gcs_objects
        [req] = world.worker_variant_requests
        assert req['baseText'] == 'old text' and req['wordLimitWords'] == 40

    def test_refine_missing_row_fails(self, world, run_bot):
        seed_one(world)
        res = run_bot('draft', env={'DRAFT_MODE': 'refine', 'REFINE_TOPIC': 'x', 'REFINE_DATE': DATE})
        assert res.rc == 1 and 'Unable to find pipeline row' in res.out


class TestDraftLlmFailures:
    def test_llm_bad_json_fails_that_topic_but_not_the_others(self, world, run_bot):
        world.seed_topics([('broken topic', DATE), ('good topic', DATE)])
        default = world.llm_response

        def llm(body):
            if body['topic'] == 'broken topic':  # what the Worker answers after its JSON-repair retry also failed
                return Resp(500, {'ok': False, 'error': 'LLM returned invalid JSON: Unexpected token < in JSON at position 0', 'code': 'INTERNAL_ERROR'})
            return default(body)

        world.llm_response = llm
        res = run_bot('draft')
        assert res.rc == 1
        assert "could not draft 'broken topic'" in res.out and 'invalid JSON' in res.out
        assert '1 topic(s) could not be drafted' in res.out
        assert [r['topic'] for r in draft_rows(world)] == ['good topic']
        # the good draft was still mirrored to the Draft tab despite the other failure
        assert [r[0] for r in world.tab_rows('Draft')[1:]] == ['good topic']

    def test_failed_topic_is_retried_on_the_next_run(self, world, run_bot):
        seed_one(world)
        world.llm_response = lambda body: Resp(500, {'ok': False, 'error': 'boom', 'code': 'INTERNAL_ERROR'})
        assert run_bot('draft').rc == 1 and not draft_rows(world)
        world.llm_response = world._default_llm
        assert run_bot('draft').rc == 0 and len(draft_rows(world)) == 1

    def test_blank_llm_variants_are_rejected_not_saved(self, world, run_bot):
        seed_one(world)
        world.llm_response = lambda body: Resp(200, {'ok': True, 'data': {
            'variant1': '', 'variant2': '  ', 'variant3': '', 'variant4': '',
            'imageSearchQuery1': 'a', 'imageSearchQuery2': 'b', 'imageSearchQuery3': 'c'}})
        res = run_bot('draft')
        assert res.rc == 1 and 'all four variants are empty' in res.out
        assert not draft_rows(world)  # an empty 'Drafted' row would block redrafting forever

    def test_nested_variant_objects_are_flattened(self, world, run_bot):
        seed_one(world)
        world.llm_response = lambda body: Resp(200, {'ok': True, 'data': {
            'variant1': {'post': 'Nested post', 'hashtags': ['#a', '#b']}, 'variant2': ['line1', 'line2'], 'variant3': 'plain', 'variant4': 'x',
            'imageSearchQuery1': 'a b', 'imageSearchQuery2': '', 'imageSearchQuery3': 'a b'}})
        assert run_bot('draft').rc == 0
        [row] = draft_rows(world)
        assert row['variant1'] == 'Nested post\n\n#a #b' and row['variant2'] == 'line1\nline2'

    def test_transient_502_from_worker_is_retried(self, world, run_bot):
        seed_one(world)
        world.fault('worker', 502, {'ok': False, 'error': 'bad gateway'}, path_contains='generate-variants', times=2)
        res = run_bot('draft')
        assert res.rc == 0 and len(draft_rows(world)) == 1
        assert len(world.calls('worker', path_contains='generate-variants')) == 3

    def test_persistent_502_gives_up_after_three_attempts(self, world, run_bot):
        seed_one(world)
        world.fault('worker', 502, {'ok': False, 'error': 'bad gateway'}, path_contains='generate-variants', times=None)
        res = run_bot('draft')
        assert res.rc == 1 and 'failed after' in res.out or 'Worker request failed (502)' in res.out
        assert len(world.calls('worker', path_contains='generate-variants')) == 3

    def test_wrong_scheduler_secret_is_reported(self, world, run_bot):
        seed_one(world)
        res = run_bot('draft', env={'WORKER_SCHEDULER_SECRET': 'wrong'})
        assert res.rc == 1 and 'Unauthorized scheduler request' in res.out and 'WORKER_SCHEDULER_SECRET' in res.out

    def test_worker_returning_html_is_reported(self, world, run_bot):
        seed_one(world)
        world.fault('worker', 200, '<html>Cloudflare error</html>', path_contains='merged-rows', times=None)
        res = run_bot('draft')
        assert res.rc == 1 and 'non-JSON' in res.out and 'VITE_WORKER_URL' in res.out


class TestDraftSerpApiAndImages:
    def test_serpapi_bad_key_still_drafts_without_research_and_stops_early(self, world, run_bot):
        seed_one(world)
        res = run_bot('draft', env={'SERPAPI_API_KEY': 'wrong-key'})
        assert res.rc == 0, res.out
        [req] = world.worker_variant_requests
        assert req['webResearch'] == ''
        [row] = draft_rows(world)
        assert row['status'] == 'Drafted' and not any(row[f'imageLink{i}'] for i in range(1, 5))
        # one failed research call + one failed image call, not one per fallback query
        assert len(world.calls('serpapi')) == 2

    def test_serpapi_rate_limit_stops_early(self, world, run_bot):
        seed_one(world)
        world.fault('serpapi', 429, {'error': 'Your account has run out of searches.'}, times=None)
        res = run_bot('draft')
        assert res.rc == 0 and len(world.calls('serpapi')) == 2

    def test_serpapi_500_falls_back_to_next_query(self, world, run_bot):
        seed_one(world)
        world.fault('serpapi', 500, {'error': 'oops'}, times=1)
        res = run_bot('draft')
        assert res.rc == 0
        [req] = world.worker_variant_requests
        assert 'Snippet' in req['webResearch']  # second research query succeeded

    def test_serpapi_answer_box_used_when_no_organic_results(self, world, run_bot):
        seed_one(world)
        orig = world._default_serpapi
        world.serpapi_response = lambda req: (
            Resp(200, {'answer_box': {'snippet': 'The answer is 42'}}) if req.query['engine'] == ['google'] else orig(req)
        )
        assert run_bot('draft').rc == 0
        assert 'The answer is 42' in world.worker_variant_requests[0]['webResearch']

    def test_bad_images_are_skipped_and_good_ones_fill_the_slots(self, world, run_bot):
        seed_one(world)
        base = world.url('img')
        urls = [f'{base}/missing-1.png', f'{base}/notimage-2', f'{base}/huge-3.jpg', f'{base}/ok-4.png', f'{base}/ok-5.png',
                'ftp://example.com/x.png', f'{base}/ok-6.png']
        world.serpapi_response = lambda req: (
            Resp(200, {'images_results': [{'original': u} for u in urls]}) if req.query['engine'] == ['google_images']
            else world._default_serpapi(req)
        )
        res = run_bot('draft')
        assert res.rc == 0, res.out
        [row] = draft_rows(world)
        links = [row[f'imageLink{i}'] for i in range(1, 5)]
        # candidates beyond the first four are tried too, so the three usable images still fill three slots
        assert all(links[:3]) and not links[3]
        assert 'non-image content' in res.out and 'exceeds' in res.out

    def test_images_are_merged_across_queries_until_four(self, world, run_bot):
        seed_one(world)
        base = world.url('img')

        def serp(req):
            if req.query['engine'] != ['google_images']:
                return world._default_serpapi(req)
            q = req.query['q'][0]
            n = 2 if q.endswith('office') else 3  # first query only yields two images
            return Resp(200, {'images_results': [{'original': f'{base}/{q.replace(" ", "-")}-{i}.png'} for i in range(n)]})

        world.serpapi_response = serp
        assert run_bot('draft').rc == 0
        [row] = draft_rows(world)
        assert all(row[f'imageLink{i}'] for i in range(1, 5))

    def test_orphaned_uploads_are_removed_when_the_d1_save_fails(self, world, run_bot):
        seed_one(world)
        world.fault('worker', 500, {'ok': False, 'error': 'D1 down', 'code': 'INTERNAL_ERROR'}, path_contains='pipeline-upsert', times=None)
        res = run_bot('draft')
        assert res.rc == 1 and not draft_rows(world)
        assert world.gcs_objects == {}  # nothing left behind in the bucket
        assert not world.tab_rows('Draft')[1:]  # and nothing mirrored for a draft that was not saved

    def test_gcs_failure_leaves_image_slots_empty_but_saves_draft(self, world, run_bot):
        seed_one(world)
        world.fault('gcs', 503, {'error': {'message': 'backend error'}}, method='POST', times=None)
        res = run_bot('draft')
        assert res.rc == 0, res.out
        [row] = draft_rows(world)
        assert row['status'] == 'Drafted' and not any(row[f'imageLink{i}'] for i in range(1, 5))
        assert json.dumps(row)  # sanity: serialisable


class TestDraftGoogleFailures:
    def test_sheets_permission_error_is_reported_with_exit_1(self, world, run_bot):
        seed_one(world)
        world.fault('sheets', 403, {'error': {'code': 403, 'message': 'The caller does not have permission', 'status': 'PERMISSION_DENIED'}}, times=None)
        try:
            res = run_bot('draft')
        except Exception as exc:  # googleapiclient.errors.HttpError escaping main() would be a traceback in CI
            raise AssertionError(f'unhandled exception escaped main(): {exc!r}') from exc
        assert res.rc == 1 and 'permission' in res.out.lower() and 'service account' in res.out
