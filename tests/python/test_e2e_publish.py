"""Offline end-to-end tests: the real `linkedin_bot.py publish` against local fake Google/LinkedIn/Worker servers."""
from __future__ import annotations

import json

TOPIC = 'AI in hiring'
DATE = '2026-06-15'
TID = 'tid-1'


def seed_approved(world, *, topic=TOPIC, tid=TID, row_index=2, **fields):
    """An Approved D1 row plus the matching Topics sheet row."""
    topics = world.tab_rows('Topics') or [['Topic', 'Date', 'Topic Id']]
    topics.append([topic, fields.get('date', DATE), tid])
    world.set_tab('Topics', topics)
    fields.setdefault('selectedText', f'Final text for {topic}')
    return world.seed_d1_row(topicId=tid, topic=topic, topicRowIndex=row_index, date=DATE, **fields)


def li_attempts(world):
    return world.calls('linkedin', method='POST', path_contains='/v2/ugcPosts') + world.calls('linkedin', method='POST', path_contains='/rest/posts')


class TestPublishHappyPath:
    def test_text_post_is_published_marked_in_d1_logged_and_mirrored(self, world, run_bot):
        row = seed_approved(world)
        res = run_bot('publish')
        assert res.rc == 0, res.out

        [post] = world.linkedin_posts
        assert post['text'] == row['selectedText'] and post['author'] == 'urn:li:person:fake123' and post['media'] == 'NONE'

        d1 = world.d1_rows[TID]
        assert d1['status'] == 'Published' and d1['sourceSheet'] == 'Post'
        assert d1['publishedAt'].endswith('Z') and d1['topicRowIndex'] == 2
        assert d1['selectedText'] == row['selectedText']

        assert f"Topic: {TOPIC}" in world.doc_text and row['selectedText'] in world.doc_text
        post_tab = world.tab_rows('Post')
        assert post_tab[1][:3] == [TOPIC, DATE, 'Published'] and post_tab[1][11] == row['selectedText']

    def test_second_run_never_posts_again(self, world, run_bot):
        seed_approved(world)
        assert run_bot('publish').rc == 0
        assert run_bot('publish').rc == 0
        assert len(world.linkedin_posts) == 1 and len(li_attempts(world)) == 1

    def test_empty_queue_is_a_clean_noop(self, world, run_bot):
        res = run_bot('publish')
        assert res.rc == 0 and 'nothing to publish' in res.out
        assert not li_attempts(world)

    def test_only_approved_rows_with_text_are_posted(self, world, run_bot):
        seed_approved(world, tid='a', topic='approved ok')
        seed_approved(world, tid='b', topic='drafted', status='Drafted')
        seed_approved(world, tid='c', topic='blocked', status='Blocked')
        seed_approved(world, tid='d', topic='approved but no text', selectedText='')
        seed_approved(world, tid='e', topic='already published', status='Published')
        assert run_bot('publish').rc == 0
        assert [p['text'] for p in world.linkedin_posts] == ['Final text for approved ok']
        assert {t: r['status'] for t, r in world.d1_rows.items()} == {
            'a': 'Published', 'b': 'Drafted', 'c': 'Blocked', 'd': 'Approved', 'e': 'Published'}

    def test_several_rows_are_all_published_once(self, world, run_bot):
        for i in range(3):
            seed_approved(world, tid=f't{i}', topic=f'topic {i}', row_index=2 + i)
        assert run_bot('publish').rc == 0
        assert sorted(p['text'] for p in world.linkedin_posts) == [f'Final text for topic {i}' for i in range(3)]
        assert all(r['status'] == 'Published' for r in world.d1_rows.values())

    def test_mirror_can_be_disabled(self, world, run_bot):
        seed_approved(world)
        assert run_bot('publish', env={'LINKEDIN_BOT_MIRROR_SHEET': 'false'}).rc == 0
        assert world.d1_rows[TID]['status'] == 'Published'
        assert 'Post' not in world.sheet_tabs

    def test_google_doc_log_is_optional(self, world, run_bot):
        seed_approved(world)
        res = run_bot('publish', drop=('GOOGLE_DOC_ID',))
        assert res.rc == 0 and world.doc_text == '\n' and len(world.linkedin_posts) == 1

    def test_doc_logging_failure_does_not_fail_the_run(self, world, run_bot):
        seed_approved(world)
        world.fault('docs', 500, {'error': {'message': 'docs down'}}, times=None)
        res = run_bot('publish')
        assert res.rc == 0 and 'Google Doc' in res.out
        assert world.d1_rows[TID]['status'] == 'Published'

    def test_target_topic_publishes_only_that_row(self, world, run_bot):
        seed_approved(world, tid='a', topic='one')
        seed_approved(world, tid='b', topic='two', row_index=3)
        res = run_bot('publish', env={'TARGET_TOPIC': 'two', 'TARGET_DATE': DATE})
        assert res.rc == 0
        assert [p['text'] for p in world.linkedin_posts] == ['Final text for two']
        assert world.d1_rows['a']['status'] == 'Approved'

    def test_unknown_target_fails(self, world, run_bot):
        seed_approved(world)
        res = run_bot('publish', env={'TARGET_TOPIC': 'nope', 'TARGET_DATE': DATE})
        assert res.rc == 1 and 'Unable to find draft row' in res.out and not world.linkedin_posts

    def test_sheets_outage_does_not_block_publishing(self, world, run_bot):
        seed_approved(world)
        world.fault('sheets', 503, {'error': {'code': 503, 'message': 'unavailable'}}, times=None)
        res = run_bot('publish')
        assert res.rc == 0, res.out
        assert len(world.linkedin_posts) == 1 and world.d1_rows[TID]['status'] == 'Published'
        assert 'Google Sheets is unavailable' in res.out


