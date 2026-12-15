"""
Cloudflare Worker + D1 client for linkedin_bot.py.

Pipeline state (drafts, approval, publish) lives in D1; the bot calls the Worker using
VITE_WORKER_URL and WORKER_SCHEDULER_SECRET (same secret as minute-level scheduling).

Optional LINKEDIN_BOT_MIRROR_SHEET mirrors changes to Google Draft/Post tabs for visibility.
"""

from __future__ import annotations

import json
import os
import time
from typing import Any

import requests


def worker_base_url() -> str:
    return os.environ.get('VITE_WORKER_URL', '').strip()


def worker_scheduler_secret() -> str:
    return os.environ.get('WORKER_SCHEDULER_SECRET', '').strip()


def mirror_sheet_enabled() -> bool:
    raw = os.environ.get('LINKEDIN_BOT_MIRROR_SHEET', 'true').strip().lower()
    return raw not in {'0', 'false', 'no'}


RETRYABLE_STATUS = {502, 503, 504}
MAX_ATTEMPTS = 3
BACKOFF_BASE_SECONDS = 1.0


def backoff_delay(attempt: int) -> float:
    """Exponential backoff before retry number ``attempt`` (1-based). WORKER_RETRY_BACKOFF_SECONDS overrides the base (tests use 0)."""
    raw = os.environ.get('WORKER_RETRY_BACKOFF_SECONDS', '').strip()
    try:
        base = float(raw) if raw else BACKOFF_BASE_SECONDS
    except ValueError:
        base = BACKOFF_BASE_SECONDS
    return max(0.0, base) * (2 ** (attempt - 1))


def worker_internal_post(path: str, json_body: dict | None = None, timeout: int = 120) -> dict[str, Any]:
    """POST to a Worker /internal route with the scheduler secret.

    Retries (3 attempts, exponential backoff) on connection errors/timeouts and 502/503/504.
    Raises RuntimeError with an actionable message otherwise.
    """
    base = worker_base_url().rstrip('/')
    secret = worker_scheduler_secret()
    if not base:
        raise RuntimeError('VITE_WORKER_URL is empty. Set it to your deployed Worker URL (https://<name>.workers.dev).')
    if not secret:
        raise RuntimeError('WORKER_SCHEDULER_SECRET is empty. Set the same secret configured on the Worker.')

    url = f'{base}{path}'
    response: requests.Response | None = None
    last_error: Exception | None = None
    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            response = requests.post(
                url,
                headers={
                    'Content-Type': 'application/json',
                    'X-Scheduler-Secret': secret,
                },
                json=json_body if json_body is not None else {},
                timeout=timeout,
            )
            last_error = None
        except (requests.ConnectionError, requests.Timeout) as exc:
            response = None
            last_error = exc
        if response is not None and response.status_code not in RETRYABLE_STATUS:
            break
        if attempt < MAX_ATTEMPTS:
            delay = backoff_delay(attempt)
            reason = last_error if last_error is not None else f'HTTP {response.status_code}'  # type: ignore[union-attr]
            print(f'Worker call {path} failed ({reason}); retrying in {delay:.0f}s (attempt {attempt}/{MAX_ATTEMPTS}).')
            time.sleep(delay)

    if response is None:
        raise RuntimeError(f'Worker request to {path} failed after {MAX_ATTEMPTS} attempts: {last_error}') from last_error

    try:
        data = response.json()
    except ValueError as exc:
        raise RuntimeError(
            f'Worker returned non-JSON ({response.status_code}): {response.text[:500]}. '
            'Check that VITE_WORKER_URL points at the deployed Worker (https://<name>.workers.dev), not a proxy or login page.'
        ) from exc
    if not isinstance(data, dict):
        raise RuntimeError(f'Worker returned an unexpected JSON payload ({response.status_code}): {response.text[:500]}')
    if not response.ok or not data.get('ok'):
        msg = data.get('error') or response.text[:500]
        hint = ''
        if response.status_code == 401:
            hint = ' Check that WORKER_SCHEDULER_SECRET matches the secret configured on the Worker.'
        raise RuntimeError(f'Worker request failed ({response.status_code}): {msg}{hint}')
    return data


def worker_get_merged_rows() -> list[dict[str, Any]]:
    fixture = os.environ.get('DRY_RUN_MERGED_ROWS', '').strip()
    if fixture and dry_run_enabled():
        # Offline dry runs: read rows from a JSON file instead of calling the Worker.
        with open(fixture, encoding='utf-8') as fh:
            rows = json.load(fh)
        if not isinstance(rows, list):
            raise RuntimeError(f'DRY_RUN_MERGED_ROWS file {fixture} must contain a JSON array of rows.')
        return rows
    data = worker_internal_post('/internal/merged-rows')
    rows = data.get('data')
    if not isinstance(rows, list):
        raise RuntimeError('Worker merged-rows response missing data array.')
    return rows


def worker_github_automation_gemini_model() -> str:
    """Gemini model for GitHub draft jobs — matches Worker workspace LLM policy (not a Python default)."""
    data = worker_internal_post('/internal/github-automation-gemini-model')
    inner = data.get('data')
    if not isinstance(inner, dict):
        raise RuntimeError('Worker github-automation-gemini-model response missing data object.')
    model = str(inner.get('googleModel') or '').strip()
    if not model:
        raise RuntimeError('Worker returned an empty googleModel.')
    return model.removeprefix('models/')


