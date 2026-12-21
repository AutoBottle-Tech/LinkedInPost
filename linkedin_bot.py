import os
import sys
import json
import time
import datetime
import mimetypes
import traceback
import re
from urllib.parse import quote, unquote, urlparse
from zoneinfo import ZoneInfo
import uuid
import requests
from dotenv import load_dotenv
load_dotenv()
from scheduler.cloudflare_publish_scheduler import decide_publish_timing, schedule_linkedin_publish_with_worker

import linkedin_d1

# ==========================================
# CONFIGURATION
# ==========================================
# Google APIs
SCOPES = ['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/documents']
SHEET_ID = os.environ.get('GOOGLE_SHEET_ID') # ID of your Google Sheet
GCS_BUCKET_NAME = os.environ.get('GOOGLE_CLOUD_STORAGE_BUCKET', '').strip()
GCS_OBJECT_PREFIX = os.environ.get('GOOGLE_CLOUD_STORAGE_PREFIX', 'linkedin-images').strip().strip('/')
GOOGLE_CREDENTIALS_JSON = os.environ.get('GOOGLE_CREDENTIALS_JSON') # Service Account JSON
GOOGLE_DOC_ID = os.environ.get('GOOGLE_DOC_ID') # ID of the 'Posted' Google Doc
DELETE_UNUSED_GENERATED_IMAGES = os.environ.get('DELETE_UNUSED_GENERATED_IMAGES', 'true').strip().lower() not in {'0', 'false', 'no'}

# Search configuration
SERPAPI_API_KEY = os.environ.get('SERPAPI_API_KEY', '').strip()
SERPAPI_BASE_URL = os.environ.get('SERPAPI_BASE_URL', '').strip() or 'https://serpapi.com/search.json'
SERPAPI_QUERY_MAX_LEN = max(80, int(os.environ.get('SERPAPI_QUERY_MAX_LEN', '400')))
IMAGE_CANDIDATE_MULTIPLIER = 3  # download attempts per wanted image slot (see fetch_images)
IMAGE_SEARCH_QUERY_MAX_CHARS = max(40, int(os.environ.get('IMAGE_SEARCH_QUERY_MAX_CHARS', '120')))
DRAFT_MODE = os.environ.get('DRAFT_MODE', '').strip().lower()
TARGET_TOPIC = os.environ.get('TARGET_TOPIC', '').strip()
TARGET_DATE = os.environ.get('TARGET_DATE', '').strip()
REFINE_TOPIC = os.environ.get('REFINE_TOPIC', '').strip()
REFINE_DATE = os.environ.get('REFINE_DATE', '').strip()
REFINE_BASE_TEXT = os.environ.get('REFINE_BASE_TEXT', '').strip()
REFINE_INSTRUCTIONS = os.environ.get('REFINE_INSTRUCTIONS', '').strip()

# LinkedIn API
LINKEDIN_ACCESS_TOKEN = os.environ.get('LINKEDIN_ACCESS_TOKEN')
LINKEDIN_PERSON_URN = os.environ.get('LINKEDIN_PERSON_URN') # e.g., urn:li:person:123456
LINKEDIN_POST_TIMEOUT_SECONDS = 30
LINKEDIN_REST_API_VERSION = os.environ.get('LINKEDIN_REST_API_VERSION', '').strip() or '202502'  # matches the Worker
# Overridable so the bot can be pointed at a local fake LinkedIn server (tests/python/fakes). Default: real API.
LINKEDIN_API_BASE_URL = (os.environ.get('LINKEDIN_API_BASE_URL', '').strip() or 'https://api.linkedin.com').rstrip('/')
# Optional endpoint overrides for local fake Google servers (default: the real Google APIs).
GOOGLE_SHEETS_API_ENDPOINT = os.environ.get('GOOGLE_SHEETS_API_ENDPOINT', '').strip()
GOOGLE_DOCS_API_ENDPOINT = os.environ.get('GOOGLE_DOCS_API_ENDPOINT', '').strip()
# Base URL used for public links to uploaded images (and to recognise our own objects when cleaning up).
GCS_PUBLIC_BASE_URL = (os.environ.get('GCS_PUBLIC_BASE_URL', '').strip() or 'https://storage.googleapis.com').rstrip('/')
PUBLISH_TIMEZONE = os.environ.get('PUBLISH_TIMEZONE', '').strip() or 'UTC'
MAX_IMAGE_DOWNLOAD_BYTES = 10 * 1024 * 1024
KNOWN_ACTIONS = ('draft', 'publish')
SHEET_MAX_ROW = 5000  # rows read from each tab (the old hard-coded 1000 silently ignored everything below it)
WORKER_URL = os.environ.get('VITE_WORKER_URL', '').strip()
WORKER_SCHEDULER_SECRET = os.environ.get('WORKER_SCHEDULER_SECRET', '').strip()

TOPICS_SHEET = 'Topics'
DRAFT_SHEET = 'Draft'
POST_SHEET = 'Post'
TOPICS_HEADERS = ['Topic', 'Date', 'Topic Id']
PIPELINE_HEADERS = [
    'Topic', 'Date', 'Status',
    'Variant 1', 'Variant 2', 'Variant 3', 'Variant 4',
    'Image Link 1', 'Image Link 2', 'Image Link 3', 'Image Link 4',
    'Selected Text', 'Selected Image ID', 'Post Time',
]


def load_service_account_info():
    if not GOOGLE_CREDENTIALS_JSON:
        raise ValueError('Missing GOOGLE_CREDENTIALS_JSON')
    try:
        service_account_info = json.loads(GOOGLE_CREDENTIALS_JSON)
    except json.JSONDecodeError as exc:
        raise ValueError(
            'GOOGLE_CREDENTIALS_JSON is not valid JSON '
            f'({exc.msg} at line {exc.lineno} column {exc.colno}). '
            'Paste the full service-account key file contents into the secret.'
        ) from exc
    if not isinstance(service_account_info, dict):
        raise ValueError('GOOGLE_CREDENTIALS_JSON must be a JSON object (the service-account key file).')
    private_key = service_account_info.get('private_key')
    if isinstance(private_key, str) and '\\n' in private_key:
        service_account_info['private_key'] = private_key.replace('\\n', '\n')
    return service_account_info


def validate_environment(action):
    """Fail fast with actionable guidance when the action is unknown or required env vars are missing."""
    if action not in KNOWN_ACTIONS:
        print(f"Unknown action '{action}'. Usage: python linkedin_bot.py [{'|'.join(KNOWN_ACTIONS)}]")
        sys.exit(2)

    required = {
        'publish': [
            'GOOGLE_SHEET_ID',
            'GOOGLE_CREDENTIALS_JSON',
            'LINKEDIN_ACCESS_TOKEN',
            'LINKEDIN_PERSON_URN',
        ],
    }

    worker_env = ('VITE_WORKER_URL', 'WORKER_SCHEDULER_SECRET')

    if is_dry_run():
        print('[DRY_RUN] enabled: LinkedIn posts, Worker scheduling and D1/sheet writes will be printed, not executed.')

    if action == 'draft':
        missing = [
            name for name in ['GOOGLE_SHEET_ID', 'GOOGLE_CLOUD_STORAGE_BUCKET', 'GOOGLE_CREDENTIALS_JSON']
            if not os.environ.get(name)
        ]
        if not SERPAPI_API_KEY:
            missing.append('SERPAPI_API_KEY')
        for name in worker_env:
            if not os.environ.get(name, '').strip():
                missing.append(name)
    else:
        missing = [name for name in required.get(action, []) if not os.environ.get(name, '').strip()]
        if action == 'publish':
            for name in worker_env:
                if not os.environ.get(name, '').strip():
                    missing.append(name)

    if not missing:
        return

    print('Missing required environment variables for action:', action)
    for name in missing:
        print(f'- {name}')

    if 'GOOGLE_SHEET_ID' in missing:
        print(
            'GOOGLE_SHEET_ID is empty. In GitHub Actions this usually means the repository secret '
            'GOOGLE_SHEET_ID has not been added under Settings -> Secrets and variables -> Actions.'
        )

    print('The dashboard configuration UI does not update GitHub Actions secrets used by linkedin_bot.py.')
    sys.exit(1)


def is_dry_run():
    return linkedin_d1.dry_run_enabled()


def publish_now():
    """Current time as a tz-aware datetime in PUBLISH_TIMEZONE (default UTC)."""
    try:
        tz = ZoneInfo(PUBLISH_TIMEZONE)
    except Exception as exc:  # ZoneInfoNotFoundError, ValueError, missing tzdata
        raise ValueError(
            f"PUBLISH_TIMEZONE '{PUBLISH_TIMEZONE}' is not a valid IANA timezone (e.g. UTC, Europe/Berlin): {exc}"
        ) from exc
    return datetime.datetime.now(tz)


def should_process_target(topic, date_str):
    if not TARGET_TOPIC and not TARGET_DATE:
        return True

    if not TARGET_TOPIC or not TARGET_DATE:
        raise ValueError('TARGET_TOPIC and TARGET_DATE must be provided together.')

    return build_topic_key(topic, date_str) == build_topic_key(TARGET_TOPIC, TARGET_DATE)

# ==========================================
# GOOGLE APIS INIT
# ==========================================
class _DryRunWrite:
    """Stand-in for a Google API write request: prints instead of executing."""

    def __init__(self, label, kwargs):
        self._label = label
        self._kwargs = kwargs

    def execute(self):
        keys = ', '.join(sorted(k for k in self._kwargs if k != 'body'))
        print(f"[DRY_RUN] skipped Google write {self._label}({keys})")
        return {}