class TestPublishImages:
    def test_single_selected_image_is_uploaded_and_attached(self, world, run_bot):
        img = world.url('img') + '/chosen.png'
        seed_approved(world, selectedImageId=img, imageLink1=img)
        res = run_bot('publish')
        assert res.rc == 0, res.out
        [post] = world.linkedin_posts
        assert post['media'] == 'IMAGE' and len(post['images']) == 1
        assert world.linkedin_assets[post['images'][0]].startswith(b'\x89PNG')  # real bytes were uploaded

    def test_multiple_selected_images_use_multi_image_post(self, world, run_bot):
        a, b = world.url('img') + '/a.png', world.url('img') + '/b.png'
        seed_approved(world, selectedImageId=a, selectedImageUrlsJson=json.dumps([a, b]))
        assert run_bot('publish').rc == 0
        [post] = world.linkedin_posts
        assert post['media'] == 'MULTI_IMAGE' and len(post['images']) == 2

    def test_unusable_image_blocks_the_post_instead_of_silently_dropping_it(self, world, run_bot):
        img = world.url('img') + '/missing-x.png'
        seed_approved(world, selectedImageId=img)
        res = run_bot('publish')
        assert res.rc == 1 and not world.linkedin_posts
        assert 'stays Approved' in res.out and 'could not download image' in res.out
        assert world.d1_rows[TID]['status'] == 'Approved'

    def test_unselected_generated_images_are_cleaned_up_and_selected_one_kept(self, world, run_bot):
        public = world.url('gcs') + '/public/test-bucket/'
        names = [f'linkedin-images/x-{i}.png' for i in range(1, 5)]
        for n in names:
            world.gcs_objects[n] = (b'\x89PNG....', 'image/png')
        links = [public + n for n in names]
        seed_approved(world, imageLink1=links[0], imageLink2=links[1], imageLink3=links[2], imageLink4=links[3],
                      selectedImageId=links[1], selectedImageUrlsJson=json.dumps([links[1]]))
        res = run_bot('publish')
        assert res.rc == 0, res.out
        assert list(world.gcs_objects) == [names[1]]
        d1 = world.d1_rows[TID]
        assert [d1[f'imageLink{i}'] for i in range(1, 5)] == ['', links[1], '', '']
        assert world.linkedin_posts[0]['media'] == 'IMAGE'

    def test_cleanup_can_be_disabled(self, world, run_bot):
        public = world.url('gcs') + '/public/test-bucket/'
        world.gcs_objects['linkedin-images/u.png'] = (b'x', 'image/png')
        seed_approved(world, imageLink1=public + 'linkedin-images/u.png')
        assert run_bot('publish', env={'DELETE_UNUSED_GENERATED_IMAGES': 'false'}).rc == 0
        assert 'linkedin-images/u.png' in world.gcs_objects

    def test_already_deleted_unused_image_is_not_an_error(self, world, run_bot):
        public = world.url('gcs') + '/public/test-bucket/'
        seed_approved(world, imageLink1=public + 'linkedin-images/gone.png')  # object does not exist in the bucket
        res = run_bot('publish')
        assert res.rc == 0 and world.d1_rows[TID]['imageLink1'] == ''


