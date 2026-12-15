"""Boot the REAL Worker + generation-worker (``wrangler dev --local``, local D1/KV/Durable Objects, dev bypass auth)
against the node fake upstreams in ``scripts/fake-upstream`` and expose their URLs to Python tests.

The bot talks to the same Worker code that runs in production, so the Python <-> Worker contract (``/internal/*``
routes, SheetRow validation, ``scheduledTime`` format, status codes, the Durable Object alarm) is exercised for real.

Developer shortcut: set ``REAL_STACK_URLS=<worker-url>,<fake-upstream-url>`` to reuse an already running
``node scripts/fake-upstream/stack.mjs`` instead of booting a new one for the test session.
"""
from __future__ import annotations

import json
import os
import pathlib
import re
import shutil
import signal
import subprocess
import time
import urllib.request
from dataclasses import dataclass

ROOT = pathlib.Path(__file__).resolve().parents[3]
STACK_SCRIPT = ROOT / 'tests' / 'python' / 'fakes' / 'stack_driver.mjs'  # wraps scripts/fake-upstream/stack.mjs
WRANGLER = ROOT / 'node_modules' / 'wrangler' / 'bin' / 'wrangler.js'

# Must match scripts/fake-upstream/stack.mjs
SCHEDULER_SECRET = 'sched-secret'
LINKEDIN_TOKEN = 'fake-li-token'
LINKEDIN_URN = 'urn:li:person:fakeMember1'


def prerequisites_missing() -> str | None:
    """Why the real stack cannot be started here (None = it can)."""
    if os.environ.get('REAL_STACK_URLS'):
        return None
    if not shutil.which('node'):
        return 'node is not installed'
    if not WRANGLER.exists():
        return 'wrangler is not installed (run `npm ci` in the repo root)'
    if not STACK_SCRIPT.exists() or not (ROOT / 'scripts' / 'fake-upstream' / 'stack.mjs').exists():
        return 'scripts/fake-upstream/stack.mjs is missing'
    return None


def _http(method: str, url: str, body: dict | None = None, headers: dict | None = None, timeout: float = 30):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={'Content-Type': 'application/json', **(headers or {})})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # loopback only, never via a sandbox proxy
    try:
        with opener.open(req, timeout=timeout) as res:
            return res.status, json.loads(res.read() or 'null')
    except urllib.error.HTTPError as err:
        raw = err.read()
        try:
            return err.code, json.loads(raw or 'null')
        except ValueError:
            return err.code, raw.decode('utf-8', 'replace')


@dataclass
class RealStack:
    worker_url: str
    fake_url: str
    workdir: str = ''
    _proc: subprocess.Popen | None = None

    # ---- lifecycle -------------------------------------------------------------------------
    @classmethod
    def start(cls, timeout: float = 240.0) -> 'RealStack':
        urls = os.environ.get('REAL_STACK_URLS')
        if urls:
            worker_url, fake_url = [u.strip() for u in urls.split(',')[:2]]
            return cls(worker_url=worker_url, fake_url=fake_url)
        env = {k: v for k, v in os.environ.items() if k not in ('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy')}
        env['NO_PROXY'] = '127.0.0.1,localhost'
        proc = subprocess.Popen(
            ['node', str(STACK_SCRIPT)], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            text=True, start_new_session=True,
        )
        import queue
        import threading

        assert proc.stdout is not None
        q: queue.Queue[str | None] = queue.Queue()

        def pump() -> None:  # keeps draining for the whole session so the child never blocks on a full pipe
            for line in proc.stdout:  # type: ignore[union-attr]
                q.put(line.rstrip('\n'))
            q.put(None)

        threading.Thread(target=pump, daemon=True).start()
        urls_found: dict[str, str] = {}
        lines: list[str] = []
        deadline = time.time() + timeout
        while time.time() < deadline and not ({'fake', 'worker', 'workdir'} <= urls_found.keys()):
            try:
                line = q.get(timeout=1.0)
            except queue.Empty:
                continue
            if line is None:
                raise RuntimeError('fake-upstream stack exited early:\n' + '\n'.join(lines))
            lines.append(line)
            for key, pat in (('fake', r'fake upstream (http\S+)'), ('worker', r'\] worker (http\S+)'), ('workdir', r'state/logs (\S+)')):
                m = re.search(pat, line)
                if m:
                    urls_found[key] = m.group(1)
        if not ({'fake', 'worker', 'workdir'} <= urls_found.keys()):
            cls._kill(proc)
            raise RuntimeError('timed out booting the fake-upstream stack:\n' + '\n'.join(lines))
        return cls(worker_url=urls_found['worker'], fake_url=urls_found['fake'], workdir=urls_found['workdir'], _proc=proc)

    @staticmethod
    def _kill(proc: subprocess.Popen) -> None:
        try:
            os.killpg(proc.pid, signal.SIGINT)  # stack.mjs traps SIGINT and stops wrangler + the fake cleanly
            proc.wait(timeout=20)
        except Exception:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except Exception:
                pass

    def stop(self) -> None:
        if self._proc is not None:
            self._kill(self._proc)
            self._proc = None
        if self.workdir:
            shutil.rmtree(self.workdir, ignore_errors=True)

    # ---- helpers ---------------------------------------------------------------------------
    @property
    def env(self) -> dict[str, str]:
        return {'VITE_WORKER_URL': self.worker_url, 'WORKER_SCHEDULER_SECRET': SCHEDULER_SECRET}

    def wait_ready(self, timeout: float = 90.0) -> None:
        """`wrangler dev` hot-reloads when worker sources change on disk; wait out such a restart before a test starts."""
        end = time.time() + timeout
        while True:
            try:
                if self.internal('merged-rows')[0] == 200:
                    return
            except OSError:
                pass
            if time.time() > end:
                raise RuntimeError('the real Worker stopped answering')
            time.sleep(1)

    def internal(self, route: str, body: dict | None = None, secret: str | None = SCHEDULER_SECRET):
        headers = {'X-Scheduler-Secret': secret} if secret is not None else {}
        return _http('POST', f'{self.worker_url}/internal/{route}', body or {}, headers)

    def rows(self) -> dict[str, dict]:
        status, body = self.internal('merged-rows')
        assert status == 200, body
        return {r['topicId']: r for r in body['data']}

    def retire_rows(self) -> None:
        """The Worker's D1 is shared by the whole session: park every earlier row as Blocked so tests stay independent."""
        for row in self.rows().values():
            if row.get('status') != 'Blocked':
                self.upsert({**row, 'status': 'Blocked'})

    def upsert(self, row: dict):
        return self.internal('pipeline-upsert', {'row': row})

    def fake_state(self) -> dict:
        status, body = _http('GET', f'{self.fake_url}/__state')
        assert status == 200
        return body

    def fake_control(self, **modes):
        return _http('POST', f'{self.fake_url}/__control', modes)

    def fake_reset(self):
        return _http('POST', f'{self.fake_url}/__reset')