class _DryRunGoogleClient:
    """Wraps a googleapiclient resource: reads pass through, writes are printed and skipped."""

    WRITE_METHODS = {'update', 'append', 'batchUpdate', 'clear', 'batchClear'}

    def __init__(self, target, path=''):
        self._target = target
        self._path = path

    def __getattr__(self, name):
        attr = getattr(self._target, name)
        label = f"{self._path}{name}"
        if name in self.WRITE_METHODS:
            return lambda *args, **kwargs: _DryRunWrite(label, kwargs)
        if not callable(attr):
            return attr

        def call(*args, **kwargs):
            result = attr(*args, **kwargs)
            if hasattr(result, 'execute'):
                return result
            return _DryRunGoogleClient(result, f"{label}.")

        return call


def _client_options_kwargs(api_endpoint):
    if not api_endpoint:
        return {}
    from google.api_core.client_options import ClientOptions

    return {'client_options': ClientOptions(api_endpoint=api_endpoint)}


def get_google_services():
    if not GOOGLE_CREDENTIALS_JSON:
        print("Missing GOOGLE_CREDENTIALS_JSON")
        return None, None, None
    # Imported lazily so helpers stay importable (tests, DRY_RUN, bad-action exit) without Google libs.
    from google.cloud import storage
    from google.oauth2.service_account import Credentials
    from googleapiclient.discovery import build

    creds_dict = load_service_account_info()
    creds = Credentials.from_service_account_info(creds_dict, scopes=SCOPES)
    sheets_service = build('sheets', 'v4', credentials=creds, **_client_options_kwargs(GOOGLE_SHEETS_API_ENDPOINT))
    docs_service = build('docs', 'v1', credentials=creds, **_client_options_kwargs(GOOGLE_DOCS_API_ENDPOINT))
    if is_dry_run():
        sheets_service = _DryRunGoogleClient(sheets_service)
        docs_service = _DryRunGoogleClient(docs_service)
    storage_client = storage.Client.from_service_account_info(
        creds_dict,
        project=creds_dict.get('project_id'),
    )
    if GCS_BUCKET_NAME:
        storage_bucket = storage_client.bucket(GCS_BUCKET_NAME)
    else:
        print('GOOGLE_CLOUD_STORAGE_BUCKET is not set: image upload/cleanup is disabled for this run.')
        storage_bucket = None
    return sheets_service, docs_service, storage_bucket


def build_topic_key(topic, date_str):
    return f"{topic.strip()}::{date_str.strip()}"


def pad_row(row, width):
    return row + [''] * (width - len(row))


def ensure_required_sheets(sheets_service, include_draft_post_tabs=True):
    """Ensure Topics (and optionally Draft/Post) exist with correct headers using minimal API calls (2 reads)."""
    required = [
        (TOPICS_SHEET, TOPICS_HEADERS),
    ]
    if include_draft_post_tabs:
        required.extend([
            (DRAFT_SHEET, PIPELINE_HEADERS),
            (POST_SHEET, PIPELINE_HEADERS),
        ])

    # 1 read: get all sheet metadata at once
    metadata = sheets_service.spreadsheets().get(spreadsheetId=SHEET_ID).execute()
    existing_titles = {
        sheet.get('properties', {}).get('title')
        for sheet in metadata.get('sheets', [])
    }

    # create all missing sheets in one batchUpdate
    missing_sheets = [title for title, _ in required if title not in existing_titles]
    if missing_sheets and is_dry_run():
        # The dry-run client skips the creation, so reading those tabs would fail: treat them as empty instead.
        DRY_RUN_MISSING_TABS.update(missing_sheets)
        required = [(title, headers) for title, headers in required if title not in DRY_RUN_MISSING_TABS]
        missing_sheets = []
    if missing_sheets:
        sheets_service.spreadsheets().batchUpdate(
            spreadsheetId=SHEET_ID,
            body={
                'requests': [
                    {'addSheet': {'properties': {'title': title}}}
                    for title in missing_sheets
                ]
            }
        ).execute()

    # 1 read: check all header rows at once
    header_ranges = [f"{title}!A1" for title, _ in required]
    batch_result = sheets_service.spreadsheets().values().batchGet(
        spreadsheetId=SHEET_ID,
        ranges=header_ranges,
    ).execute()
    value_ranges = batch_result.get('valueRanges', [])

    # write all missing headers in one batchUpdate
    missing_headers = []
    for i, (title, headers) in enumerate(required):
        vr = value_ranges[i].get('values', []) if i < len(value_ranges) else []
        first = vr[0] if vr else []
        if not first:
            missing_headers.append({'range': f'{title}!A1', 'values': [headers]})
            continue
        if title == TOPICS_SHEET and len(first) < len(TOPICS_HEADERS):
            missing_headers.append({'range': f'{title}!A1', 'values': [headers]})
    if missing_headers:
        sheets_service.spreadsheets().values().batchUpdate(
            spreadsheetId=SHEET_ID,
            body={'valueInputOption': 'RAW', 'data': missing_headers},
        ).execute()


DRY_RUN_MISSING_TABS = set()  # tabs a DRY_RUN pretended to create (they do not exist in the real spreadsheet)


def get_sheet_rows(sheets_service, sheet_name, expected_width):
    if sheet_name in DRY_RUN_MISSING_TABS:
        return []
    sheet_range = f"{sheet_name}!A2:{chr(ord('A') + expected_width - 1)}{SHEET_MAX_ROW}"
    result = sheets_service.spreadsheets().values().get(
        spreadsheetId=SHEET_ID,
        range=sheet_range,
    ).execute()
    return result.get('values', [])


def batch_get_sheet_rows(sheets_service, sheets):
    """Fetch multiple sheet ranges in a single API call.

    sheets: list of (sheet_name, expected_width) tuples
    Returns: list of row lists in the same order as input
    """
    real = [(name, width) for name, width in sheets if name not in DRY_RUN_MISSING_TABS]
    fetched = []
    if real:
        ranges = [
            f"{name}!A2:{chr(ord('A') + width - 1)}{SHEET_MAX_ROW}"
            for name, width in real
        ]
        result = sheets_service.spreadsheets().values().batchGet(
            spreadsheetId=SHEET_ID,
            ranges=ranges,
        ).execute()
        fetched = [vr.get('values', []) for vr in result.get('valueRanges', [])]
    by_name = {name: rows for (name, _), rows in zip(real, fetched)}
    return [by_name.get(name, []) for name, _ in sheets]


def build_existing_row_map(rows, expected_width):
    existing = {}
    for index, row in enumerate(rows, start=2):
        padded = pad_row(row, expected_width)
        topic = padded[0].strip()
        if not topic:
            continue
        key = build_topic_key(topic, padded[1])
        existing[key] = {
            'row_index': index,
            'row': padded,
        }
    return existing


def ensure_topic_ids_in_topics_sheet(sheets_service):
    """Backfill column C (Topic Id) so D1 / Worker rows align with the Topics sheet."""
    [topic_rows] = batch_get_sheet_rows(sheets_service, [(TOPICS_SHEET, 3)])
    updates = []
    for index, row in enumerate(topic_rows, start=2):
        padded = pad_row(row, 3)
        if not padded[0].strip():
            continue
        if padded[2].strip():
            continue
        new_id = str(uuid.uuid4())
        updates.append({'range': f'{TOPICS_SHEET}!C{index}', 'values': [[new_id]]})
    if updates:
        sheets_service.spreadsheets().values().batchUpdate(
            spreadsheetId=SHEET_ID,
            body={'valueInputOption': 'RAW', 'data': updates},
        ).execute()
    # row index -> id generated now (lets a DRY_RUN, which skips the write above, still see the new ids)
    return {int(u['range'].rsplit('C', 1)[1]): u['values'][0][0] for u in updates}


def find_sheet_row_index_for_topic_date(sheets_service, sheet_name, topic, date_str):
    """1-based sheet row index for topic+date in column A:B, or None."""
    [rows] = batch_get_sheet_rows(sheets_service, [(sheet_name, 2)])
    key = build_topic_key(topic, date_str)
    for index, row in enumerate(rows, start=2):
        padded = pad_row(row, 2)
        if build_topic_key(padded[0], padded[1]) == key:
            return index
    return None


def read_topics_with_ids(sheets_service):
    """Topics rows with stable ids (column C)."""
    pending_ids = ensure_topic_ids_in_topics_sheet(sheets_service)
    [topic_rows] = batch_get_sheet_rows(sheets_service, [(TOPICS_SHEET, 3)])
    entries = []
    for index, row in enumerate(topic_rows, start=2):
        padded = pad_row(row, 3)
        if not padded[0].strip():
            continue
        tid = padded[2].strip() or pending_ids.get(index, '')
        if not tid:
            continue
        entries.append({
            'row_index': index,
            'topic': padded[0].strip(),
            'date': padded[1].strip(),
            'topic_id': tid,
        })
    return entries


def topic_id_for_topic_date(sheets_service, topic, date_str):
    key = build_topic_key(topic, date_str)
    for entry in read_topics_with_ids(sheets_service):
        if build_topic_key(entry['topic'], entry['date']) == key:
            return entry['topic_id']
    return ''


def resolve_topic_row_index_from_merge(sheets_service, merged_row, key):
    tri = int(merged_row.get('topicRowIndex') or merged_row.get('rowIndex') or 0)
    if tri > 0:
        return tri
    for entry in read_topics_with_ids(sheets_service):
        if build_topic_key(entry['topic'], entry['date']) == key:
            return entry['row_index']
    return 0


def build_gcs_public_url(bucket_name, object_name):
    return f"{GCS_PUBLIC_BASE_URL}/{bucket_name}/{quote(object_name, safe='/')}"