class TestPublishLinkedInFailures:
    def test_401_fails_the_run_keeps_row_approved_and_stops_hammering(self, world, run_bot):
        seed_approved(world, tid='a', topic='one')
        seed_approved(world, tid='b', topic='two', row_index=3)
        res = run_bot('publish', env={'LINKEDIN_ACCESS_TOKEN': 'expired'})
        assert res.rc == 1
        assert 'rejected the access token' in res.out and 'LINKEDIN_ACCESS_TOKEN' in res.out
        assert len(li_attempts(world)) == 1  # second row not even attempted
        assert {r['status'] for r in world.d1_rows.values()} == {'Approved'}
        assert not world.linkedin_posts and world.doc_text == '\n'

    def test_recovers_after_token_is_fixed(self, world, run_bot):
        seed_approved(world)
        assert run_bot('publish', env={'LINKEDIN_ACCESS_TOKEN': 'expired'}).rc == 1
        assert run_bot('publish').rc == 0
        assert len(world.linkedin_posts) == 1 and world.d1_rows[TID]['status'] == 'Published'

    def test_429_stops_the_run_and_mentions_retry_after(self, world, run_bot):
        seed_approved(world, tid='a', topic='one')
        seed_approved(world, tid='b', topic='two', row_index=3)
        world.fault('linkedin', 429, {'message': 'Resource level throttle APPLICATION DAY limit reached', 'status': 429},
                    headers={'Retry-After': '3600'}, times=None)
        res = run_bot('publish')
        assert res.rc == 1 and 'rate limit' in res.out and 'Retry after 3600s' in res.out
        assert len(li_attempts(world)) == 1
        assert {r['status'] for r in world.d1_rows.values()} == {'Approved'}

    def test_500_leaves_row_approved_and_next_run_posts_it_exactly_once(self, world, run_bot):
        seed_approved(world)
        world.fault('linkedin', 500, {'message': 'Internal Server Error', 'status': 500}, times=1)
        res = run_bot('publish')
        assert res.rc == 1 and 'HTTP 500' in res.out
        assert world.d1_rows[TID]['status'] == 'Approved' and not world.linkedin_posts
        assert run_bot('publish').rc == 0
        assert len(world.linkedin_posts) == 1 and world.d1_rows[TID]['status'] == 'Published'

    def test_a_failing_row_does_not_stop_the_others_on_500(self, world, run_bot):
        seed_approved(world, tid='a', topic='one')
        seed_approved(world, tid='b', topic='two', row_index=3)
        world.fault('linkedin', 500, {'message': 'Internal Server Error', 'status': 500}, times=1)
        res = run_bot('publish')
        assert res.rc == 1
        assert len(world.linkedin_posts) == 1 and len(li_attempts(world)) == 2
        assert sorted(r['status'] for r in world.d1_rows.values()) == ['Approved', 'Published']

    def test_422_invalid_post_is_reported_and_not_marked_published(self, world, run_bot):
        seed_approved(world)
        res = run_bot('publish', env={'LINKEDIN_PERSON_URN': 'urn:li:organization:1'})  # the fake rejects non-person authors
        assert res.rc == 1 and 'HTTP 422' in res.out and 'Invalid author' in res.out
        assert world.d1_rows[TID]['status'] == 'Approved' and not world.linkedin_posts

    def test_text_over_the_linkedin_limit_is_refused_locally_and_not_marked_published(self, world, run_bot):
        seed_approved(world, selectedText='x' * 3500)
        res = run_bot('publish')
        assert res.rc == 1 and 'over the LinkedIn limit of 3000' in res.out
        assert len(li_attempts(world)) == 0  # never sent
        assert world.d1_rows[TID]['status'] == 'Approved'

    def test_timeout_that_linkedin_accepted_is_not_double_posted_on_retry(self, world, run_bot):
        """LinkedIn created the post but the response never arrived: the retry must recognise the duplicate."""
        seed_approved(world)
        world.fault('linkedin', 201, {'id': 'x'}, method='POST', path_contains='/v2/ugcPosts', times=1, delay=2.0, passthrough=True)
        res = run_bot('publish', patch=lambda b: setattr(b, 'LINKEDIN_POST_TIMEOUT_SECONDS', 0.5))
        assert res.rc == 1 and 'network error' in res.out
        assert len(world.linkedin_posts) == 1  # it really was posted
        assert world.d1_rows[TID]['status'] == 'Approved'  # but we could not know

        res = run_bot('publish')
        assert res.rc == 0, res.out
        assert 'already exists' in res.out
        assert len(world.linkedin_posts) == 1  # still exactly one post on LinkedIn
        assert world.d1_rows[TID]['status'] == 'Published'
        assert world.doc_text == '\n'  # not logged a second time by the retry? (first run failed before logging)

    def test_connection_refused_is_a_clean_failure(self, world, run_bot):
        seed_approved(world)
        res = run_bot('publish', env={'LINKEDIN_API_BASE_URL': 'http://127.0.0.1:9'})
        assert res.rc == 1 and 'network error' in res.out and world.d1_rows[TID]['status'] == 'Approved'


