import importlib.util
from pathlib import Path

import pytest

pytest.importorskip('yaml')

ROOT = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location('generate_features', ROOT / 'scripts' / 'generate_features.py')
gf = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gf)


def test_generated_files_match_features_yaml():
    """Committed worker/frontend feature flags must be what `python3 scripts/generate_features.py` would emit."""
    expected = gf.emit_ts(gf.load_feature_map())
    for rel in ('worker/src/generated/features.ts', 'frontend/src/generated/features.ts'):
        assert (ROOT / rel).read_text() == expected, f'{rel} is stale: run python3 scripts/generate_features.py'


def test_every_default_has_a_ts_const_and_yaml_entry():
    yaml_keys = {line.split(':')[0] for line in (ROOT / 'features.yaml').read_text().splitlines() if line and not line.startswith(('#', ' '))}
    assert set(gf.DEFAULTS) == set(gf.TS_CONST_NAMES)
    assert set(gf.DEFAULTS) <= yaml_keys


def test_emit_ts_is_sorted_and_boolean():
    out = gf.emit_ts({'newsResearch': True, 'campaign': False})
    assert out.index('FEATURE_CAMPAIGN') < out.index('FEATURE_NEWS_RESEARCH')
    assert 'export const FEATURE_CAMPAIGN = false as const;' in out
    assert 'export const FEATURE_NEWS_RESEARCH = true as const;' in out


def test_load_feature_map_overrides_and_tolerates_bad_input(tmp_path, capsys):
    f = tmp_path / 'features.yaml'
    f.write_text('campaign: false\nnewsResearch: "yes"\nbogus: true\n')
    out = gf.load_feature_map(f)
    assert out['campaign'] is False
    assert out['newsResearch'] is gf.DEFAULTS['newsResearch']  # non-bool -> default
    assert 'bogus' not in out
    err = capsys.readouterr().err
    assert 'unknown feature' in err and 'must be true or false' in err


def test_load_feature_map_missing_or_invalid_file_uses_defaults(tmp_path):
    assert gf.load_feature_map(tmp_path / 'nope.yaml') == gf.DEFAULTS
    bad = tmp_path / 'bad.yaml'
    bad.write_text('- just\n- a list\n')
    assert gf.load_feature_map(bad) == gf.DEFAULTS
    broken = tmp_path / 'broken.yaml'
    broken.write_text('a: [unclosed\n')
    assert gf.load_feature_map(broken) == gf.DEFAULTS
