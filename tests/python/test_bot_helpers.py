import json

import pytest


class TestPureHelpers:
    def test_build_topic_key_trims(self, bot):
        assert bot.build_topic_key('  Hello ', ' 2026-06-15 ') == 'Hello::2026-06-15'

    def test_pad_row(self, bot):
        assert bot.pad_row(['a'], 3) == ['a', '', '']
        assert bot.pad_row(['a', 'b'], 2) == ['a', 'b']
        assert bot.pad_row(['a', 'b', 'c'], 2) == ['a', 'b', 'c']  # never truncates

    def test_pad_row_does_not_mutate(self, bot):
        row = ['a']
        bot.pad_row(row, 3)
        assert row == ['a']


class TestShouldProcessTarget:
    def test_no_target_processes_everything(self, bot):
        assert bot.should_process_target('Any', '2026-01-01') is True

    def test_matches_target_ignoring_whitespace(self, bot, monkeypatch):
        monkeypatch.setattr(bot, 'TARGET_TOPIC', 'My Topic')
        monkeypatch.setattr(bot, 'TARGET_DATE', '2026-06-15')
        assert bot.should_process_target(' My Topic ', ' 2026-06-15') is True
        assert bot.should_process_target('Other', '2026-06-15') is False
        assert bot.should_process_target('My Topic', '2026-06-16') is False

    @pytest.mark.parametrize('topic,date', [('Only topic', ''), ('', '2026-06-15')])
    def test_half_specified_target_is_an_error(self, bot, monkeypatch, topic, date):
        monkeypatch.setattr(bot, 'TARGET_TOPIC', topic)
        monkeypatch.setattr(bot, 'TARGET_DATE', date)
        with pytest.raises(ValueError, match='together'):
            bot.should_process_target('x', 'y')


class TestValidateEnvironment:
    DRAFT_ENV = {
        'GOOGLE_SHEET_ID': 's',
        'GOOGLE_CLOUD_STORAGE_BUCKET': 'b',
        'GOOGLE_CREDENTIALS_JSON': '{}',
        'VITE_WORKER_URL': 'https://w',
        'WORKER_SCHEDULER_SECRET': 'sec',
    }
    PUBLISH_ENV = {
        'GOOGLE_SHEET_ID': 's',
        'GOOGLE_CREDENTIALS_JSON': '{}',
        'LINKEDIN_ACCESS_TOKEN': 't',
        'LINKEDIN_PERSON_URN': 'urn:li:person:1',
        'VITE_WORKER_URL': 'https://w',
        'WORKER_SCHEDULER_SECRET': 'sec',
    }

    def _set(self, monkeypatch, env):
        for k, v in env.items():
            monkeypatch.setenv(k, v)

    def test_unknown_action_exits_2(self, bot, capsys):
        with pytest.raises(SystemExit) as e:
            bot.validate_environment('explode')
        assert e.value.code == 2
        assert 'Unknown action' in capsys.readouterr().out

    def test_draft_requires_serpapi_key(self, bot, monkeypatch, capsys):
        self._set(monkeypatch, self.DRAFT_ENV)
        with pytest.raises(SystemExit) as e:
            bot.validate_environment('draft')
        assert e.value.code == 1
        assert '- SERPAPI_API_KEY' in capsys.readouterr().out

    def test_draft_ok_when_complete(self, bot, monkeypatch):
        self._set(monkeypatch, self.DRAFT_ENV)
        monkeypatch.setattr(bot, 'SERPAPI_API_KEY', 'k')
        assert bot.validate_environment('draft') is None

    def test_publish_ok_when_complete(self, bot, monkeypatch):
        self._set(monkeypatch, self.PUBLISH_ENV)
        assert bot.validate_environment('publish') is None

    @pytest.mark.parametrize('missing', sorted(PUBLISH_ENV))
    def test_publish_reports_each_missing_var(self, bot, monkeypatch, capsys, missing):
        env = {k: v for k, v in self.PUBLISH_ENV.items() if k != missing}
        self._set(monkeypatch, env)
        with pytest.raises(SystemExit) as e:
            bot.validate_environment('publish')
        assert e.value.code == 1
        assert f'- {missing}' in capsys.readouterr().out

    def test_blank_values_count_as_missing_and_sheet_hint_is_shown(self, bot, monkeypatch, capsys):
        self._set(monkeypatch, {**self.PUBLISH_ENV, 'GOOGLE_SHEET_ID': '   '})
        with pytest.raises(SystemExit):
            bot.validate_environment('publish')
        out = capsys.readouterr().out
        assert '- GOOGLE_SHEET_ID' in out and 'repository secret' in out

    def test_dry_run_banner(self, bot, monkeypatch, capsys):
        self._set(monkeypatch, self.PUBLISH_ENV)
        monkeypatch.setenv('DRY_RUN', '1')
        bot.validate_environment('publish')
        assert '[DRY_RUN]' in capsys.readouterr().out


class TestServiceAccountAndTime:
    def test_missing_credentials(self, bot):
        with pytest.raises(ValueError, match='Missing GOOGLE_CREDENTIALS_JSON'):
            bot.load_service_account_info()

    def test_invalid_json_and_non_object(self, bot, monkeypatch):
        monkeypatch.setattr(bot, 'GOOGLE_CREDENTIALS_JSON', '{oops')
        with pytest.raises(ValueError, match='not valid JSON'):
            bot.load_service_account_info()
        monkeypatch.setattr(bot, 'GOOGLE_CREDENTIALS_JSON', '[1]')
        with pytest.raises(ValueError, match='JSON object'):
            bot.load_service_account_info()

    def test_private_key_newlines_are_unescaped(self, bot, monkeypatch):
        monkeypatch.setattr(bot, 'GOOGLE_CREDENTIALS_JSON', json.dumps({'private_key': 'a\\nb', 'x': 1}))
        info = bot.load_service_account_info()
        assert info['private_key'] == 'a\nb' and info['x'] == 1

    def test_publish_now_uses_timezone(self, bot, monkeypatch):
        monkeypatch.setattr(bot, 'PUBLISH_TIMEZONE', 'Europe/Berlin')
        assert bot.publish_now().tzinfo is not None
        monkeypatch.setattr(bot, 'PUBLISH_TIMEZONE', 'Not/AZone')
        with pytest.raises(ValueError, match='not a valid IANA timezone'):
            bot.publish_now()
