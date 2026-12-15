"""Google Cloud TTS provider with the HTTP layer and OAuth mocked (no network, no ffmpeg needed)."""
import base64
import json
import shutil
import subprocess
from pathlib import Path

import pytest
import requests

from video import tts

needs_ffmpeg = pytest.mark.skipif(not (shutil.which("ffmpeg") and shutil.which("ffprobe")), reason="ffmpeg missing")


class Resp:
    def __init__(self, status=200, payload=None, text=""):
        self.status_code, self._p, self.text = status, payload, text or json.dumps(payload or {})

    def json(self):
        if self._p is None:
            raise ValueError("no json")
        return self._p


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    monkeypatch.delenv("VIDEO_TTS_VOICE", raising=False)
    monkeypatch.setattr(tts, "_google_token", lambda: "tok123")


def wav_bytes(tmp_path: Path) -> bytes:
    p = tmp_path / "t.wav"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=f=440:d=0.5",
                    "-ar", "24000", "-ac", "1", str(p)], check=True)
    return p.read_bytes()


def test_request_shape_and_default_voice(monkeypatch):
    seen = {}

    def post(url, headers, json, timeout):
        seen.update(url=url, headers=headers, body=json)
        return Resp(200, {"audioContent": base64.b64encode(b"RIFFxx").decode()})

    monkeypatch.setattr(requests, "post", post)
    assert tts._google_synthesize("Hello there", "") == b"RIFFxx"
    assert seen["url"] == "https://texttospeech.googleapis.com/v1/text:synthesize"
    assert seen["headers"]["Authorization"] == "Bearer tok123"
    assert seen["body"] == {
        "input": {"text": "Hello there"},
        "voice": {"languageCode": "en-US", "name": "en-US-Neural2-D"},
        "audioConfig": {"audioEncoding": "LINEAR16", "sampleRateHertz": 44100},
    }


def test_voice_env_overrides_and_is_validated(monkeypatch):
    monkeypatch.setenv("VIDEO_TTS_VOICE", "en-GB-Studio-B")
    assert tts.google_voice("en-US-Neural2-A") == "en-GB-Studio-B"
    monkeypatch.setenv("VIDEO_TTS_VOICE", "not a voice")
    with pytest.raises(ValueError):
        tts.google_voice()


def test_script_voice_used_only_if_google_shaped():
    assert tts.google_voice("en-US-Studio-O") == "en-US-Studio-O"
    assert tts.google_voice("alloy") == tts.DEFAULT_GOOGLE_VOICE


@pytest.mark.parametrize("status,payload,fragment", [
    (403, {"error": {"message": "Cloud Text-to-Speech API has not been used in project 1 before or it is disabled."}}, "not enabled"),
    (403, {"error": {"message": "caller lacks permission"}}, "auth/permission"),
    (401, {"error": {"message": "bad token"}}, "auth/permission"),
    (400, {"error": {"message": "Voice does not exist"}}, "bad voice"),
    (500, {"error": {"message": "boom"}}, "failed \\(500\\)"),
])
def test_error_mapping(monkeypatch, status, payload, fragment):
    monkeypatch.setattr(requests, "post", lambda *a, **k: Resp(status, payload))
    with pytest.raises(RuntimeError, match=fragment):
        tts._google_synthesize("hi", "")


def test_non_json_error_and_missing_audio(monkeypatch):
    monkeypatch.setattr(requests, "post", lambda *a, **k: Resp(502, None, "bad gateway"))
    with pytest.raises(RuntimeError, match="502"):
        tts._google_synthesize("hi", "")
    monkeypatch.setattr(requests, "post", lambda *a, **k: Resp(200, {}))
    with pytest.raises(RuntimeError, match="audioContent"):
        tts._google_synthesize("hi", "")


def test_missing_credentials(monkeypatch):
    monkeypatch.undo()
    monkeypatch.delenv("GOOGLE_CREDENTIALS_JSON", raising=False)
    with pytest.raises(RuntimeError, match="GOOGLE_CREDENTIALS_JSON"):
        tts._google_token()


@needs_ffmpeg
def test_synthesize_decodes_to_mono_44k_wav(monkeypatch, tmp_path):
    audio = base64.b64encode(wav_bytes(tmp_path)).decode()
    monkeypatch.setattr(requests, "post", lambda *a, **k: Resp(200, {"audioContent": audio}))
    out = tmp_path / "o" / "line.wav"
    dur = tts.synthesize("google", "Hello", out)
    assert 0.4 < dur < 0.7
    info = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=sample_rate,channels", "-of", "csv=p=0", str(out)],
                          capture_output=True, text=True, check=True).stdout.strip()
    assert info == "44100,1"
    assert not out.with_suffix(".raw.wav").exists()
