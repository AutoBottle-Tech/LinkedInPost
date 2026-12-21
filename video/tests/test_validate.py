import copy
import json
from pathlib import Path

from video.schema import VideoScript
from video.validate import has_errors, validate_script

EXAMPLE = json.loads((Path(__file__).parent.parent / "examples" / "reel_short.example.json").read_text())


def make(**patch) -> VideoScript:
    d = copy.deepcopy(EXAMPLE)
    for k, v in patch.items():
        d[k] = v
    return VideoScript.model_validate(d)


def codes(s: VideoScript) -> set[str]:
    return {i.code for i in validate_script(s) if i.level == "error"}


def test_example_is_valid():
    assert not has_errors(validate_script(make()))


def test_hook_must_end_by_3s():
    d = copy.deepcopy(EXAMPLE)
    d["scenes"][0]["end_s"] = 3.6
    d["scenes"][1]["start_s"] = 3.6
    d["scenes"][1]["end_s"] = 6.0
    assert "hook_too_long" in codes(VideoScript.model_validate(d))


def test_hook_needs_onscreen_text():
    d = copy.deepcopy(EXAMPLE)
    d["scenes"][0]["on_screen_text"] = None
    assert "hook_no_onscreen" in codes(VideoScript.model_validate(d))


def test_banned_opener():
    d = copy.deepcopy(EXAMPLE)
    d["scenes"][0]["voiceover"] = "Hi guys, welcome back."
    assert "banned_opener" in codes(VideoScript.model_validate(d))


def test_vo_too_fast_for_scene():
    d = copy.deepcopy(EXAMPLE)
    d["scenes"][2]["voiceover"] = "Lead with the result and never the setup because viewers leave fast."
    assert "vo_too_fast" in codes(VideoScript.model_validate(d))


def test_duration_mismatch_and_range():
    d = copy.deepcopy(EXAMPLE)
    d["target"]["duration_s"] = 40
    c = codes(VideoScript.model_validate(d))
    assert {"duration_mismatch", "duration_range"} <= c


def test_exactly_one_cta_and_last():
    d = copy.deepcopy(EXAMPLE)
    d["scenes"][2]["role"] = "cta"
    assert "cta_count" in codes(VideoScript.model_validate(d))


def test_statistic_requires_provenance():
    d = copy.deepcopy(EXAMPLE)
    d["scenes"][1]["on_screen_text"]["text"] = "85% skip intros"
    assert "stat_no_provenance" in codes(VideoScript.model_validate(d))
    d["stats"] = [{"text": "85% skip intros", "illustrative": True}]
    assert "stat_no_provenance" not in codes(VideoScript.model_validate(d))
    d["stats"] = [{"text": "85% skip intros"}]
    assert "stat_unsourced" in codes(VideoScript.model_validate(d))


def test_stock_needs_asset_and_license():
    d = copy.deepcopy(EXAMPLE)
    d["scenes"][1]["visual"] = {"type": "stock"}
    c = codes(VideoScript.model_validate(d))
    assert {"asset_missing", "license_missing"} <= c


def test_ai_disclosure_needs_caption_line():
    d = copy.deepcopy(EXAMPLE)
    d["disclosure"]["ai_generated"] = True
    assert "disclosure_caption" in codes(VideoScript.model_validate(d))


def test_too_many_scenes():
    d = copy.deepcopy(EXAMPLE)
    d["scenes"] = [dict(d["scenes"][1], id=i, start_s=i * 1.0, end_s=i * 1.0 + 1.0) for i in range(1, 19)]
    d["scenes"][0]["role"] = "hook"
    assert "too_many_scenes" in codes(VideoScript.model_validate(d))


def test_music_rules():
    d = copy.deepcopy(EXAMPLE)
    d["audio"]["music"] = {"generated": "pad", "asset_path": "x.mp3", "license_id": "l"}
    assert "music_both" in codes(VideoScript.model_validate(d))
    d["audio"]["music"] = {"asset_path": "x.mp3"}
    assert "music_license" in codes(VideoScript.model_validate(d))
    d["audio"]["music"] = {"generated": "pad"}
    assert not codes(VideoScript.model_validate(d))
