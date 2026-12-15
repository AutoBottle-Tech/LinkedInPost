"""End-to-end render with the offline espeak voice. Slow (~30s); skipped if tools are missing."""
import json
import shutil
from pathlib import Path

import pytest

from video.render import render

EXAMPLE = Path(__file__).parent.parent / "examples" / "reel_short.example.json"
needs_tools = pytest.mark.skipif(
    not (shutil.which("ffmpeg") and shutil.which("ffprobe") and shutil.which("espeak-ng")),
    reason="ffmpeg/ffprobe/espeak-ng not installed",
)


@needs_tools
def test_render_example_passes_qa(tmp_path):
    m = render(EXAMPLE, tmp_path, tts="espeak")
    assert m["qa_passed"], json.loads((tmp_path / "qa.json").read_text())["failed"]
    for name in ("master.mp4", "whatsapp.mp4", "telegram.mp4", "thumbnail.jpg", "captions.srt", "manifest.json", "qa.json"):
        assert (tmp_path / name).exists(), name
    assert m["outputs"]["whatsapp"]["bytes"] < 16 * 1024 * 1024
    assert m["synthetic_voice"] is True


@needs_tools
def test_render_rejects_invalid_script(tmp_path):
    d = json.loads(EXAMPLE.read_text())
    d["scenes"][0]["on_screen_text"] = None
    bad = tmp_path / "bad.json"
    bad.write_text(json.dumps(d))
    with pytest.raises(ValueError, match="hook_no_onscreen|validation"):
        render(bad, tmp_path / "out")


@needs_tools
def test_render_with_relative_out_dir(tmp_path, monkeypatch):
    """Regression: a relative --out broke ffmpeg calls that run with cwd=work (found on a real runner)."""
    monkeypatch.chdir(tmp_path)
    m = render(EXAMPLE, Path("rel_out"), tts="silent", skip_qa=True)
    assert (tmp_path / "rel_out" / "master.mp4").exists()
    assert m["duration_s"] > 0
