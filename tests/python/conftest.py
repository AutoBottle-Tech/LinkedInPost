import importlib
import types

import pytest


@pytest.fixture(autouse=True)
def _clean_bot_env(monkeypatch):
    """Keep tests hermetic: no ambient DRY_RUN / worker / target env leaking in from the developer shell."""
    for name in (
        'DRY_RUN',
        'DRY_RUN_MERGED_ROWS',
        'VITE_WORKER_URL',
        'WORKER_SCHEDULER_SECRET',
        'GOOGLE_SHEET_ID',
        'GOOGLE_CREDENTIALS_JSON',
        'GOOGLE_CLOUD_STORAGE_BUCKET',
        'LINKEDIN_ACCESS_TOKEN',
        'LINKEDIN_PERSON_URN',
        'LINKEDIN_BOT_MIRROR_SHEET',
        'DRAFT_MODE',
        'TARGET_TOPIC',
        'TARGET_DATE',
        'REFINE_TOPIC',
        'REFINE_DATE',
        'REFINE_BASE_TEXT',
        'REFINE_INSTRUCTIONS',
        'GOOGLE_DOC_ID',
        'SERPAPI_API_KEY',
        'SERPAPI_BASE_URL',
        'LINKEDIN_API_BASE_URL',
        'GOOGLE_SHEETS_API_ENDPOINT',
        'GOOGLE_DOCS_API_ENDPOINT',
        'GCS_PUBLIC_BASE_URL',
        'STORAGE_EMULATOR_HOST',
        'PUBLISH_TIMEZONE',
    ):
        monkeypatch.delenv(name, raising=False)


@pytest.fixture
def bot(monkeypatch):
    """linkedin_bot with its module-level config neutralised (it reads env at import time)."""
    pytest.importorskip('requests')
    pytest.importorskip('dotenv')
    import linkedin_bot

    monkeypatch.setattr(linkedin_bot, 'TARGET_TOPIC', '')
    monkeypatch.setattr(linkedin_bot, 'TARGET_DATE', '')
    monkeypatch.setattr(linkedin_bot, 'SERPAPI_API_KEY', '')
    monkeypatch.setattr(linkedin_bot, 'PUBLISH_TIMEZONE', 'UTC')
    monkeypatch.setattr(linkedin_bot, 'GOOGLE_CREDENTIALS_JSON', None)
    return linkedin_bot


# ---------------------------------------------------------------------------------------------------
# Offline end-to-end harness: the REAL linkedin_bot.main() against local fake upstream servers.
# ---------------------------------------------------------------------------------------------------
_PROXY_VARS = ('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy')


@pytest.fixture
def world(monkeypatch):
    """Fresh set of fake Google / SerpApi / LinkedIn / Worker servers on 127.0.0.1 (one per test)."""
    from tests.python.fakes import FakeWorld

    for name in ('NO_PROXY', 'no_proxy'):
        monkeypatch.setenv(name, '127.0.0.1,localhost')  # loopback traffic must never go through a sandbox/CI proxy

    w = FakeWorld().start()
    yield w
    w.stop()
    assert not w.crashes, f'a fake server crashed: {w.crashes}'


@pytest.fixture
def run_bot(world, monkeypatch, capsys):
    """run_bot('draft'|'publish', env={...}, patch=callable(module)) -> result(rc, out).

    linkedin_bot reads its configuration from the environment at import time, so every run sets the
    deployment-style env vars (pointing at the fakes) and reloads the module, exactly like a fresh process.
    """
    pytest.importorskip('googleapiclient')
    pytest.importorskip('google.cloud.storage')
    pytest.importorskip('cryptography')
    touched: set[str] = set()

    def _run(action, env=None, patch=None, drop=()):
        for name in _PROXY_VARS:
            monkeypatch.delenv(name, raising=False)
        full = world.env(**(env or {}))
        for name in drop:
            full.pop(name, None)
            monkeypatch.delenv(name, raising=False)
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

    yield _run

    # leave the module with a clean (env-less) configuration for the unit tests that import it later
    with pytest.MonkeyPatch.context() as mp:
        for name in touched:
            mp.delenv(name, raising=False)
        import linkedin_bot

        importlib.reload(linkedin_bot)
