"""One in-memory 'world' with local HTTP fakes for every upstream linkedin_bot.py talks to.

Each service listens on its own 127.0.0.1 port (so base-URL env overrides look exactly like production
configuration) but they all share state in ``FakeWorld``:

* Google Sheets v4 (values get/batchGet/update/batchUpdate/append + spreadsheet get/batchUpdate)
* Google Docs v1 (documents get + batchUpdate insertText)
* Google OAuth token endpoint (service-account JWT exchange)
* Google Cloud Storage JSON API (multipart upload, ACL, delete) used by google-cloud-storage
* a tiny image host (what SerpApi 'original' URLs point at)
* SerpApi (/search.json for engine=google and engine=google_images)
* LinkedIn REST (POST /v2/ugcPosts) incl. LinkedIn's 422 duplicate-content rejection
* the Cloudflare Worker /internal/* routes backed by an in-memory D1 table (merged-rows,
  pipeline-upsert, github-automation-*, schedule-linkedin-publish)

Faults are injected per service with ``world.fault(service, ...)``.
"""
from __future__ import annotations

import datetime as dt
import json
import re
import threading
import time
import uuid
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable
from urllib.parse import parse_qs, unquote, urlparse
from zoneinfo import ZoneInfo

SERVICES = ('sheets', 'docs', 'token', 'gcs', 'img', 'serpapi', 'linkedin', 'worker')

# 1x1 transparent PNG
PNG_BYTES = bytes.fromhex(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082'
)


@dataclass
class Resp:
    status: int = 200
    body: Any = None  # dict/list -> JSON; bytes/str -> raw
    headers: dict[str, str] = field(default_factory=dict)
    delay: float = 0.0


@dataclass
class Request:
    service: str
    method: str
    path: str
    query: dict[str, list[str]]
    headers: dict[str, str]
    raw: bytes

    def json(self) -> Any:
        return json.loads(self.raw.decode('utf-8') or 'null')


@dataclass
class _Fault:
    service: str
    resp: Resp
    method: str | None
    path_contains: str | None
    times: int | None  # None = forever
    where: Callable[[Request], bool] | None = None
    passthrough: bool = False  # run the real handler first (side effects happen), then answer slowly/with ``resp``

    def matches(self, req: Request) -> bool:
        if req.service != self.service:
            return False
        if self.method and req.method != self.method:
            return False
        if self.path_contains and self.path_contains not in req.path:
            return False
        if self.where and not self.where(req):
            return False
        return True


def col_to_index(col: str) -> int:
    n = 0
    for ch in col:
        n = n * 26 + (ord(ch) - 64)
    return n - 1


_A1 = re.compile(r"^(?:'?(?P<sheet>[^'!]+)'?!)?(?P<c1>[A-Z]+)(?P<r1>\d+)?(?::(?P<c2>[A-Z]+)(?P<r2>\d+)?)?$")


def parse_a1(rng: str) -> tuple[str | None, int, int | None, int, int | None]:
    """-> (sheet, first_row_1based, last_row_or_None, first_col_0based, last_col_or_None)."""
    m = _A1.match(rng)
    if not m:
        raise ValueError(f'bad A1 range {rng!r}')
    c1 = col_to_index(m.group('c1'))
    c2 = col_to_index(m.group('c2')) if m.group('c2') else (c1 if m.group('r1') and not m.group('r2') and ':' not in rng else None)
    r1 = int(m.group('r1')) if m.group('r1') else 1
    r2 = int(m.group('r2')) if m.group('r2') else None
    if ':' not in rng:
        r2 = r1
        c2 = c1
    return m.group('sheet'), r1, r2, c1, c2


