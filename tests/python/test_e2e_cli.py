"""Run `python linkedin_bot.py <action>` as a real subprocess (the way GitHub Actions does) against the local fakes."""
from __future__ import annotations

import os
import pathlib
import subprocess
import sys

import pytest

pytest.importorskip('googleapiclient')
pytest.importorskip('google.cloud.storage')
pytest.importorskip('cryptography')

ROOT = pathlib.Path(__file__).resolve().parents[2]
PROXY_VARS = ('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy')
BOT_VARS = (
    'DRY_RUN', 'DRY_RUN_MERGED_ROWS', 'DRAFT_MODE', 'TARGET_TOPIC', 'TARGET_DATE', 'REFINE_TOPIC', 'REFINE_DATE',
    'LINKEDIN_BOT_MIRROR_SHEET', 'GOOGLE_DOC_ID', 'DELETE_UNUSED_GENERATED_IMAGES',
)


def run_cli(world, *args, env=None, drop=()):
    full = {k: v for k, v in os.environ.items() if k not in PROXY_VARS and k not in BOT_VARS}
    full.update(world.env(**(env or {})))
    for name in drop:
        full.pop(name, None)
    proc = subprocess.run(
        [sys.executable, 'linkedin_bot.py', *args], cwd=ROOT, env=full, capture_output=True, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout, proc.stderr


def test_draft_then_approve_then_publish_full_loop(world):
    """topic -> draft (variants + images) -> user approves a variant in D1 -> hourly publish -> LinkedIn."""
    world.seed_topics([('Remote onboarding', '2026-06-15')])
    rc, out, err = run_cli(world, 'draft')
    assert rc == 0, out + err
    [row] = world.d1_rows.values()
    assert row['status'] == 'Drafted' and len(world.gcs_objects) == 4

    # what the dashboard does when the user picks variant 2, one image, and approves
    chosen = row['imageLink2']
    row.update(status='Approved', selectedText=row['variant2'], selectedImageId=chosen, selectedImageUrlsJson=f'["{chosen}"]')

    rc, out, err = run_cli(world, 'publish')
    assert rc == 0, out + err
    [post] = world.linkedin_posts
    assert post['text'] == row['variant2'] and post['media'] == 'IMAGE'
    assert world.d1_rows[row['topicId']]['status'] == 'Published'
    assert len(world.gcs_objects) == 1  # the three unused generated images were deleted

    rc, out, err = run_cli(world, 'publish')  # the next hourly run is a no-op
    assert rc == 0 and len(world.linkedin_posts) == 1


def test_unknown_action_exits_2(world):
    rc, out, _ = run_cli(world, 'frobnicate')
    assert rc == 2 and 'Unknown action' in out


def test_missing_env_exits_1_and_lists_the_variables(world):
    rc, out, _ = run_cli(world, 'publish', drop=('LINKEDIN_ACCESS_TOKEN', 'WORKER_SCHEDULER_SECRET'))
    assert rc == 1 and '- LINKEDIN_ACCESS_TOKEN' in out and '- WORKER_SCHEDULER_SECRET' in out


def test_publish_failure_exit_code_is_nonzero(world):
    world.seed_topics([('t', '2026-06-15', 'tid')])
    world.seed_d1_row(topicId='tid', topic='t', topicRowIndex=2)
    rc, out, _ = run_cli(world, 'publish', env={'LINKEDIN_ACCESS_TOKEN': 'expired'})
    assert rc == 1 and not world.linkedin_posts


def test_no_python_deprecation_warnings_from_the_bot(world):
    world.seed_topics([('Warnings', '2026-06-15')])
    rc, out, err = run_cli(world, 'draft', env={'PYTHONWARNINGS': 'error::DeprecationWarning:linkedin_bot'})
    assert rc == 0, out + err


class TestDryRun:
    def test_dry_run_publish_posts_nothing_and_writes_nothing(self, world):
        world.seed_topics([('t', '2026-06-15', 'tid')])
        world.seed_d1_row(topicId='tid', topic='t', topicRowIndex=2)
        before = dict(world.d1_rows['tid'])
        rc, out, err = run_cli(world, 'publish', env={'DRY_RUN': '1'})
        assert rc == 0, out + err
        assert '[DRY_RUN] would post to LinkedIn' in out
        assert not world.linkedin_posts and world.d1_rows['tid'] == before and world.doc_text == '\n'

    def test_dry_run_draft_uploads_and_saves_nothing(self, world):
        world.seed_topics([('t', '2026-06-15')])  # no Topic Id yet and no Draft/Post tabs: a dry run must still work
        rc, out, err = run_cli(world, 'draft', env={'DRY_RUN': '1'})
        assert rc == 0, out + err
        assert not world.d1_rows and not world.gcs_objects
        assert world.tab_rows('Topics')[1] == ['t', '2026-06-15'] and 'Draft' not in world.sheet_tabs
        assert '[DRY_RUN] would upsert D1 row' in out

    def test_dry_run_with_offline_rows_fixture_needs_no_network(self, world, tmp_path):
        import json

        fixture = tmp_path / 'rows.json'
        fixture.write_text(json.dumps([{
            'topic': 't', 'date': '2026-06-15', 'status': 'Approved', 'selectedText': 'hello', 'topicId': 'tid', 'topicRowIndex': 2, 'postTime': '',
        }]))
        world.seed_topics([('t', '2026-06-15', 'tid')])
        rc, out, err = run_cli(world, 'publish', env={'DRY_RUN': '1', 'DRY_RUN_MERGED_ROWS': str(fixture)})
        assert rc == 0, out + err
        assert not world.calls('worker', path_contains='merged-rows') and not world.linkedin_posts