def build_gcs_object_name(topic, index, mime_type):
    extension = mimetypes.guess_extension(mime_type) or '.jpg'
    if extension == '.jpe':
        extension = '.jpg'
    slug = re.sub(r'[^a-z0-9]+', '-', topic.lower()).strip('-') or 'image'
    timestamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d-%H%M%S')
    filename = f"{slug}-{timestamp}-{uuid.uuid4().hex[:8]}-{index}{extension}"
    if GCS_OBJECT_PREFIX:
        return f"{GCS_OBJECT_PREFIX}/{filename}"
    return filename


def parse_gcs_object_reference(url):
    value = (url or '').strip()
    if not value:
        return '', ''

    if value.startswith('gs://'):
        bucket_and_object = value[5:]
        bucket_name, _, object_name = bucket_and_object.partition('/')
        return bucket_name, object_name

    parsed = urlparse(value)
    host = parsed.netloc.lower()
    path = unquote(parsed.path.lstrip('/'))

    if host == 'storage.googleapis.com':
        bucket_name, _, object_name = path.partition('/')
        return bucket_name, object_name

    if host.endswith('.storage.googleapis.com'):
        bucket_name = host[:-len('.storage.googleapis.com')]
        return bucket_name, path

    # Custom public base URL (local fake / CDN in front of the bucket): <base>/<bucket>/<object>.
    if GCS_PUBLIC_BASE_URL and value.startswith(GCS_PUBLIC_BASE_URL + '/'):
        remainder = unquote(value[len(GCS_PUBLIC_BASE_URL) + 1:].split('?', 1)[0])
        bucket_name, _, object_name = remainder.partition('/')
        return bucket_name, object_name

    return '', ''


def delete_unused_gcs_images(storage_bucket, image_urls, selected_image_urls):
    """Delete generated GCS images that were not selected. ``selected_image_urls`` is a URL or an iterable of URLs."""
    if not storage_bucket or not DELETE_UNUSED_GENERATED_IMAGES:
        return set()

    if isinstance(selected_image_urls, str):
        selected_image_urls = [selected_image_urls]
    selected = {(u or '').strip() for u in (selected_image_urls or []) if (u or '').strip()}
    deleted_urls = set()

    for image_url in image_urls:
        candidate = (image_url or '').strip()
        if not candidate or candidate in selected:
            continue

        bucket_name, object_name = parse_gcs_object_reference(candidate)
        if bucket_name != storage_bucket.name or not object_name:
            continue

        if is_dry_run():
            print(f"[DRY_RUN] would delete unused GCS image: {object_name}")
            continue
        try:
            storage_bucket.blob(object_name).delete()
            print(f"Deleted unused GCS image: {object_name}")
            deleted_urls.add(candidate)
        except Exception as error:
            if type(error).__name__ == 'NotFound':
                # Already gone (earlier cleanup / manual delete): the link is dead, so clear it like a deletion.
                print(f"Unused GCS image already deleted: {object_name}")
                deleted_urls.add(candidate)
            else:
                print(f"Unable to delete unused GCS image '{candidate}': {error}")

    return deleted_urls


def clear_deleted_image_slots(row, deleted_urls):
    if not deleted_urls:
        return row[:]

    updated_row = row[:]
    for column_index in range(7, 11):
        if updated_row[column_index].strip() in deleted_urls:
            updated_row[column_index] = ''
    return updated_row


def extract_api_error(response):
    try:
        payload = response.json()
    except ValueError:
        return {
            'message': response.text[:1000],
            'status': response.status_code,
        }

    error = payload.get('error')
    if isinstance(error, dict):
        message = error.get('message', response.text[:1000])
    elif isinstance(error, str):
        message = error
    else:
        message = payload.get('message', response.text[:1000])

    return {
        'message': message,
        'status': response.status_code,
    }


def get_serpapi_fix_hints(status_code, message=''):
    normalized_message = (message or '').lower()
    hints = []

    if status_code in {401, 403} or 'api key' in normalized_message:
        hints.append('Verify SERPAPI_API_KEY is valid and available to the runtime environment.')

    if status_code == 429 or 'rate limit' in normalized_message:
        hints.append('Check the SerpApi account quota and retry after the current rate-limit window resets.')

    if status_code >= 500:
        hints.append('SerpApi returned a server-side error. Retry the request or inspect SerpApi status if the failure persists.')

    if not hints:
        hints.append('Verify the query is valid, the SerpApi key is active, and the account still has search credits available.')

    return hints


def cap_serpapi_query(query):
    """Keep SerpApi GET URLs within practical limits for very long topics."""
    q = normalize_search_text(query)
    if len(q) <= SERPAPI_QUERY_MAX_LEN:
        return q
    return q[:SERPAPI_QUERY_MAX_LEN].rstrip()


def log_serpapi_failure(feature_name, topic, response):
    details = extract_api_error(response)
    message = details['message']
    print(f"SerpApi {feature_name} request failed for topic '{topic}'.")
    print(f"- HTTP status: {details['status']}")
    print(f"- API message: {message}")

    print('- Likely fixes:')
    for hint in get_serpapi_fix_hints(response.status_code, message=message):
        print(f"  * {hint}")


class SerpApiUnavailableError(RuntimeError):
    """SerpApi rejected the key (401/403) or the quota/rate limit is exhausted (429): further queries cannot succeed."""


def run_serpapi_search(topic, num_results, image_search=False):
    params = {
        'api_key': SERPAPI_API_KEY,
        'q': cap_serpapi_query(topic),
        'num': max(1, num_results),
        'safe': 'active',
        'hl': 'en',
        'no_cache': 'true',
    }

    if image_search:
        params['engine'] = 'google_images'
    else:
        params['engine'] = 'google'

    response = requests.get(SERPAPI_BASE_URL, params=params, timeout=30)
    if not response.ok:
        log_serpapi_failure('image' if image_search else 'research', topic, response)
        if response.status_code in {401, 403, 429}:
            raise SerpApiUnavailableError(f'SerpApi returned HTTP {response.status_code}')
        response.raise_for_status()

    payload = response.json()
    if payload.get('error'):
        message = payload.get('error')
        raise RuntimeError(f"SerpApi {'image' if image_search else 'research'} request failed for '{topic}': {message}")

    return payload


def first_non_empty(*values):
    for value in values:
        if isinstance(value, str) and value.strip():
            return value.strip()
    return ''


def normalize_search_text(value):
    return re.sub(r'\s+', ' ', value or '').strip()


def derive_search_subject(topic):
    subject = normalize_search_text(topic)
    if not subject:
        return ''

    subject = re.sub(
        r'\b\d+\s*(?:word|words|sentence|sentences|sentexteces|sentextece|line|lines|caption|captions)\b',
        ' ',
        subject,
        flags=re.IGNORECASE,
    )
    subject = re.sub(r'\b(?:in|within|under)\s+\d+\s*words?\b', ' ', subject, flags=re.IGNORECASE)
    subject = re.sub(r'\bwith\s+[^.?!,;]{0,120}?\bimages?\b.*$', ' ', subject, flags=re.IGNORECASE)
    subject = re.sub(r'\bwith\s+[^.?!,;]{0,120}?\bpictures?\b.*$', ' ', subject, flags=re.IGNORECASE)
    subject = normalize_search_text(subject)

    lowered = subject.lower()
    for separator in (' about ', ' on '):
        index = lowered.find(separator)
        if index > -1 and len(subject[:index].split()) <= 6:
            subject = subject[index + len(separator):]
            lowered = subject.lower()

    subject = re.sub(
        r'^(?:write|draft|create|generate|make|give|prepare|find|show)\s+',
        '',
        subject,
        flags=re.IGNORECASE,
    )
    subject = re.sub(r'^(?:a|an|the)\s+', '', subject, flags=re.IGNORECASE)
    subject = re.sub(r'^(?:topic|caption|captions|post|posts|sentence|sentences)\s+', '', subject, flags=re.IGNORECASE)
    subject = re.sub(r'^(?:about|on)\s+', '', subject, flags=re.IGNORECASE)
    subject = re.sub(r'\bfor\s+linkedin\b', ' ', subject, flags=re.IGNORECASE)
    subject = normalize_search_text(subject.strip(' -:,.'))

    return subject or normalize_search_text(topic)


def build_search_queries(topic, image_search=False):
    subject = derive_search_subject(topic)
    candidates = []

    def add_candidate(value):
        normalized = normalize_search_text(value)
        lowered = normalized.lower()
        if normalized and lowered not in seen:
            seen.add(lowered)
            candidates.append(normalized)

    seen = set()
    add_candidate(subject)

    if image_search:
        add_candidate(f'{subject} image')
        add_candidate(f'{subject} cartoon image')
        add_candidate(f'{subject} characters')
    else:
        add_candidate(f'{subject} cartoon')
        add_candidate(f'{subject} characters')
        add_candidate(f'{subject} background')

    add_candidate(topic)
    return candidates


def extract_requested_word_limit(*texts):
    patterns = [
        r'\b(?:make|keep|limit|under|within)\s+(?:it|them|each variant|each post|the post)?\s*(\d+)\s+words?\s+or\s+less\b',
        r'\b(\d+)\s+words?\s+or\s+less\b',
        r'\bunder\s+(\d+)\s+words?\b',
        r'\bwithin\s+(\d+)\s+words?\b',
        r'\bmax(?:imum)?\s+(\d+)\s+words?\b',
        r'\b(\d+)\s+word\b',
    ]

    for text in texts:
        normalized = normalize_search_text(text)
        if not normalized:
            continue
        for pattern in patterns:
            match = re.search(pattern, normalized, flags=re.IGNORECASE)
            if match:
                try:
                    limit = int(match.group(1))
                except (TypeError, ValueError):
                    continue
                if limit > 0:
                    return limit

    return None