class _Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    world: 'FakeWorld'
    service: str

    def log_message(self, *args: Any) -> None:  # silence
        pass

    def _serve(self) -> None:
        length = int(self.headers.get('Content-Length') or 0)
        raw = self.rfile.read(length) if length else b''
        parsed = urlparse(self.path)
        req = Request(
            service=self.service,
            method=self.command,
            path=unquote(parsed.path),
            query=parse_qs(parsed.query, keep_blank_values=True),
            headers={k.lower(): v for k, v in self.headers.items()},
            raw=raw,
        )
        try:
            resp = self.world.dispatch(req)
        except Exception as exc:  # a bug in the fake must be loud
            resp = Resp(500, {'error': {'message': f'fake server crashed: {exc!r}'}})
            self.world.crashes.append(repr(exc))
        if resp.delay:
            time.sleep(resp.delay)
        body = resp.body
        headers = dict(resp.headers)
        if isinstance(body, (dict, list)):
            payload = json.dumps(body).encode('utf-8')
            headers.setdefault('Content-Type', 'application/json')
        elif isinstance(body, str):
            payload = body.encode('utf-8')
            headers.setdefault('Content-Type', 'text/plain')
        elif body is None:
            payload = b''
        else:
            payload = body
        try:
            self.send_response(resp.status)
            for k, v in headers.items():
                self.send_header(k, v)
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            if self.command != 'HEAD':
                self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError):
            pass  # client gave up (timeout tests)

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = _serve


class _QuietServer(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request: Any, client_address: Any) -> None:  # clients that time out on purpose reset the socket
        pass


