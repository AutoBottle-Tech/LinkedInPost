"""Per-line text-to-speech. One call per scene so a bad line can be re-rolled and timing is exact.

Providers:
  espeak  - offline, robotic. For tests and dry runs only; never ship to a channel.
  silent  - silence sized from word count. Layout check only; QA skips silence gates.
  openai  - HTTP speech endpoint (OPENAI_API_KEY). UNTESTED here: the session network
            cannot reach the vendor. Verify before relying on it.
  google  - Google Cloud Text-to-Speech REST (service account from GOOGLE_CREDENTIALS_JSON; no new
            secret). The Text-to-Speech API must be enabled on the GCP project. UNVERIFIED live.
"""
from __future__ import annotations

import base64
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

from .util import probe_duration, run


GOOGLE_TTS_URL = "https://texttospeech.googleapis.com/v1/text:synthesize"
GOOGLE_TTS_SCOPE = "https://www.googleapis.com/auth/cloud-platform"
DEFAULT_GOOGLE_VOICE = "en-US-Neural2-D"
_GOOGLE_VOICE_RE = re.compile(r"^([a-z]{2,3}-[A-Z]{2})-[A-Za-z0-9]+(-[A-Za-z0-9]+)*$")


def google_voice(voice: str = "") -> str:
    """Voice name: VIDEO_TTS_VOICE, else `voice` if it looks like a Google voice, else the default."""
    env = os.environ.get("VIDEO_TTS_VOICE", "").strip()
    if env:
        if not _GOOGLE_VOICE_RE.match(env):
            raise ValueError(f"VIDEO_TTS_VOICE {env!r} is not a Google voice name like en-US-Neural2-D")
        return env
    if voice and _GOOGLE_VOICE_RE.match(voice):
        return voice
    return DEFAULT_GOOGLE_VOICE


def _google_token() -> str:
    raw = os.environ.get("GOOGLE_CREDENTIALS_JSON")
    if not raw:
        raise RuntimeError("GOOGLE_CREDENTIALS_JSON is not set (service account JSON needed for the google tts provider)")
    from google.auth.transport.requests import Request
    from google.oauth2 import service_account

    creds = service_account.Credentials.from_service_account_info(json.loads(raw), scopes=[GOOGLE_TTS_SCOPE])
    creds.refresh(Request())
    return creds.token


def _google_synthesize(text: str, voice: str) -> bytes:
    import requests

    name = google_voice(voice)
    body = {
        "input": {"text": text},
        "voice": {"languageCode": _GOOGLE_VOICE_RE.match(name).group(1), "name": name},
        "audioConfig": {"audioEncoding": "LINEAR16", "sampleRateHertz": 44100},
    }
    r = requests.post(GOOGLE_TTS_URL, headers={"Authorization": f"Bearer {_google_token()}"}, json=body, timeout=120)
    if r.status_code != 200:
        try:
            msg = r.json().get("error", {}).get("message", "")
        except ValueError:
            msg = r.text[:200]
        if r.status_code == 403 and ("has not been used" in msg or "disabled" in msg or "SERVICE_DISABLED" in r.text):
            raise RuntimeError("Cloud Text-to-Speech API is not enabled on the GCP project "
                               "(enable texttospeech.googleapis.com): " + msg)
        if r.status_code in (401, 403):
            raise RuntimeError(f"google tts auth/permission error ({r.status_code}): {msg}")
        if r.status_code == 400:
            raise RuntimeError(f"google tts rejected the request (bad voice or text?): {msg}")
        raise RuntimeError(f"google tts failed ({r.status_code}): {msg}")
    try:
        return base64.b64decode(r.json()["audioContent"], validate=True)
    except (KeyError, ValueError) as e:
        raise RuntimeError("google tts response has no valid audioContent") from e


def synthesize(provider: str, text: str, out_wav: Path, voice: str = "") -> float:
    """Write mono 44.1 kHz WAV for `text` and return its duration in seconds."""
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    if not text.strip():
        return 0.0
    if provider == "espeak":
        exe = shutil.which("espeak-ng") or shutil.which("espeak")
        if not exe:
            raise RuntimeError("espeak-ng not installed (apt-get install espeak-ng)")
        raw = out_wav.with_suffix(".raw.wav")
        run([exe, "-v", voice or "en-us", "-s", "165", "-w", str(raw), text])
        run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(raw), "-ar", "44100", "-ac", "1", str(out_wav)])
        raw.unlink(missing_ok=True)
    elif provider == "silent":
        dur = max(0.5, len(text.split()) / 2.7)
        run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono",
             "-t", f"{dur:.3f}", str(out_wav)])
    elif provider == "openai":
        import requests  # local import: only needed for this provider

        key = os.environ.get("OPENAI_API_KEY")
        if not key:
            raise RuntimeError("OPENAI_API_KEY is not set")
        r = requests.post(
            os.environ.get("OPENAI_TTS_URL", "https://api.openai.com/v1/audio/speech"),
            headers={"Authorization": f"Bearer {key}"},
            json={"model": os.environ.get("OPENAI_TTS_MODEL", "gpt-4o-mini-tts"),
                  "voice": voice or "alloy", "input": text, "response_format": "wav"},
            timeout=120,
        )
        r.raise_for_status()
        raw = out_wav.with_suffix(".raw.wav")
        raw.write_bytes(r.content)
        run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(raw), "-ar", "44100", "-ac", "1", str(out_wav)])
        raw.unlink(missing_ok=True)
    elif provider == "google":
        raw = out_wav.with_suffix(".raw.wav")
        raw.write_bytes(_google_synthesize(text, voice))  # LINEAR16 comes back as a WAV with header
        run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(raw), "-ar", "44100", "-ac", "1", str(out_wav)])
        raw.unlink(missing_ok=True)
    else:
        raise ValueError(f"unknown tts provider {provider!r}")
    return probe_duration(out_wav)