def stringify_generated_variant(value):
    if value is None:
        return ''

    if isinstance(value, str):
        return value.strip()

    if isinstance(value, list):
        parts = [stringify_generated_variant(item) for item in value]
        return '\n'.join(part for part in parts if part).strip()

    if isinstance(value, dict):
        post_text = stringify_generated_variant(
            value.get('post')
            or value.get('text')
            or value.get('caption')
            or value.get('body')
            or value.get('content')
        )
        hashtags_value = value.get('hashtags') or value.get('tags') or []

        if isinstance(hashtags_value, str):
            hashtags = hashtags_value.strip()
        elif isinstance(hashtags_value, list):
            hashtags = ' '.join(
                stringify_generated_variant(item)
                for item in hashtags_value
                if stringify_generated_variant(item)
            ).strip()
        else:
            hashtags = ''

        if post_text and hashtags:
            return f'{post_text}\n\n{hashtags}'.strip()
        if post_text:
            return post_text
        if hashtags:
            return hashtags

        parts = []
        for item in value.values():
            rendered = stringify_generated_variant(item)
            if rendered:
                parts.append(rendered)
        return '\n'.join(parts).strip()

    return str(value).strip()


def normalize_generated_variants(content):
    if not isinstance(content, dict):
        raise ValueError(f'Expected variants JSON object, received {type(content).__name__}.')

    normalized = {}
    for index in range(1, 5):
        key = f'variant{index}'
        normalized[key] = stringify_generated_variant(content.get(key, ''))

    filled = sum(1 for value in normalized.values() if value)
    if filled == 0:
        # Saving an all-blank 'Drafted' row would block redrafting (merged_row_blocks_new_draft) and show an empty draft.
        raise ValueError('The LLM returned no usable post text (all four variants are empty).')
    if filled < 4:
        print(f'WARNING: the LLM returned only {filled} of 4 non-empty variants.')

    return normalized


def normalize_llm_image_query(text):
    """Short, SerpApi-friendly image search string: keywords/terms, no hashtags, length-capped."""
    if not isinstance(text, str):
        return ''
    without_tags = re.sub(r'#\w+', ' ', text)
    without_tags = re.sub(r'[,;]+', ' ', without_tags)
    s = normalize_search_text(without_tags)
    if len(s) > IMAGE_SEARCH_QUERY_MAX_CHARS:
        s = s[:IMAGE_SEARCH_QUERY_MAX_CHARS].rstrip()
    return s


def normalize_llm_image_queries(content):
    """Extract three deduplicated LLM image keyword queries from the generation payload."""
    if not isinstance(content, dict):
        return []
    seen = set()
    out = []
    for key in ('imageSearchQuery1', 'imageSearchQuery2', 'imageSearchQuery3'):
        q = normalize_llm_image_query(content.get(key, '') or '')
        if not q:
            continue
        low = q.lower()
        if low in seen:
            continue
        seen.add(low)
        out.append(q)
    return out


def build_image_serp_queries(topic, preferred_queries=None):
    """Ordered SerpApi image queries: LLM keyword queries first, then topic-derived fallbacks."""
    candidates = []
    seen_lower = set()

    def add_query(raw):
        q = normalize_search_text(raw or '')
        if not q:
            return
        q = cap_serpapi_query(q)
        low = q.lower()
        if low in seen_lower:
            return
        seen_lower.add(low)
        candidates.append(q)

    for q in preferred_queries or []:
        add_query(q)

    for q in build_search_queries(topic, image_search=True):
        add_query(q)

    return candidates


# ==========================================
# 1. RESEARCH & GENERATE (Worker LLM)
# ==========================================
def fetch_web_research(topic, num_results=3):
    print(f"Fetching web research for: {topic}")

    for query in build_search_queries(topic, image_search=False):
        try:
            print(f"Trying SerpApi research query: {query}")
            results = run_serpapi_search(query, num_results, image_search=False)
            research_lines = []
            for item in results.get('organic_results', []):
                title = first_non_empty(item.get('title', ''))
                snippet = first_non_empty(item.get('snippet', ''))
                link = first_non_empty(item.get('link', ''))
                if title or snippet or link:
                    research_lines.append(f"- {title or link or 'Result'}: {snippet or link}")

            if research_lines:
                return '\n'.join(research_lines) + '\n'

            answer_box = results.get('answer_box', {}) if isinstance(results, dict) else {}
            answer_summary = first_non_empty(
                answer_box.get('snippet', '') if isinstance(answer_box, dict) else '',
                answer_box.get('answer', '') if isinstance(answer_box, dict) else '',
            )
            if answer_summary:
                print(f"Using SerpApi answer box summary for '{query}' because no organic results were returned.")
                return f"- Summary: {answer_summary}\n"

            print(f"No SerpApi research items returned for query '{query}'. Response keys: {list(results.keys())}")
        except SerpApiUnavailableError as e:
            print(f"SerpApi unavailable ({e}); drafting without web research.")
            break
        except Exception as e:
            print(f"Error fetching SerpApi web research for query '{query}': {e}")

    return ""

def research_and_generate(topic, base_text='', refinement_instructions=''):
    """Uses the Cloudflare Worker (D1 github_automation LLM) to write 4 variants plus image-search keyword lines."""
    if not linkedin_d1.worker_base_url() or not linkedin_d1.worker_scheduler_secret():
        raise RuntimeError(
            'Draft LLM runs on the Worker. Set VITE_WORKER_URL and WORKER_SCHEDULER_SECRET for GitHub Actions / local draft.'
        )

    recipe_content = ''
    try:
        with open('recipe.md', 'r', encoding='utf-8') as f:
            recipe_content = f.read()
    except OSError as e:
        print(f'Could not read recipe.md: {e}')

    web_research = fetch_web_research(topic)
    word_limit = extract_requested_word_limit(refinement_instructions, topic)

    payload = {
        'topic': topic,
        'webResearch': web_research,
        'recipeContent': recipe_content,
        'baseText': base_text or '',
        'refinementInstructions': refinement_instructions or '',
        'wordLimitWords': word_limit,
        'imageSearchQueryMaxChars': IMAGE_SEARCH_QUERY_MAX_CHARS,
    }
    print('Generating variants via Worker /internal/github-automation-generate-variants')
    content = linkedin_d1.worker_github_automation_generate_variants(payload)
    image_queries = normalize_llm_image_queries(content)
    return normalize_generated_variants(content), image_queries

# ==========================================
# 2. IMAGE SEARCH & UPLOAD
# ==========================================
def fetch_images(topic, num_images=4, preferred_queries=None):
    """Collect distinct candidate image URLs, trying each Serp query until enough candidates or exhausted.

    Up to ``num_images * IMAGE_CANDIDATE_MULTIPLIER`` candidates are returned: many hosts block hotlinking, are
    not images, or are too large, so the caller (fetch_and_upload_images) walks the list until ``num_images``
    uploads succeed instead of leaving slots empty after the first few failures. Results are merged across
    queries, so a query yielding only two images does not leave variant 3-4 without pictures.
    """
    max_candidates = max(1, num_images) * IMAGE_CANDIDATE_MULTIPLIER
    print(f"Searching for images on: {topic}")
    if preferred_queries:
        print(f"Using {len(preferred_queries)} LLM image search queries before topic-derived fallbacks.")

    accumulated = []
    seen_urls = set()

    for query in build_image_serp_queries(topic, preferred_queries):
        if len(accumulated) >= max_candidates:
            break
        try:
            print(f"Trying SerpApi image query: {query}")
            results = run_serpapi_search(query, num_images, image_search=True)
        except SerpApiUnavailableError as e:
            print(f"SerpApi unavailable ({e}); skipping the remaining image queries.")
            break
        except Exception as e:
            print(f"SerpApi image request failed for '{query}': {e}")
            continue

        batch_added = 0
        for item in results.get('images_results', []) or []:
            if len(accumulated) >= max_candidates:
                break
            image_url = first_non_empty(item.get('original', ''), item.get('thumbnail', ''), item.get('link', ''))
            if image_url:
                normalized = image_url.strip()
                if normalized in seen_urls:
                    continue
                seen_urls.add(normalized)
                accumulated.append(image_url)
                batch_added += 1
                q_preview = query if len(query) <= 72 else query[:72] + '…'
                print(f"SerpApi image result {len(accumulated)} (query '{q_preview}'): {image_url}")

        if batch_added == 0:
            print(f"No SerpApi image items returned for query '{query}'. Raw response: {json.dumps(results)[:1000]}")

    return accumulated[:max_candidates]

def download_image(image_url):
    """Download an image over http(s) with size and content-type guards. Returns (bytes, mime_type) or None (reason printed)."""
    if urlparse((image_url or '').strip()).scheme.lower() not in ('http', 'https'):
        print(f"Skipping image URL with unsupported scheme (only http/https allowed): {image_url}")
        return None
    with requests.get(image_url, stream=True, timeout=30) as response:
        response.raise_for_status()
        mime_type = response.headers.get('Content-Type', 'image/jpeg').split(';')[0].strip() or 'image/jpeg'

        if not mime_type.lower().startswith('image/'):
            print(f"Skipping URL {image_url} because it returned non-image content: {mime_type}")
            return None

        declared = response.headers.get('Content-Length', '')
        if declared.isdigit() and int(declared) > MAX_IMAGE_DOWNLOAD_BYTES:
            print(f"Skipping {image_url}: declared size {declared} bytes exceeds {MAX_IMAGE_DOWNLOAD_BYTES} byte cap.")
            return None

        chunks = []
        total = 0
        for chunk in response.iter_content(chunk_size=64 * 1024):
            total += len(chunk)
            if total > MAX_IMAGE_DOWNLOAD_BYTES:
                print(f"Skipping {image_url}: download exceeded {MAX_IMAGE_DOWNLOAD_BYTES} byte cap.")
                return None
            chunks.append(chunk)
        return b''.join(chunks), mime_type