def worker_github_automation_generate_variants(payload: dict[str, Any]) -> dict[str, Any]:
    """Runs GitHub draft variant generation on the Cloudflare Worker (D1 `github_automation` LLM ref)."""
    data = worker_internal_post('/internal/github-automation-generate-variants', payload, timeout=180)
    inner = data.get('data')
    if not isinstance(inner, dict):
        raise RuntimeError('Worker github-automation-generate-variants response missing data object.')
    return inner


def dry_run_enabled() -> bool:
    """DRY_RUN=1 makes D1/sheet writes and LinkedIn posts print instead of executing."""
    return os.environ.get('DRY_RUN', '').strip().lower() in {'1', 'true', 'yes', 'on'}


def worker_pipeline_upsert(row: dict[str, Any]) -> None:
    if dry_run_enabled():
        print(f"[DRY_RUN] would upsert D1 row topic={row.get('topic')!r} status={row.get('status')!r}")
        return
    worker_internal_post('/internal/pipeline-upsert', {'row': row})


def merged_row_blocks_new_draft(row: dict[str, Any]) -> bool:
    st = (row.get('status') or '').strip().lower()
    if st in ('drafted', 'approved', 'published'):
        return True
    for key in ('variant1', 'variant2', 'variant3', 'variant4'):
        if (row.get(key) or '').strip():
            return True
    if (row.get('selectedText') or '').strip():
        return True
    return False


def build_worker_sheet_row(
    *,
    topic_row_index: int,
    topic_id: str,
    topic: str,
    date: str,
    status: str,
    variant1: str,
    variant2: str,
    variant3: str,
    variant4: str,
    image_link1: str,
    image_link2: str,
    image_link3: str,
    image_link4: str,
    selected_text: str = '',
    selected_image_id: str = '',
    post_time: str = '',
    source_sheet: str = 'Draft',
    published_at: str | None = None,
    carry_from: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Payload shape matches Worker SheetRow (camelCase)."""
    base_email = {
        'emailTo': '',
        'emailCc': '',
        'emailBcc': '',
        'emailSubject': '',
    }
    base_rules = {
        'topicGenerationRules': '',
        'generationTemplateId': '',
        'selectedImageUrlsJson': '',
    }
    if carry_from:
        base_email = {
            'emailTo': carry_from.get('emailTo') or '',
            'emailCc': carry_from.get('emailCc') or '',
            'emailBcc': carry_from.get('emailBcc') or '',
            'emailSubject': carry_from.get('emailSubject') or '',
        }
        base_rules = {
            'topicGenerationRules': carry_from.get('topicGenerationRules') or '',
            'generationTemplateId': carry_from.get('generationTemplateId') or '',
            'selectedImageUrlsJson': carry_from.get('selectedImageUrlsJson') or '',
        }
    return {
        'rowIndex': topic_row_index,
        'sourceSheet': source_sheet,
        'topicRowIndex': topic_row_index,
        'topicId': topic_id.strip(),
        'topic': topic,
        'date': date,
        'status': status,
        'variant1': variant1,
        'variant2': variant2,
        'variant3': variant3,
        'variant4': variant4,
        'imageLink1': image_link1,
        'imageLink2': image_link2,
        'imageLink3': image_link3,
        'imageLink4': image_link4,
        'selectedText': selected_text,
        'selectedImageId': selected_image_id,
        'postTime': post_time,
        **base_email,
        **base_rules,
        'publishedAt': published_at,
    }


def merged_dict_to_sheet_row_14(d: dict[str, Any]) -> list[str]:
    """Draft/Post sheet row A:N (14 columns) for optional mirroring."""
    return [
        d.get('topic') or '',
        d.get('date') or '',
        d.get('status') or '',
        d.get('variant1') or '',
        d.get('variant2') or '',
        d.get('variant3') or '',
        d.get('variant4') or '',
        d.get('imageLink1') or '',
        d.get('imageLink2') or '',
        d.get('imageLink3') or '',
        d.get('imageLink4') or '',
        d.get('selectedText') or '',
        d.get('selectedImageId') or '',
        d.get('postTime') or '',
    ]


def upsert_row_after_publish(base: dict[str, Any], published_row_14: list[str], topic_row_index: int, published_at_iso: str) -> dict[str, Any]:
    """Build full SheetRow dict for D1 after a successful LinkedIn post (mirrors sheet row shape)."""
    out = dict(base)
    out['rowIndex'] = topic_row_index
    out['topicRowIndex'] = topic_row_index
    out['sourceSheet'] = 'Post'
    out['status'] = 'Published'
    out['topic'] = published_row_14[0]
    out['date'] = published_row_14[1]
    out['variant1'] = published_row_14[3]
    out['variant2'] = published_row_14[4]
    out['variant3'] = published_row_14[5]
    out['variant4'] = published_row_14[6]
    out['imageLink1'] = published_row_14[7]
    out['imageLink2'] = published_row_14[8]
    out['imageLink3'] = published_row_14[9]
    out['imageLink4'] = published_row_14[10]
    out['selectedText'] = published_row_14[11]
    out['selectedImageId'] = published_row_14[12]
    out['postTime'] = published_row_14[13]
    out.setdefault('selectedImageUrlsJson', base.get('selectedImageUrlsJson') or '')
    out.setdefault('emailTo', base.get('emailTo') or '')
    out.setdefault('emailCc', base.get('emailCc') or '')
    out.setdefault('emailBcc', base.get('emailBcc') or '')
    out.setdefault('emailSubject', base.get('emailSubject') or '')
    out.setdefault('topicGenerationRules', base.get('topicGenerationRules') or '')
    out.setdefault('generationTemplateId', base.get('generationTemplateId') or '')
    out['publishedAt'] = published_at_iso
    return out
