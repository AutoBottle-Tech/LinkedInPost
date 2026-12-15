"""Per-line text-to-speech. One call per scene so a bad line can be re-rolled and timing is exact.

Providers:
  espeak  - offline, robotic. For tests and dry runs only; never ship to a channel.
  silent  - silence sized from word count. Layout check only; QA skips silence gates.
  openai  - HTTP speech endpoint (OPENAI_API_KEY). UNTESTED here: the session network
            cannot reach the vendor. Verify before relying on it.
"""
from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

from .util import probe_duration, run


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
    else:
        raise ValueError(f"unknown tts provider {provider!r}")
    return probe_duration(out_wav)