def upload_image_to_gcs(storage_bucket, image_url, topic, index):
    if storage_bucket is None:
        print("GOOGLE_CLOUD_STORAGE_BUCKET is not configured; skipping image upload.")
        return "", ""
    try:
        print(f"Downloading image {index} for '{topic}': {image_url}")
        downloaded = download_image(image_url)
        if downloaded is None:
            return "", ""
        content, mime_type = downloaded

        if is_dry_run():
            print(f"[DRY_RUN] would upload {len(content)} bytes of {mime_type} to GCS for '{topic}'.")
            return "", ""

        object_name = build_gcs_object_name(topic, index, mime_type)
        blob = storage_bucket.blob(object_name)
        blob.upload_from_string(content, content_type=mime_type)
        try:
            blob.make_public()
        except Exception:
            pass  # Ignore uniform bucket-level access errors or ACL errors silently.

        public_url = build_gcs_public_url(storage_bucket.name, object_name)
        print(
            f"Uploaded image {index} for '{topic}' to GCS. "
            f"bucket={storage_bucket.name}, object={object_name}, public_url={public_url}"
        )
        return public_url, object_name
    except Exception as error:
        print(f"Error uploading image {index} to GCS: {error}")
        return "", ""


def fetch_and_upload_images(storage_bucket, topic, num_images=4, image_queries=None):
    # Request only num_images from SerpApi per successful query (sheet supports four slots).
    image_urls = fetch_images(topic, num_images=num_images, preferred_queries=image_queries)
    if not image_urls:
        print(f"No image URLs found for '{topic}'.")
        return [''] * num_images

    drive_links = []
    for idx, img_url in enumerate(image_urls, start=1):
        drive_link, _object_name = upload_image_to_gcs(storage_bucket, img_url, topic, len(drive_links) + 1)
        if drive_link:
            drive_links.append(drive_link)
        else:
            print(f"Image candidate {idx} for '{topic}' could not be uploaded. Skipping.")
            
        if len(drive_links) >= num_images:
            break

    drive_links += [''] * (num_images - len(drive_links))
    return drive_links[:num_images]

# ==========================================
# 3. LINKEDIN PUBLISHING
# ==========================================
class LinkedInResult:
    """Outcome of one LinkedIn publish attempt.

    outcome: 'posted'    - LinkedIn accepted the post (HTTP 201).
             'duplicate' - LinkedIn rejected it as identical to an earlier post: the content IS already live
                           (typically an earlier run posted but could not record it, or a timed-out request
                           that LinkedIn did accept), so callers must record it as published, not retry.
             'failed'    - nothing was posted; the row stays Approved and is retried on the next run.
    abort_run: True when every other row would fail the same way (bad/expired token, rate limit), so the run
               stops instead of hammering LinkedIn.
    """

    def __init__(self, outcome, message='', http_status=None, post_id='', abort_run=False):
        self.outcome = outcome
        self.message = message
        self.http_status = http_status
        self.post_id = post_id
        self.abort_run = abort_run

    @property
    def published(self):
        return self.outcome in ('posted', 'duplicate')

    def __bool__(self):
        return self.published


class LinkedInImageError(Exception):
    """An image could not be prepared for LinkedIn. Nothing was posted."""


LINKEDIN_URN_RE = re.compile(r'urn:li:(?:share|ugcPost|activity):\d+')
MAX_LINKEDIN_IMAGES = 20
LINKEDIN_MAX_TEXT_CHARS = 3000  # LinkedIn rejects longer commentary
LINKEDIN_RETRY_STATUSES = {429, 500, 502, 503, 504}
LINKEDIN_MAX_ATTEMPTS = 3
LINKEDIN_RETRY_SLEEP_SECONDS = 2


def _linkedin_headers(rest=False):
    headers = {
        "Authorization": f"Bearer {LINKEDIN_ACCESS_TOKEN}",
        "X-Restli-Protocol-Version": "2.0.0",
        "Content-Type": "application/json",
    }
    if rest:
        headers["Linkedin-Version"] = LINKEDIN_REST_API_VERSION
    return headers


def _linkedin_error_message(response):
    try:
        payload = response.json()
    except ValueError:
        return response.text[:500]
    if isinstance(payload, dict):
        return str(payload.get('message') or payload.get('error') or response.text[:500])
    return response.text[:500]


def classify_linkedin_failure(response):
    """Turn a non-2xx LinkedIn response into a LinkedInResult with an actionable message."""
    status = response.status_code
    message = _linkedin_error_message(response)
    if status in (401, 403):
        return LinkedInResult(
            'failed',
            f"LinkedIn rejected the access token (HTTP {status}): {message}. "
            "Generate a new LINKEDIN_ACCESS_TOKEN (tokens expire after ~60 days) and make sure it has the w_member_social scope.",
            http_status=status,
            abort_run=True,
        )
    if status == 429:
        retry_after = response.headers.get('Retry-After', '')
        hint = f" Retry after {retry_after}s." if retry_after else ''
        return LinkedInResult(
            'failed', f"LinkedIn rate limit reached (HTTP 429): {message}.{hint} Remaining rows are left Approved for the next run.",
            http_status=status, abort_run=True,
        )
    if status == 422 and 'duplicate' in message.lower():
        match = LINKEDIN_URN_RE.search(message)
        return LinkedInResult('duplicate', message, http_status=status, post_id=match.group(0) if match else '')
    return LinkedInResult('failed', f"LinkedIn returned HTTP {status}: {message}", http_status=status)


def _request_with_retry(method, url, **kwargs):
    """requests.request with a timeout and bounded retry on 429/5xx and connection errors.

    Only for idempotent steps (asset registration, byte upload). The final post is never retried: a timed-out
    POST may still have been accepted by LinkedIn and a retry could double-post.
    """
    kwargs.setdefault('timeout', LINKEDIN_POST_TIMEOUT_SECONDS)
    last_error = None
    for attempt in range(1, LINKEDIN_MAX_ATTEMPTS + 1):
        try:
            response = requests.request(method, url, **kwargs)
        except (requests.ConnectionError, requests.Timeout) as error:
            last_error = error
            response = None
        if response is not None and response.status_code not in LINKEDIN_RETRY_STATUSES:
            return response
        if attempt < LINKEDIN_MAX_ATTEMPTS:
            time.sleep(LINKEDIN_RETRY_SLEEP_SECONDS * attempt)
        elif response is not None:
            return response
    raise last_error


def upload_linkedin_image(image_url):
    """Register + upload one image with LinkedIn's assets API and return its asset URN. Raises LinkedInImageError."""
    try:
        downloaded = download_image(image_url)
    except requests.RequestException as error:
        raise LinkedInImageError(f"could not download image {image_url}: {error}") from error
    if downloaded is None:
        raise LinkedInImageError(f"image {image_url} is not a usable image (see log above)")
    content, mime_type = downloaded

    register_payload = {
        "registerUploadRequest": {
            "owner": LINKEDIN_PERSON_URN,
            "recipes": ["urn:li:digitalmediaRecipe:feedshare-image"],
            "serviceRelationships": [{"relationshipType": "OWNER", "identifier": "urn:li:userGeneratedContent"}],
        }
    }
    try:
        register = _request_with_retry(
            'POST', f"{LINKEDIN_API_BASE_URL}/v2/assets?action=registerUpload",
            headers=_linkedin_headers(), json=register_payload,
        )
    except requests.RequestException as error:
        raise LinkedInImageError(f"image registration failed (network error): {error}") from error
    if not register.ok:
        failure = classify_linkedin_failure(register)
        error = LinkedInImageError(f"image registration failed: {failure.message}")
        error.result = failure
        raise error
    try:
        value = register.json()['value']
        asset = value['asset']
        upload_url = value['uploadMechanism']['com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest']['uploadUrl']
    except (ValueError, KeyError, TypeError) as error:
        raise LinkedInImageError(f"image registration returned an unexpected payload: {register.text[:300]}") from error

    try:
        upload = _request_with_retry(
            'PUT', upload_url,
            headers={"Authorization": f"Bearer {LINKEDIN_ACCESS_TOKEN}", "Content-Type": mime_type},
            data=content,
        )
        if upload.status_code in (401, 403):  # pre-signed upload URLs reject a Bearer header
            upload = _request_with_retry('PUT', upload_url, headers={"Content-Type": mime_type}, data=content)
    except requests.RequestException as error:
        raise LinkedInImageError(f"image upload failed (network error): {error}") from error
    if not upload.ok:
        raise LinkedInImageError(f"image upload failed (HTTP {upload.status_code}): {upload.text[:300]}")
    return asset


