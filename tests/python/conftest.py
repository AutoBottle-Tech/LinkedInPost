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