class FakeWorld:
    SECRET = 'test-scheduler-secret'
    LINKEDIN_TOKEN = 'li-test-token'
    SERPAPI_KEY = 'serp-test-key'
    SPREADSHEET_ID = 'sheet-test-id'
    DOC_ID = 'doc-test-id'
    BUCKET = 'test-bucket'

    def __init__(self) -> None:
        self._servers: dict[str, _QuietServer] = {}
        self.ports: dict[str, int] = {}
        self.lock = threading.RLock()
        self.crashes: list[str] = []
        self.requests: list[Request] = []
        self._faults: list[_Fault] = []

        # Google Sheets: title -> list of rows (row 1 = header)
        self.sheet_tabs: dict[str, list[list[str]]] = {}
        # Docs
        self.doc_text = '\n'
        # GCS: object name -> (bytes, content_type)
        self.gcs_objects: dict[str, tuple[bytes, str]] = {}
        self.gcs_uniform_bucket_access = True  # ACL calls get 400 like real uniform-access buckets
        # LinkedIn
        self.linkedin_posts: list[dict[str, Any]] = []
        self.linkedin_reject_duplicates = True
        self.linkedin_assets: dict[str, bytes] = {}  # asset urn -> uploaded bytes
        # Worker / D1: topicId -> SheetRow dict (insertion ordered)
        self.d1_rows: dict[str, dict[str, Any]] = {}
        self.worker_schedules: list[dict[str, Any]] = []
        self.worker_variant_requests: list[dict[str, Any]] = []
        self.llm_response: Callable[[dict[str, Any]], Resp] = self._default_llm
        self.serpapi_response: Callable[[Request], Resp] = self._default_serpapi
        # image bytes by path name; default: tiny PNG
        self.images: dict[str, tuple[bytes, str]] = {}

    # ---- lifecycle -------------------------------------------------------------------------
    def start(self) -> 'FakeWorld':
        for name in SERVICES:
            handler = type(f'H_{name}', (_Handler,), {'world': self, 'service': name})
            srv = _QuietServer(('127.0.0.1', 0), handler)
            self._servers[name] = srv
            self.ports[name] = srv.server_address[1]
            threading.Thread(target=srv.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()
        return self

    def stop(self) -> None:
        for srv in self._servers.values():
            srv.shutdown()
            srv.server_close()

    def url(self, service: str) -> str:
        return f'http://127.0.0.1:{self.ports[service]}'

    # ---- configuration helpers -------------------------------------------------------------
    def fault(
        self,
        service: str,
        status: int = 500,
        body: Any = None,
        *,
        method: str | None = None,
        path_contains: str | None = None,
        times: int | None = 1,
        headers: dict[str, str] | None = None,
        delay: float = 0.0,
        where: Callable[[Request], bool] | None = None,
        passthrough: bool = False,
    ) -> None:
        """Make the next ``times`` matching requests fail.

        ``passthrough=True`` models 'the upstream did the work but the client never saw the answer' (timeouts):
        the real handler runs (so e.g. the LinkedIn post IS recorded) and only then the reply is delayed by ``delay``.
        """
        self._faults.append(
            _Fault(service, Resp(status, body if body is not None else {'error': {'message': f'injected {status}'}}, headers or {}, delay),
                   method, path_contains, times, where, passthrough)
        )

    def clear_faults(self) -> None:
        self._faults.clear()

    def calls(self, service: str, method: str | None = None, path_contains: str | None = None) -> list[Request]:
        with self.lock:
            return [
                r for r in self.requests
                if r.service == service and (method is None or r.method == method) and (path_contains is None or path_contains in r.path)
            ]

    def set_tab(self, title: str, rows: list[list[str]]) -> None:
        self.sheet_tabs[title] = [list(r) for r in rows]

    def tab_rows(self, title: str) -> list[list[str]]:
        return self.sheet_tabs.get(title, [])

    def seed_topics(self, topics: list[tuple[str, str] | tuple[str, str, str]]) -> None:
        rows = [['Topic', 'Date', 'Topic Id']] + [list(t) for t in topics]
        self.set_tab('Topics', rows)

    def seed_d1_row(self, **fields: Any) -> dict[str, Any]:
        row = {
            'rowIndex': 2, 'sourceSheet': 'Draft', 'topicRowIndex': 2, 'topicId': f'tid-{uuid.uuid4().hex[:6]}',
            'topic': 'Topic', 'date': '2026-06-15', 'status': 'Approved',
            'variant1': 'v1', 'variant2': 'v2', 'variant3': 'v3', 'variant4': 'v4',
            'imageLink1': '', 'imageLink2': '', 'imageLink3': '', 'imageLink4': '',
            'selectedText': 'Hello LinkedIn', 'selectedImageId': '', 'postTime': '',
            'emailTo': '', 'emailCc': '', 'emailBcc': '', 'emailSubject': '',
            'topicGenerationRules': '', 'generationTemplateId': '', 'selectedImageUrlsJson': '', 'publishedAt': None,
        }
        row.update(fields)
        self.d1_rows[row['topicId']] = row
        return row

    def env(self, **extra: str) -> dict[str, str]:
        """Env vars that point linkedin_bot.py at this world (same names a deployment would set)."""
        from . import creds

        env = {
            'GOOGLE_SHEET_ID': self.SPREADSHEET_ID,
            'GOOGLE_DOC_ID': self.DOC_ID,
            'GOOGLE_CLOUD_STORAGE_BUCKET': self.BUCKET,
            'GOOGLE_CREDENTIALS_JSON': creds.service_account_json(self.url('token') + '/token'),
            'GOOGLE_SHEETS_API_ENDPOINT': self.url('sheets') + '/',
            'GOOGLE_DOCS_API_ENDPOINT': self.url('docs') + '/',
            'STORAGE_EMULATOR_HOST': self.url('gcs'),
            'GCS_PUBLIC_BASE_URL': self.url('gcs') + '/public',
            'SERPAPI_API_KEY': self.SERPAPI_KEY,
            'SERPAPI_BASE_URL': self.url('serpapi') + '/search.json',
            'LINKEDIN_ACCESS_TOKEN': self.LINKEDIN_TOKEN,
            'LINKEDIN_PERSON_URN': 'urn:li:person:fake123',
            'LINKEDIN_API_BASE_URL': self.url('linkedin'),
            'VITE_WORKER_URL': self.url('worker'),
            'WORKER_SCHEDULER_SECRET': self.SECRET,
            'WORKER_RETRY_BACKOFF_SECONDS': '0',
            'PUBLISH_TIMEZONE': 'UTC',
            'NO_PROXY': '127.0.0.1,localhost',
            'no_proxy': '127.0.0.1,localhost',
        }
        env.update(extra)
        return env

    # ---- dispatch --------------------------------------------------------------------------
    def dispatch(self, req: Request) -> Resp:
        with self.lock:
            self.requests.append(req)
            for fault in list(self._faults):
                if fault.matches(req):
                    if fault.times is not None:
                        fault.times -= 1
                        if fault.times <= 0:
                            self._faults.remove(fault)
                    if fault.passthrough:
                        real = getattr(self, f'_svc_{req.service}')(req)
                        real.delay = fault.resp.delay
                        return real
                    return fault.resp
            return getattr(self, f'_svc_{req.service}')(req)

    # ---- token -----------------------------------------------------------------------------
    def _svc_token(self, req: Request) -> Resp:
        return Resp(200, {'access_token': 'ya29.fake', 'expires_in': 3600, 'token_type': 'Bearer'})

    # ---- Sheets ----------------------------------------------------------------------------
    @staticmethod
    def _gerr(status: int, message: str) -> Resp:
        return Resp(status, {'error': {'code': status, 'message': message, 'status': 'ERROR'}})

    def _read_range(self, rng: str) -> list[list[str]]:
        sheet, r1, r2, c1, c2 = parse_a1(rng)
        if sheet not in self.sheet_tabs:
            raise KeyError(f'Unable to parse range: {rng}')
        rows = self.sheet_tabs[sheet]
        last = r2 if r2 is not None else len(rows)
        out: list[list[str]] = []
        for r in range(r1, min(last, len(rows)) + 1):
            row = rows[r - 1]
            cells = row[c1:(c2 + 1) if c2 is not None else None]
            while cells and cells[-1] == '':
                cells = cells[:-1]
            out.append(cells)
        while out and not out[-1]:
            out.pop()
        return out

    def _write_values(self, rng: str, values: list[list[Any]]) -> int:
        sheet, r1, _r2, c1, _c2 = parse_a1(rng)
        if sheet not in self.sheet_tabs:
            raise KeyError(f'Unable to parse range: {rng}')
        rows = self.sheet_tabs[sheet]
        count = 0
        for dr, vals in enumerate(values):
            ri = r1 - 1 + dr
            while len(rows) <= ri:
                rows.append([])
            row = rows[ri]
            for dc, v in enumerate(vals):
                ci = c1 + dc
                while len(row) <= ci:
                    row.append('')
                row[ci] = '' if v is None else str(v)
                count += 1
        return count

    def _svc_sheets(self, req: Request) -> Resp:
        m = re.match(r'^/v4/spreadsheets/([^/:]+)(.*)$', req.path)
        if not m:
            return self._gerr(404, 'not found')
        sid, rest = m.group(1), m.group(2)
        if sid != self.SPREADSHEET_ID:
            return self._gerr(404, f'Requested entity was not found. ({sid})')
        if rest == '' and req.method == 'GET':
            return Resp(200, {'spreadsheetId': sid, 'sheets': [{'properties': {'title': t, 'sheetId': i}} for i, t in enumerate(self.sheet_tabs)]})
        if rest == ':batchUpdate' and req.method == 'POST':
            replies = []
            for r in req.json().get('requests', []):
                title = r['addSheet']['properties']['title']
                if title in self.sheet_tabs:
                    return self._gerr(400, f'A sheet with the name "{title}" already exists.')
                self.sheet_tabs[title] = []
                replies.append({'addSheet': {'properties': {'title': title}}})
            return Resp(200, {'spreadsheetId': sid, 'replies': replies})
        if rest == '/values:batchGet' and req.method == 'GET':
            vrs = []
            for rng in req.query.get('ranges', []):
                try:
                    vals = self._read_range(rng)
                except KeyError as e:
                    return self._gerr(400, str(e.args[0]))
                vr: dict[str, Any] = {'range': rng, 'majorDimension': 'ROWS'}
                if vals:
                    vr['values'] = vals
                vrs.append(vr)
            return Resp(200, {'spreadsheetId': sid, 'valueRanges': vrs})
        if rest == '/values:batchUpdate' and req.method == 'POST':
            body = req.json()
            total = 0
            for d in body.get('data', []):
                try:
                    total += self._write_values(d['range'], d['values'])
                except KeyError as e:
                    return self._gerr(400, str(e.args[0]))
            return Resp(200, {'spreadsheetId': sid, 'totalUpdatedCells': total})
        m2 = re.match(r'^/values/(.+?)(:append)?$', rest)
        if m2:
            rng, is_append = m2.group(1), bool(m2.group(2))
            if req.method == 'GET' and not is_append:
                try:
                    vals = self._read_range(rng)
                except KeyError as e:
                    return self._gerr(400, str(e.args[0]))
                out: dict[str, Any] = {'range': rng, 'majorDimension': 'ROWS'}
                if vals:
                    out['values'] = vals
                return Resp(200, out)
            if req.method == 'PUT':
                try:
                    n = self._write_values(rng, req.json().get('values', []))
                except KeyError as e:
                    return self._gerr(400, str(e.args[0]))
                return Resp(200, {'spreadsheetId': sid, 'updatedCells': n})
            if req.method == 'POST' and is_append:
                sheet = parse_a1(rng)[0]
                if sheet not in self.sheet_tabs:
                    return self._gerr(400, f'Unable to parse range: {rng}')
                rows = self.sheet_tabs[sheet]
                while rows and not any(c != '' for c in rows[-1]):
                    rows.pop()
                for vals in req.json().get('values', []):
                    rows.append([('' if v is None else str(v)) for v in vals])
                return Resp(200, {'spreadsheetId': sid, 'updates': {'updatedRows': len(req.json().get('values', []))}})
        return self._gerr(404, f'unhandled sheets route {req.method} {req.path}')

    # ---- Docs ------------------------------------------------------------------------------
    def _svc_docs(self, req: Request) -> Resp:
        m = re.match(r'^/v1/documents/([^/:]+)(:batchUpdate)?$', req.path)
        if not m:
            return self._gerr(404, 'not found')
        if m.group(1) != self.DOC_ID:
            return self._gerr(404, 'Requested entity was not found.')
        if req.method == 'GET':
            end = len(self.doc_text) + 1
            return Resp(200, {'documentId': m.group(1), 'body': {'content': [
                {'endIndex': 1, 'sectionBreak': {}},
                {'startIndex': 1, 'endIndex': end, 'paragraph': {'elements': [{'textRun': {'content': self.doc_text}}]}},
            ]}})
        if req.method == 'POST' and m.group(2):
            for r in req.json().get('requests', []):
                ins = r['insertText']
                idx = int(ins['location']['index'])
                if idx < 1 or idx > len(self.doc_text):
                    return self._gerr(400, f'Invalid requests[0].insertText: Index {idx} must be less than the end index of the referenced segment.')
                self.doc_text = self.doc_text[:idx - 1] + ins['text'] + self.doc_text[idx - 1:]
            return Resp(200, {'documentId': m.group(1), 'replies': [{}]})
        return self._gerr(404, 'unhandled docs route')

    # ---- GCS -------------------------------------------------------------------------------
    def _svc_gcs(self, req: Request) -> Resp:
        path = req.path
        m = re.match(r'^/upload/storage/v1/b/([^/]+)/o$', path)
        if m and req.method == 'POST':
            ctype = req.headers.get('content-type', '')
            bm = re.search(r'boundary="?([^";]+)"?', ctype)
            if 'multipart' in ctype and bm:
                boundary = ('--' + bm.group(1)).encode()
                parts = req.raw.split(boundary)
                parts = [p for p in parts if p.strip(b'\r\n-')]
                meta_part, data_part = parts[0], parts[1]
                meta = json.loads(meta_part.split(b'\r\n\r\n', 1)[1].decode())
                header, content = data_part.split(b'\r\n\r\n', 1)
                content = content[:-2] if content.endswith(b'\r\n') else content
                ct_match = re.search(rb'(?i)content-type:\s*([^\r\n]+)', header)
                name = meta['name']
            else:  # media upload
                name = req.query.get('name', [''])[0]
                content = req.raw
                ct_match = None
            ct = ct_match.group(1).decode() if ct_match else req.headers.get('content-type', 'application/octet-stream')
            self.gcs_objects[name] = (content, ct)
            return Resp(200, {'kind': 'storage#object', 'bucket': m.group(1), 'name': name, 'size': str(len(content)), 'contentType': ct})
        m = re.match(r'^/storage/v1/b/([^/]+)/o/(.+?)(/acl.*)?$', path)
        if m:
            bucket, name, acl = m.group(1), m.group(2), m.group(3)
            if acl or (req.method == 'PATCH'):
                if self.gcs_uniform_bucket_access:
                    return self._gerr(400, 'Cannot get legacy ACL for an object when uniform bucket-level access is enabled.')
                if name not in self.gcs_objects:
                    return self._gerr(404, 'No such object')
                return Resp(200, {'items': [], 'kind': 'storage#object', 'name': name})
            if req.method == 'DELETE':
                if name not in self.gcs_objects:
                    return self._gerr(404, f'No such object: {bucket}/{name}')
                del self.gcs_objects[name]
                return Resp(204, None)
            if req.method == 'GET':
                if name not in self.gcs_objects:
                    return self._gerr(404, f'No such object: {bucket}/{name}')
                return Resp(200, {'name': name, 'bucket': bucket})
        m = re.match(r'^/public/([^/]+)/(.+)$', path)
        if m and req.method == 'GET':
            obj = self.gcs_objects.get(m.group(2))
            if not obj:
                return Resp(404, 'NoSuchKey')
            return Resp(200, obj[0], {'Content-Type': obj[1]})
        return self._gerr(404, f'unhandled gcs route {req.method} {path}')

    # ---- images ----------------------------------------------------------------------------
    def _svc_img(self, req: Request) -> Resp:
        name = req.path.lstrip('/')
        if name.startswith('missing'):
            return Resp(404, 'not found')
        if name.startswith('notimage'):
            return Resp(200, '<html>hi</html>', {'Content-Type': 'text/html; charset=utf-8'})
        if name.startswith('huge'):
            return Resp(200, b'0' * (11 * 1024 * 1024), {'Content-Type': 'image/jpeg'})
        data, ctype = self.images.get(name, (PNG_BYTES, 'image/png'))
        return Resp(200, data, {'Content-Type': ctype})

    # ---- SerpApi ---------------------------------------------------------------------------
    def _default_serpapi(self, req: Request) -> Resp:
        q = req.query.get('q', [''])[0]
        slug = re.sub(r'[^a-z0-9]+', '-', q.lower()).strip('-') or 'q'
        if req.query.get('engine', ['google'])[0] == 'google_images':
            return Resp(200, {'images_results': [
                {'position': i, 'thumbnail': f'{self.url("img")}/thumb-{slug}-{i}.png', 'original': f'{self.url("img")}/{slug}-{i}.png'}
                for i in range(1, 5)
            ]})
        return Resp(200, {'organic_results': [
            {'position': i, 'title': f'Result {i} for {q}', 'snippet': f'Snippet {i} about {q}', 'link': f'https://example.com/{i}'} for i in range(1, 4)
        ]})

    def _svc_serpapi(self, req: Request) -> Resp:
        if req.path != '/search.json':
            return Resp(404, {'error': 'not found'})
        if req.query.get('api_key', [''])[0] != self.SERPAPI_KEY:
            return Resp(401, {'error': 'Invalid API key. Your API key should be here: https://serpapi.com/manage-api-key'})
        return self.serpapi_response(req)

    # ---- LinkedIn --------------------------------------------------------------------------
    def _li_auth_error(self, req: Request) -> Resp | None:
        if req.headers.get('authorization') != f'Bearer {self.LINKEDIN_TOKEN}':
            return Resp(401, {'serviceErrorCode': 65601, 'message': 'The token used in the request has been revoked by the user', 'status': 401})
        if req.headers.get('x-restli-protocol-version') != '2.0.0':
            return Resp(400, {'message': 'Missing X-Restli-Protocol-Version', 'status': 400})
        return None

    def _li_accept_post(self, text: str, author: Any, media: str | None, images: list[str]) -> Resp:
        if not str(author).startswith('urn:li:person:'):
            return Resp(422, {'message': f'Invalid author {author}', 'status': 422})
        if len(text) > 3000:
            return Resp(422, {'message': 'Post text exceeds 3000 characters', 'status': 422})
        for asset in images:
            if asset not in self.linkedin_assets or not self.linkedin_assets[asset]:
                return Resp(422, {'message': f'Asset {asset} has no uploaded bytes', 'status': 422})
        if self.linkedin_reject_duplicates:
            for p in self.linkedin_posts:
                if p['text'] == text:
                    return Resp(422, {'message': f'Content is a duplicate of {p["id"]}', 'status': 422})
        pid = f'urn:li:share:{7000000000000000000 + len(self.linkedin_posts) + 1}'
        self.linkedin_posts.append({'id': pid, 'text': text, 'author': author, 'media': media, 'images': images})
        return Resp(201, {'id': pid}, {'x-restli-id': pid})

    def _svc_linkedin(self, req: Request) -> Resp:
        if req.method == 'PUT' and req.path.startswith('/upload/'):
            asset = 'urn:li:digitalmediaAsset:' + req.path[len('/upload/'):]
            if asset not in self.linkedin_assets:
                return Resp(404, {'message': 'unknown upload', 'status': 404})
            self.linkedin_assets[asset] = req.raw
            return Resp(201, None)
        auth_err = self._li_auth_error(req)
        if auth_err:
            return auth_err
        if req.path == '/v2/assets' and req.method == 'POST' and req.query.get('action') == ['registerUpload']:
            owner = req.json().get('registerUploadRequest', {}).get('owner', '')
            if not str(owner).startswith('urn:li:person:'):
                return Resp(422, {'message': 'Invalid owner', 'status': 422})
            token = uuid.uuid4().hex
            asset = f'urn:li:digitalmediaAsset:{token}'
            self.linkedin_assets[asset] = b''
            return Resp(200, {'value': {'asset': asset, 'uploadMechanism': {
                'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest': {'uploadUrl': f'{self.url("linkedin")}/upload/{token}'}}}})
        if req.path == '/rest/posts' and req.method == 'POST':
            if not req.headers.get('linkedin-version'):
                return Resp(400, {'message': 'Missing Linkedin-Version header', 'status': 400})
            body = req.json()
            try:
                images = [i['id'] for i in body['content']['multiImage']['images']]
                assert body['lifecycleState'] == 'PUBLISHED' and body['visibility'] == 'PUBLIC'
                text = body['commentary']
            except (KeyError, AssertionError, TypeError):
                return Resp(422, {'message': 'Invalid /rest/posts body', 'status': 422})
            return self._li_accept_post(text, body.get('author'), 'MULTI_IMAGE', images)
        if req.path == '/v2/ugcPosts' and req.method == 'POST':
            body = req.json()
            try:
                share = body['specificContent']['com.linkedin.ugc.ShareContent']
                text = share['shareCommentary']['text']
                assert body['lifecycleState'] == 'PUBLISHED'
                assert body['visibility']['com.linkedin.ugc.MemberNetworkVisibility'] == 'PUBLIC'
                category = share['shareMediaCategory']
                images = [m['media'] for m in share.get('media', [])]
                assert (category == 'IMAGE') == bool(images)
            except (KeyError, AssertionError, TypeError):
                return Resp(422, {'message': 'Invalid ugcPost body', 'status': 422})
            return self._li_accept_post(text, body.get('author'), category, images)
        return Resp(404, {'message': 'Not found', 'status': 404})

    # ---- Worker ----------------------------------------------------------------------------
    def _default_llm(self, payload: dict[str, Any]) -> Resp:
        topic = payload.get('topic', '')
        data = {f'variant{i}': f'Variant {i} about {topic}. #linkedin' for i in range(1, 5)}
        data.update({'imageSearchQuery1': f'{topic} office', 'imageSearchQuery2': f'{topic} team meeting', 'imageSearchQuery3': f'{topic} laptop'})
        return Resp(200, {'ok': True, 'data': data})

    def _svc_worker(self, req: Request) -> Resp:
        if req.method != 'POST' or not req.path.startswith('/internal/'):
            return Resp(404, {'ok': False, 'error': 'Not found.', 'code': 'NOT_FOUND'})
        if req.headers.get('x-scheduler-secret', '').strip() != self.SECRET:
            return Resp(401, {'ok': False, 'error': 'Unauthorized scheduler request.', 'code': 'UNAUTHORIZED'})
        try:
            body = req.json() if req.raw else {}
        except ValueError:
            return Resp(400, {'ok': False, 'error': 'Invalid JSON body.', 'code': 'VALIDATION_ERROR'})
        route = req.path[len('/internal/'):]
        if route == 'merged-rows':
            return Resp(200, {'ok': True, 'data': list(self.d1_rows.values())})
        if route == 'pipeline-upsert':
            row = (body or {}).get('row')
            if not isinstance(row, dict) or not all(isinstance(row.get(k), str) for k in ('topic', 'date', 'topicId')):
                return Resp(400, {'ok': False, 'error': 'Row payload is missing required field', 'code': 'VALIDATION_ERROR'})
            self.d1_rows[row['topicId']] = row
            return Resp(200, {'ok': True})
        if route == 'github-automation-gemini-model':
            return Resp(200, {'ok': True, 'data': {'googleModel': 'models/gemini-fake'}})
        if route == 'github-automation-generate-variants':
            if not str((body or {}).get('topic') or '').strip():
                return Resp(400, {'ok': False, 'error': 'Missing topic.', 'code': 'VALIDATION_ERROR'})
            self.worker_variant_requests.append(body)
            return self.llm_response(body)
        if route == 'schedule-linkedin-publish':
            st = str((body or {}).get('scheduledTime') or '')
            if not re.match(r'^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$', st):
                return Resp(400, {'ok': False, 'error': 'scheduledTime must look like "YYYY-MM-DD HH:mm".', 'code': 'VALIDATION_ERROR'})
            zone_raw = (body or {}).get('timeZone')
            at_utc = dt.datetime.strptime(st, '%Y-%m-%d %H:%M').replace(tzinfo=dt.timezone.utc)
            if zone_raw not in (None, ''):
                try:
                    zone = ZoneInfo(str(zone_raw))
                except Exception:
                    return Resp(400, {'ok': False, 'error': f'Unknown timeZone "{zone_raw}".', 'code': 'VALIDATION_ERROR'})
                at_utc = dt.datetime.strptime(st, '%Y-%m-%d %H:%M').replace(tzinfo=zone, fold=0).astimezone(dt.timezone.utc)
            self.worker_schedules.append(body)
            return Resp(200, {'success': True, 'taskName': f"{body.get('topicId')}::linkedin", 'scheduledTime': st,
                              'scheduledAtUtc': at_utc.strftime('%Y-%m-%dT%H:%M:%S.000Z'), **({'timeZone': zone_raw} if zone_raw else {})})
        return Resp(404, {'ok': False, 'error': 'Not found.', 'code': 'NOT_FOUND'})