def post_to_linkedin(text, image_urls=None):
    """Publish ``text`` (optionally with images) to LinkedIn and return a LinkedInResult.

    * no image   -> UGC API text post
    * one image  -> assets registerUpload flow + UGC API IMAGE post
    * 2+ images  -> assets flow per image + Posts API ``multiImage`` (same shape the Worker uses)

    If any image cannot be prepared nothing is posted (the post would silently lose the picture the user
    selected); the row is reported as failed with the reason.
    """
    if isinstance(image_urls, str):
        image_urls = [image_urls]
    image_urls = [u.strip() for u in (image_urls or []) if (u or '').strip()][:MAX_LINKEDIN_IMAGES]
    text = (text or '').strip()
    if not text:
        print('Refusing to post empty text to LinkedIn.')
        return LinkedInResult('failed', 'Not posting: the post text is empty.')
    if len(text) > LINKEDIN_MAX_TEXT_CHARS:
        message = f'Post text is {len(text)} chars, over the LinkedIn limit of {LINKEDIN_MAX_TEXT_CHARS}. Not posting.'
        print(message)
        return LinkedInResult('failed', message)

    if is_dry_run():
        preview = text if len(text) <= 200 else text[:200] + '...'
        print(f"[DRY_RUN] would post to LinkedIn as {LINKEDIN_PERSON_URN} with {len(image_urls)} image(s): {preview!r}")
        return LinkedInResult('posted', 'dry run')

    print("Posting to LinkedIn...")
    assets = []
    try:
        for image_url in image_urls:
            assets.append(upload_linkedin_image(image_url))
    except LinkedInImageError as error:
        result = getattr(error, 'result', None)  # NB: not `or` - a failed LinkedInResult is falsy
        if result is None:
            result = LinkedInResult('failed', f"Not posting: {error}")
        print(f"Failed to post to LinkedIn: {result.message}")
        return result

    if len(assets) > 1:
        endpoint = f"{LINKEDIN_API_BASE_URL}/rest/posts"
        headers = _linkedin_headers(rest=True)
        payload = {
            "author": LINKEDIN_PERSON_URN,
            "commentary": text,
            "visibility": "PUBLIC",
            "distribution": {"feedDistribution": "MAIN_FEED", "targetEntities": [], "thirdPartyDistributionChannels": []},
            "lifecycleState": "PUBLISHED",
            "isReshareDisabledByAuthor": False,
            "content": {"multiImage": {"images": [{"id": asset, "altText": text[:120]} for asset in assets]}},
        }
    else:
        share_content = {"shareCommentary": {"text": text}, "shareMediaCategory": "NONE"}
        if assets:
            share_content["shareMediaCategory"] = "IMAGE"
            share_content["media"] = [{
                "status": "READY", "media": assets[0],
                "title": {"text": "Approved image"}, "description": {"text": text[:200]},
            }]
        endpoint = f"{LINKEDIN_API_BASE_URL}/v2/ugcPosts"
        headers = _linkedin_headers()
        payload = {
            "author": LINKEDIN_PERSON_URN,
            "lifecycleState": "PUBLISHED",
            "specificContent": {"com.linkedin.ugc.ShareContent": share_content},
            "visibility": {"com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC"},
        }

    try:
        response = requests.post(endpoint, headers=headers, json=payload, timeout=LINKEDIN_POST_TIMEOUT_SECONDS)
    except requests.RequestException as error:
        # No retry here on purpose: a timed-out POST may still have been accepted by LinkedIn and retrying
        # could double-post. The row stays Approved; the next run's attempt is rejected by LinkedIn as a
        # duplicate if the first one went through, which process_publishing records as published.
        print(f"Failed to post to LinkedIn (network error): {error}")
        return LinkedInResult('failed', f"network error: {error}")
    if response.status_code == 201:
        post_id = response.headers.get('x-restli-id', '')
        print(f"Successfully posted to LinkedIn! {post_id}".rstrip())
        return LinkedInResult('posted', http_status=201, post_id=post_id)
    result = classify_linkedin_failure(response)
    if result.outcome == 'duplicate':
        print(f"LinkedIn reports this exact post already exists ({result.post_id or result.message}); treating it as published.")
    else:
        print(f"Failed to post to LinkedIn: {result.message}")
    return result

# ==========================================
# 4. GOOGLE DOCS LOGGING
# ==========================================
def log_to_google_doc(docs_service, topic, text):
    """Appends the published post to the 'Posted' Google Doc."""
    if not GOOGLE_DOC_ID or docs_service is None:
        print("GOOGLE_DOC_ID not set (or Docs unavailable). Skipping logging to Google Docs.")
        return

    print(f"Logging post for '{topic}' to Google Doc...")
    try:
        now_str = publish_now().strftime("%Y-%m-%d %H:%M")
        
        # We append to the end of the document.
        # First, find the end of the document.
        doc = docs_service.documents().get(documentId=GOOGLE_DOC_ID).execute()
        content = doc.get('body').get('content')
        # The end index is the end index of the last element minus 1
        end_index = content[-1].get('endIndex') - 1 if content else 1
        
        # Define the text to insert
        text_to_insert = f"\n\n==========================================\nDate: {now_str}\nTopic: {topic}\n\n{text}\n"
        
        batch_requests = [
            {
                'insertText': {
                    'location': {
                        'index': end_index,
                    },
                    'text': text_to_insert
                }
            }
        ]
        
        docs_service.documents().batchUpdate(
            documentId=GOOGLE_DOC_ID, body={'requests': batch_requests}).execute()
        print("Successfully logged to Google Doc.")
    except Exception as e:
        print(f"Error logging to Google Doc: {e}")

# ==========================================
# MAIN WORKFLOW (DRAFT OR PUBLISH) — D1 via Worker
# ==========================================
def process_drafts(sheets_service, storage_bucket):
    """Generate drafts and upsert Cloudflare D1 via Worker; optionally mirror rows to the Draft sheet.

    Each topic is isolated: an LLM/Worker failure for one topic is reported and counted but does not stop the
    remaining topics, and drafts that did succeed are always mirrored. Returns the number of failed topics.
    """
    mirror = linkedin_d1.mirror_sheet_enabled()
    ensure_required_sheets(sheets_service, include_draft_post_tabs=mirror)
    topics = read_topics_with_ids(sheets_service)  # also backfills missing Topic Ids
    merged = linkedin_d1.worker_get_merged_rows()
    merged_by_key = {build_topic_key(r.get('topic', ''), r.get('date', '')): r for r in merged}

    new_mirror_rows = []
    target_found = False
    failures = 0
    seen_keys = set()
    try:
        for entry in topics:
            topic = entry['topic']
            date_str = entry['date']
            topic_id = entry['topic_id']
            row_index = entry['row_index']

            if not should_process_target(topic, date_str):
                continue

            target_found = True
            key = build_topic_key(topic, date_str)
            if key in seen_keys:
                print(f"Skipping duplicate Topics row for '{topic}' on '{date_str}' (already handled in this run).")
                continue
            seen_keys.add(key)
            existing = merged_by_key.get(key)
            if existing and linkedin_d1.merged_row_blocks_new_draft(existing):
                print(f"Skipping topic '{topic}' on '{date_str}' because it already has pipeline content in D1.")
                continue

            print(f"Drafting for topic: {topic}")
            drive_links = []
            try:
                variants, image_queries = research_and_generate(topic)
                drive_links = fetch_and_upload_images(
                    storage_bucket, topic, num_images=4, image_queries=image_queries
                )
                carry = existing if isinstance(existing, dict) else None
                payload = linkedin_d1.build_worker_sheet_row(
                    topic_row_index=row_index,
                    topic_id=topic_id,
                    topic=topic,
                    date=date_str,
                    status='Drafted',
                    variant1=variants.get('variant1', ''),
                    variant2=variants.get('variant2', ''),
                    variant3=variants.get('variant3', ''),
                    variant4=variants.get('variant4', ''),
                    image_link1=drive_links[0],
                    image_link2=drive_links[1],
                    image_link3=drive_links[2],
                    image_link4=drive_links[3],
                    carry_from=carry,
                )
                linkedin_d1.worker_pipeline_upsert(payload)
            except Exception as error:
                failures += 1
                print(f"ERROR: could not draft '{topic}' on '{date_str}': {error}")
                if any(drive_links):
                    # The draft was not saved, so these uploads would be orphaned (and re-uploaded on the retry).
                    delete_unused_gcs_images(storage_bucket, drive_links, [])
                continue
            print(f"Saved draft for '{topic}' to D1 via Worker.")

            if mirror:
                new_mirror_rows.append([
                    topic,
                    date_str,
                    'Drafted',
                    variants.get('variant1', ''),
                    variants.get('variant2', ''),
                    variants.get('variant3', ''),
                    variants.get('variant4', ''),
                    drive_links[0],
                    drive_links[1],
                    drive_links[2],
                    drive_links[3],
                    '',
                    '',
                    '',
                ])
    finally:
        # D1 already has these drafts; the Draft tab is a best-effort mirror and must not lag behind because a later topic failed.
        if mirror and new_mirror_rows:
            try:
                sheets_service.spreadsheets().values().append(
                    spreadsheetId=SHEET_ID,
                    range=f"{DRAFT_SHEET}!A:N",
                    valueInputOption='RAW',
                    insertDataOption='INSERT_ROWS',
                    body={'values': new_mirror_rows},
                ).execute()
                print("Mirrored new drafts to the Draft sheet.")
            except Exception as error:
                print(f"Warning: could not mirror new drafts to the Draft sheet: {error}")

    if (TARGET_TOPIC or TARGET_DATE) and not target_found:
        raise ValueError(f"Unable to find topic '{TARGET_TOPIC}' on '{TARGET_DATE}'.")
    if not topics:
        print('No topics found on the Topics sheet; nothing to draft.')
    return failures