class TestDuplicatePostPrevention:
    def test_d1_write_failure_after_posting_never_reposts_when_mirror_is_on(self, world, run_bot):
        seed_approved(world)
        world.fault('worker', 500, {'ok': False, 'error': 'D1 unavailable', 'code': 'INTERNAL_ERROR'}, path_contains='pipeline-upsert', times=None)
        res = run_bot('publish')
        assert res.rc == 1 and 'CRITICAL' in res.out and 'WAS POSTED' in res.out
        assert len(world.linkedin_posts) == 1
        assert world.d1_rows[TID]['status'] == 'Approved'  # D1 is stale ...
        assert world.tab_rows('Post')[1][2] == 'Published'  # ... but the Post tab records it

        world.clear_faults()
        res = run_bot('publish')
        assert res.rc == 0, res.out
        assert 'repairing D1' in res.out
        assert len(world.linkedin_posts) == 1 and len(li_attempts(world)) == 1  # no second attempt at all
        assert world.d1_rows[TID]['status'] == 'Published'

    def test_d1_write_failure_without_mirror_is_caught_by_linkedins_duplicate_check(self, world, run_bot):
        seed_approved(world)
        world.fault('worker', 500, {'ok': False, 'error': 'D1 unavailable', 'code': 'INTERNAL_ERROR'}, path_contains='pipeline-upsert', times=None)
        env = {'LINKEDIN_BOT_MIRROR_SHEET': 'false'}
        assert run_bot('publish', env=env).rc == 1
        world.clear_faults()
        res = run_bot('publish', env=env)
        assert res.rc == 0 and 'already exists' in res.out
        assert len(world.linkedin_posts) == 1
        assert world.d1_rows[TID]['status'] == 'Published'

    def test_transient_d1_write_failure_is_retried_before_giving_up(self, world, run_bot):
        seed_approved(world)
        world.fault('worker', 500, {'ok': False, 'error': 'blip', 'code': 'INTERNAL_ERROR'}, path_contains='pipeline-upsert', times=2)
        res = run_bot('publish')
        assert res.rc == 0 and world.d1_rows[TID]['status'] == 'Published' and len(world.linkedin_posts) == 1

    def test_post_tab_published_status_blocks_a_stale_approved_d1_row(self, world, run_bot):
        seed_approved(world)
        world.set_tab('Post', [['Topic', 'Date', 'Status'], [TOPIC, DATE, 'Published']])
        res = run_bot('publish')
        assert res.rc == 0 and not li_attempts(world)
        assert world.d1_rows[TID]['status'] == 'Published'

    def test_identical_text_on_two_rows_posts_once_and_does_not_wedge_the_run(self, world, run_bot):
        seed_approved(world, tid='a', topic='one', selectedText='Same words')
        seed_approved(world, tid='b', topic='two', row_index=3, selectedText='Same words')
        res = run_bot('publish')
        assert res.rc == 0, res.out
        assert len(world.linkedin_posts) == 1
        assert {r['status'] for r in world.d1_rows.values()} == {'Published'}

    def test_missing_topic_id_never_posts(self, world, run_bot):
        world.set_tab('Topics', [['Topic', 'Date', 'Topic Id']])  # topic is not on the Topics sheet at all
        world.seed_d1_row(topicId='', topic=TOPIC, date=DATE, topicRowIndex=0, rowIndex=0, selectedText='x')
        res = run_bot('publish')
        assert res.rc == 1 and 'not posting' in res.out.lower() and not li_attempts(world)

    def test_scheduler_secret_mismatch_never_reaches_linkedin(self, world, run_bot):
        seed_approved(world)
        res = run_bot('publish', env={'WORKER_SCHEDULER_SECRET': 'nope'})
        assert res.rc == 1 and not li_attempts(world)
