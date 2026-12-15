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


@needs_tools
def test_generated_music_bed_is_mixed_ducked_and_licensed(tmp_path):
    d = json.loads(EXAMPLE.read_text())
    d["audio"]["music"] = {"generated": "pad", "volume_db": -22}
    spec = tmp_path / "music.json"
    spec.write_text(json.dumps(d))
    m = render(spec, tmp_path / "out", tts="espeak")
    assert m["qa_passed"], json.loads((tmp_path / "out" / "qa.json").read_text())["failed"]
    assert {"type": "music", "path": "generated:pad", "license_id": "generated-original-ffmpeg"} in m["assets"]
    # The bed must be audible under the voice: compare with the same render without music.
    import subprocess

    def mean_volume(path):
        r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-af", "volumedetect", "-f", "null", "-"], capture_output=True, text=True)
        return float(r.stderr.split("mean_volume:")[1].split("dB")[0])

    plain = render(EXAMPLE, tmp_path / "plain", tts="espeak", skip_qa=True)
    assert plain["duration_s"] == m["duration_s"]
    assert mean_volume(tmp_path / "out" / "master.mp4") != mean_volume(tmp_path / "plain" / "master.mp4")