def process_refinement(sheets_service, storage_bucket):
    mirror = linkedin_d1.mirror_sheet_enabled()
    ensure_required_sheets(sheets_service, include_draft_post_tabs=mirror)
    ensure_topic_ids_in_topics_sheet(sheets_service)

    if not REFINE_TOPIC or not REFINE_DATE:
        raise ValueError('REFINE_TOPIC and REFINE_DATE are required for refine mode.')

    merged = linkedin_d1.worker_get_merged_rows()
    refine_key = build_topic_key(REFINE_TOPIC, REFINE_DATE)
    match = None
    for r in merged:
        if build_topic_key(r.get('topic', ''), r.get('date', '')) == refine_key:
            match = r
            break

    if not match:
        raise ValueError(f"Unable to find pipeline row for topic '{REFINE_TOPIC}' on '{REFINE_DATE}' in D1.")

    topic = match.get('topic') or REFINE_TOPIC
    date_str = match.get('date') or REFINE_DATE
    topic_id = (match.get('topicId') or '').strip()
    topic_row_index = int(match.get('topicRowIndex') or match.get('rowIndex') or 0)
    if not topic_id or topic_row_index <= 0:
        entries = read_topics_with_ids(sheets_service)
        for e in entries:
            if build_topic_key(e['topic'], e['date']) == refine_key:
                topic_id = e['topic_id']
                topic_row_index = e['row_index']
                break
    if not topic_id:
        raise ValueError(f"Missing Topic Id for '{REFINE_TOPIC}' on '{REFINE_DATE}'.")

    print(f"Refining draft in D1 for topic '{topic}' dated '{date_str}'.")

    variants, image_queries = research_and_generate(
        topic, base_text=REFINE_BASE_TEXT, refinement_instructions=REFINE_INSTRUCTIONS
    )
    image_links = [
        match.get('imageLink1') or '',
        match.get('imageLink2') or '',
        match.get('imageLink3') or '',
        match.get('imageLink4') or '',
    ]

    if any(link.strip() for link in image_links):
        print(f"Reusing existing image links for '{topic}': {image_links}")
    else:
        print(f"No existing image links found for '{topic}'. Fetching a fresh set during refinement.")
        image_links = fetch_and_upload_images(
            storage_bucket, topic, num_images=4, image_queries=image_queries
        )

    payload = linkedin_d1.build_worker_sheet_row(
        topic_row_index=topic_row_index,
        topic_id=topic_id,
        topic=topic,
        date=date_str,
        status='Drafted',
        variant1=variants.get('variant1', ''),
        variant2=variants.get('variant2', ''),
        variant3=variants.get('variant3', ''),
        variant4=variants.get('variant4', ''),
        image_link1=image_links[0],
        image_link2=image_links[1],
        image_link3=image_links[2],
        image_link4=image_links[3],
        selected_text=match.get('selectedText') or '',
        selected_image_id=match.get('selectedImageId') or '',
        post_time=match.get('postTime') or '',
        carry_from=match,
    )
    linkedin_d1.worker_pipeline_upsert(payload)
    print(f"Saved refined variants for '{topic}' to D1.")

    if mirror:
        draft_idx = find_sheet_row_index_for_topic_date(sheets_service, DRAFT_SHEET, topic, date_str)
        updated_row = [
            topic,
            date_str,
            'Drafted',
            variants.get('variant1', ''),
            variants.get('variant2', ''),
            variants.get('variant3', ''),
            variants.get('variant4', ''),
            image_links[0],
            image_links[1],
            image_links[2],
            image_links[3],
            match.get('selectedText') or '',
            match.get('selectedImageId') or '',
            match.get('postTime') or '',
        ]
        if draft_idx:
            sheets_service.spreadsheets().values().update(
                spreadsheetId=SHEET_ID,
                range=f"{DRAFT_SHEET}!A{draft_idx}:N{draft_idx}",
                valueInputOption='RAW',
                body={'values': [updated_row]},
            ).execute()
            print(f"Mirrored refined draft to Draft sheet row {draft_idx}.")
        else:
            sheets_service.spreadsheets().values().append(
                spreadsheetId=SHEET_ID,
                range=f"{DRAFT_SHEET}!A:N",
                valueInputOption='RAW',
                insertDataOption='INSERT_ROWS',
                body={'values': [updated_row]},
            ).execute()
            print("Appended refined draft to Draft sheet (no existing row to update).")


def selected_image_urls_from_row(row):
    """Selected image URLs for a merged row (mirrors Worker parseRowImageUrls).

    ``selectedImageId`` historically holds the first selected image URL and
    ``selectedImageUrlsJson`` the full ordered list.
    """
    raw = (row.get('selectedImageUrlsJson') or '').strip()
    if raw:
        try:
            parsed = json.loads(raw)
        except ValueError:
            parsed = None
        if isinstance(parsed, list):
            urls = []
            for item in parsed:
                url = str(item or '').strip()
                if url and url not in urls:
                    urls.append(url)
            if urls:
                return urls
    single = (row.get('selectedImageId') or '').strip()
    return [single] if single else []


parse_selected_image_urls = selected_image_urls_from_row  # name used by the older bot API / its tests


def mark_published_in_d1(payload, attempts=3):
    """Persist Published status in D1 right after LinkedIn accepted the post. Returns True on success.

    This is the double-post guard: if it fails, the next hourly run would post the same text again,
    so it is retried with backoff and any final failure is reported loudly.
    """
    for attempt in range(1, attempts + 1):
        try:
            linkedin_d1.worker_pipeline_upsert(payload)
            return True
        except Exception as error:
            print(f"Attempt {attempt}/{attempts} to mark '{payload.get('topic')}' Published in D1 failed: {error}")
            if attempt < attempts:
                time.sleep(linkedin_d1.backoff_delay(attempt) * 2)
    return False


def process_publishing(sheets_service, docs_service, storage_bucket):
    """Publish from D1-backed merged rows; optionally mirror Draft/Post sheet updates.

    Returns the number of failed rows (post failures, malformed Post Time, unresolved ids, ...).
    The caller exits non-zero when this is > 0.

    Order of operations per row is chosen so a post can never be repeated:
      1. resolve every id/index that is needed (nothing can fail after the post for that reason),
      2. post to LinkedIn,
      3. mark Published in D1 immediately (retried),
      4. only then do best-effort extras (Google Doc log, GCS cleanup, sheet mirroring).
    """
    failures = 0
    mirror = linkedin_d1.mirror_sheet_enabled() and sheets_service is not None
    post_by_key = {}
    if sheets_service is not None:
        try:
            ensure_required_sheets(sheets_service, include_draft_post_tabs=mirror)
            ensure_topic_ids_in_topics_sheet(sheets_service)
            if mirror:
                [post_rows] = batch_get_sheet_rows(sheets_service, [(POST_SHEET, 14)])
                post_by_key = build_existing_row_map(post_rows, 14)
        except Exception as err:
            # D1 is the source of truth and Sheets only a mirror: a Sheets outage must not stop publishing.
            print(f"Warning: Google Sheets is unavailable ({err}); publishing from D1 without the sheet mirror.")
            sheets_service = None
            mirror = False
            post_by_key = {}

    merged = linkedin_d1.worker_get_merged_rows()
    if not merged:
        print('No pipeline rows in D1; nothing to publish.')

    now = publish_now()
    draft_updates = []
    post_appends = []
    post_updates = []
    target_found = False

    for row in merged:
        topic = (row.get('topic') or '').strip()
        date_str = (row.get('date') or '').strip()
        if not topic:
            continue

        if not should_process_target(topic, date_str):
            continue

        target_found = True
        status = (row.get('status') or '').strip()
        status_l = status.lower()
        selected_text = (row.get('selectedText') or '').strip()
        post_time_str = (row.get('postTime') or '').strip()
        topic_id = (row.get('topicId') or '').strip()
        key = build_topic_key(topic, date_str)

        existing_post = post_by_key.get(key) if mirror else None
        existing_post_status = existing_post['row'][2].lower() if existing_post else ''

        if existing_post_status == 'published':
            if mirror:
                d_idx = find_sheet_row_index_for_topic_date(sheets_service, DRAFT_SHEET, topic, date_str)
                if d_idx:
                    draft_updates.append({
                        'range': f"{DRAFT_SHEET}!C{d_idx}",
                        'values': [['Published']],
                    })
            if status_l != 'published':
                # The Post tab says this was already posted but D1 still has it Approved (a previous run posted and then
                # could not write D1). Never post it again; repair D1 instead so dashboard and worker agree.
                print(f"'{topic}' is already Published on the Post tab but {status or 'blank'} in D1; repairing D1 instead of posting again.")
                try:
                    tid_fix = topic_id or topic_id_for_topic_date(sheets_service, topic, date_str)
                    idx_fix = resolve_topic_row_index_from_merge(sheets_service, row, key)
                    if not tid_fix or idx_fix <= 0:
                        raise ValueError('cannot resolve topic id / row index')
                    fix_row = linkedin_d1.merged_dict_to_sheet_row_14(row)
                    fix_row[2] = 'Published'
                    fix_at = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).strftime('%Y-%m-%dT%H:%M:%SZ')
                    fix_payload = linkedin_d1.upsert_row_after_publish({**row, 'topicId': tid_fix}, fix_row, idx_fix, fix_at)
                    if not mark_published_in_d1(fix_payload):
                        raise RuntimeError('D1 upsert kept failing')
                except Exception as err:
                    failures += 1
                    print(f"ERROR: could not repair D1 for '{topic}': {err}")
            continue

        if status_l == 'published':
            continue

        if status_l == 'blocked':
            print(f"Skipping blocked row: {topic}")
            continue

        if status_l != 'approved' or not selected_text:
            continue

        try:
            timing = decide_publish_timing(now, post_time_str)
        except ValueError:
            print(f"ERROR: malformed Post Time '{post_time_str}' for '{topic}' on '{date_str}' (expected YYYY-MM-DD HH:MM). Row skipped.")
            failures += 1
            continue

        if timing.should_schedule_with_worker and timing.scheduled_time is not None:
            try:
                tid = topic_id or (topic_id_for_topic_date(sheets_service, topic, date_str) if sheets_service else '')
                if is_dry_run():
                    print(f"[DRY_RUN] would schedule Cloudflare minute-level publish for '{topic}' at {post_time_str}.")
                else:
                    armed = schedule_linkedin_publish_with_worker(
                        WORKER_URL,
                        WORKER_SCHEDULER_SECRET,
                        topic,
                        date_str,
                        post_time_str,
                        topic_id=tid or None,
                        time_zone=timing.time_zone,
                    ) or {}
                    when = f"{post_time_str} {timing.time_zone}" if timing.time_zone else post_time_str
                    at_utc = armed.get('scheduledAtUtc')
                    print(f"Scheduled Cloudflare minute-level publish for topic '{topic}' at {when}" + (f" (= {at_utc})." if at_utc else "."))
                    if at_utc and timing.scheduled_at_utc is not None:
                        try:
                            worker_instant = datetime.datetime.fromisoformat(str(at_utc).replace('Z', '+00:00'))
                        except ValueError:
                            worker_instant = None
                        if worker_instant is not None and worker_instant != timing.scheduled_at_utc:
                            print(
                                f"WARNING: the Worker armed '{topic}' for {at_utc} but the bot resolves {when} to "
                                f"{timing.scheduled_at_utc.isoformat()}; the alarm skips rows whose instant differs, "
                                "so the hourly run stays the safety net."
                            )
                    elif timing.time_zone and timing.time_zone != 'UTC' and not at_utc:
                        print(
                            f"WARNING: the Worker did not echo scheduledAtUtc for '{topic}'; it may predate the timeZone contract "
                            "and have read the time as UTC. Deploy the current Worker."
                        )
            except Exception as err:
                print(f"ERROR: could not schedule '{topic}': {err}")
                failures += 1
            continue

        if not timing.should_publish_now:
            print(f"Not due yet: '{topic}' at {post_time_str} (now {now.strftime('%Y-%m-%d %H:%M %Z')}).")
            if timing.note:
                print(f"  Note: {timing.note}.")
            continue

        # --- 1. resolve everything needed after the post, BEFORE posting ---
        try:
            tid_final = topic_id or (topic_id_for_topic_date(sheets_service, topic, date_str) if sheets_service else '')
            if not tid_final:
                raise ValueError(f"Missing topicId for '{topic}' on '{date_str}'.")
            topic_row_index = resolve_topic_row_index_from_merge(sheets_service, row, key) if sheets_service else int(
                row.get('topicRowIndex') or row.get('rowIndex') or 0
            )
            if topic_row_index <= 0:
                raise ValueError(f"Unable to resolve Topics row index for '{topic}' on '{date_str}'.")
        except Exception as err:
            print(f"ERROR: not posting '{topic}': {err}")
            failures += 1
            continue

        selected_urls = selected_image_urls_from_row(row)

        # --- 1b. alarm/hourly-run idempotency ---
        # A slot that is not on a UTC hour boundary may have a Worker alarm armed for it (by an earlier run). That alarm
        # claims the row ('Publishing') before posting, so just before posting ourselves re-read the row: if the alarm got
        # there first, step aside instead of posting a second time.
        if timing.scheduled_at_utc is not None and (timing.scheduled_at_utc.minute or timing.scheduled_at_utc.second):
            try:
                fresh = next((r for r in linkedin_d1.worker_get_merged_rows() if (r.get('topicId') or '').strip() == tid_final), None)
            except Exception as err:
                print(f"ERROR: not posting '{topic}': could not re-check its status first ({err}); the next run retries.")
                failures += 1
                continue
            fresh_status = ((fresh or {}).get('status') or '').strip().lower()
            if fresh is None or fresh_status != 'approved':
                print(f"'{topic}' is now {fresh_status or 'gone'} in D1 (the Worker alarm got there first); not posting it again.")
                continue

        # --- 2. post ---
        print(f"Time to post topic: {topic}")
        li_result = post_to_linkedin(selected_text, selected_urls)
        if isinstance(li_result, bool):  # tolerate the legacy bool-returning API (e.g. a patched post_to_linkedin)
            li_result = LinkedInResult('posted' if li_result else 'failed', '' if li_result else 'post_to_linkedin returned False')
        if not li_result.published:
            failures += 1
            print(f"ERROR: '{topic}' was not posted and stays Approved: {li_result.message}")
            if li_result.abort_run:
                print("Stopping this run: remaining due rows would fail the same way.")
                break
            continue

        # --- 3. mark Published in D1 right away ---
        row_list = linkedin_d1.merged_dict_to_sheet_row_14(row)
        published_row = row_list[:]
        published_row[2] = 'Published'
        pub_at = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).strftime('%Y-%m-%dT%H:%M:%SZ')
        base_for_publish = {**row, 'topicId': tid_final}
        upsert_payload = linkedin_d1.upsert_row_after_publish(base_for_publish, published_row, topic_row_index, pub_at)
        if mark_published_in_d1(upsert_payload):
            print(f"Marked '{topic}' as Published in D1.")
        else:
            failures += 1
            print(
                f"CRITICAL: '{topic}' WAS POSTED to LinkedIn but D1 could not be updated. "
                "Mark it Published manually (dashboard) or the next run will post it again."
            )

        # --- 4. best-effort extras; never raise past this point ---
        if li_result.outcome == 'posted':  # a 'duplicate' was posted (and logged) by an earlier run
            try:
                log_to_google_doc(docs_service, topic, selected_text)
            except Exception as err:
                print(f"Warning: Google Doc logging failed for '{topic}': {err}")

        try:
            image_urls = [row.get(f'imageLink{i}') or '' for i in range(1, 5)]
            deleted_urls = delete_unused_gcs_images(storage_bucket, image_urls, selected_urls)
            if deleted_urls:
                published_row = clear_deleted_image_slots(published_row, deleted_urls)
                cleaned_payload = linkedin_d1.upsert_row_after_publish(
                    base_for_publish, published_row, topic_row_index, pub_at
                )
                try:
                    linkedin_d1.worker_pipeline_upsert(cleaned_payload)
                except Exception as err:
                    print(f"Warning: could not clear deleted image links in D1 for '{topic}': {err}")
        except Exception as err:
            print(f"Warning: GCS cleanup failed for '{topic}': {err}")

        if mirror:
            try:
                d_idx = find_sheet_row_index_for_topic_date(sheets_service, DRAFT_SHEET, topic, date_str)
                if d_idx:
                    draft_updates.append({
                        'range': f"{DRAFT_SHEET}!A{d_idx}:N{d_idx}",
                        'values': [published_row],
                    })
                if key in post_by_key:
                    pri = post_by_key[key]['row_index']
                    post_updates.append({
                        'range': f"{POST_SHEET}!A{pri}:N{pri}",
                        'values': [published_row],
                    })
                else:
                    post_appends.append(published_row)
            except Exception as err:
                print(f"Warning: sheet mirroring lookup failed for '{topic}': {err}")

    if (TARGET_TOPIC or TARGET_DATE) and not target_found:
        raise ValueError(f"Unable to find draft row for topic '{TARGET_TOPIC}' on '{TARGET_DATE}'.")

    if mirror:
        # Mirroring is best-effort: D1 already holds the truth.
        try:
            if draft_updates:
                sheets_service.spreadsheets().values().batchUpdate(
                    spreadsheetId=SHEET_ID,
                    body={'valueInputOption': 'RAW', 'data': draft_updates},
                ).execute()

            if post_updates:
                sheets_service.spreadsheets().values().batchUpdate(
                    spreadsheetId=SHEET_ID,
                    body={'valueInputOption': 'RAW', 'data': post_updates},
                ).execute()

            if post_appends:
                sheets_service.spreadsheets().values().append(
                    spreadsheetId=SHEET_ID,
                    range=f"{POST_SHEET}!A:N",
                    valueInputOption='RAW',
                    insertDataOption='INSERT_ROWS',
                    body={'values': post_appends},
                ).execute()

            if draft_updates or post_updates or post_appends:
                print("Mirrored published posts to Draft/Post sheets.")
        except Exception as err:
            print(f"Warning: mirroring published posts to Google Sheets failed: {err}")

    return failures


def describe_unexpected_error(error):
    """One-line, actionable description of an unexpected exception (Google API errors get setup hints)."""
    status = getattr(getattr(error, 'resp', None), 'status', None)
    base = f"{type(error).__name__}: {error}"
    if status in (401, 403):
        email = ''
        try:
            email = (load_service_account_info().get('client_email') or '')
        except Exception:
            pass
        who = f" '{email}'" if email else ''
        return (
            f"{base}\nGoogle rejected the request (HTTP {status}). Share the spreadsheet/doc with the service account{who} "
            "as an Editor and make sure the Sheets and Docs APIs are enabled for its project."
        )
    if status == 404:
        return f"{base}\nGoogle could not find the resource. Check GOOGLE_SHEET_ID / GOOGLE_DOC_ID."
    return base


def main(argv=None):
    argv = sys.argv if argv is None else argv
    action = argv[1] if len(argv) > 1 else 'draft'
    validate_environment(action)

    try:
        sheets_service, docs_service, storage_bucket = get_google_services()
    except Exception as error:
        if is_dry_run():
            print(f"[DRY_RUN] Google services unavailable ({error}); continuing without Sheets/Docs/GCS.")
            sheets_service = docs_service = storage_bucket = None
        else:
            print(f"Unable to initialise Google services: {error}")
            return 1

    if sheets_service is None and not is_dry_run():
        return 1
    if sheets_service is None and action != 'publish':
        print('[DRY_RUN] draft needs Google Sheets for the Topics list; nothing to do offline.')
        return 0

    try:
        if action == 'draft':
            if DRAFT_MODE == 'refine':
                process_refinement(sheets_service, storage_bucket)
                return 0
            draft_failures = process_drafts(sheets_service, storage_bucket)
            if draft_failures:
                print(f"{draft_failures} topic(s) could not be drafted; exiting with status 1.")
                return 1
            return 0
        failures = process_publishing(sheets_service, docs_service, storage_bucket)
    except (ValueError, RuntimeError) as error:
        print(f"ERROR: {error}")
        return 1
    except Exception as error:  # e.g. googleapiclient HttpError: keep CI logs readable instead of a bare traceback
        print(f"ERROR: {describe_unexpected_error(error)}")
        traceback.print_exc()
        return 1

    if failures:
        print(f"{failures} publish step(s) failed; exiting with status 1.")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
