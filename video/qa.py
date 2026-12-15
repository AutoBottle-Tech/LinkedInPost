"""Automated QA gates on the rendered files. Thresholds are starting values (profiles.py)."""
from __future__ import annotations

import json
import re
from pathlib import Path

from .profiles import (
    LOUDNESS_TARGET_LUFS, LOUDNESS_TOLERANCE_LU, MASTER_FPS, MASTER_H, MASTER_W, PROFILES,
    LINKEDIN_CROP_H, TELEGRAM_MAX_BYTES, TRUE_PEAK_MAX_DBTP, WHATSAPP_MAX_BYTES,
)
from .schema import VideoScript
from .util import run


def _probe(path: Path) -> dict:
    r = run(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)])
    return json.loads(r.stdout)


def _filter_stderr(path: Path, vf: str | None = None, af: str | None = None) -> str:
    cmd = ["ffmpeg", "-hide_banner", "-nostats", "-i", str(path)]
    if vf:
        cmd += ["-an", "-vf", vf]
    if af:
        cmd += ["-vn", "-af", af]
    return run(cmd + ["-f", "null", "-"]).stderr


def run_qa(out_dir: Path, script: VideoScript, variants: dict[str, str], expected_duration: float, tts_provider: str) -> dict:
    checks: list[dict] = []

    def check(name: str, ok: bool, detail: str, severity: str = "error") -> None:
        checks.append({"name": name, "passed": bool(ok), "severity": severity, "detail": detail})

    master = out_dir / variants["master"]
    info = _probe(master)
    v = next(s for s in info["streams"] if s["codec_type"] == "video")
    a = next((s for s in info["streams"] if s["codec_type"] == "audio"), None)
    dur = float(info["format"]["duration"])
    num, den = v["r_frame_rate"].split("/")
    fps = float(num) / float(den)
    profile = PROFILES[script.profile]

    check("codec", v["codec_name"] == "h264" and a is not None and a["codec_name"] == "aac", f"video={v['codec_name']} audio={a and a['codec_name']}")
    check("resolution", (v["width"], v["height"]) == (MASTER_W, MASTER_H), f"{v['width']}x{v['height']}")
    check("pix_fmt", v["pix_fmt"] == "yuv420p", v["pix_fmt"])
    check("fps", abs(fps - MASTER_FPS) < 0.1, f"{fps:.2f}")
    check("duration_matches_plan", abs(dur - expected_duration) < 0.4, f"file {dur:.2f}s vs planned {expected_duration:.2f}s")
    check("duration_in_profile_range", profile.min_duration_s <= dur <= profile.max_duration_s, f"{dur:.1f}s, range {profile.min_duration_s}-{profile.max_duration_s}s")
    # faststart: moov atom before mdat
    head = master.read_bytes()[:65536]
    check("faststart", head.find(b"moov") != -1 and (head.find(b"mdat") == -1 or head.find(b"moov") < head.find(b"mdat")), "moov before mdat")

    for key, limit in (("whatsapp", WHATSAPP_MAX_BYTES), ("telegram", TELEGRAM_MAX_BYTES)):
        if key in variants:
            size = (out_dir / variants[key]).stat().st_size
            check(f"{key}_size", size < limit, f"{size / 1e6:.2f} MB, limit {limit / 1e6:.0f} MB")

    if "linkedin" in variants:
        lv = next(x for x in _probe(out_dir / variants["linkedin"])["streams"] if x["codec_type"] == "video")
        check("linkedin_4x5", (lv["width"], lv["height"]) == (MASTER_W, LINKEDIN_CROP_H), f"{lv['width']}x{lv['height']}")

    synthetic_silence = tts_provider == "silent"
    # Loudness (EBU R128) on the final mix
    r = _filter_stderr(master, af=f"loudnorm=I={LOUDNESS_TARGET_LUFS}:TP=-1.5:LRA=11:print_format=json")
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", r, re.S)
    if m and not synthetic_silence:
        st = json.loads(m.group(0))
        lufs, tp = float(st["input_i"]), float(st["input_tp"])
        check("loudness", abs(lufs - LOUDNESS_TARGET_LUFS) <= LOUDNESS_TOLERANCE_LU, f"{lufs:.1f} LUFS, target {LOUDNESS_TARGET_LUFS} +/- {LOUDNESS_TOLERANCE_LU}")
        check("true_peak", tp <= TRUE_PEAK_MAX_DBTP, f"{tp:.1f} dBTP, max {TRUE_PEAK_MAX_DBTP}")
    else:
        check("loudness", True, "skipped (silent tts provider)", "info")

    # Silence
    r = _filter_stderr(master, af="silencedetect=noise=-50dB:d=1.5")
    n_sil = len(re.findall(r"silence_start", r))
    if synthetic_silence:
        check("silence", True, "skipped (silent tts provider)", "info")
    else:
        check("silence", n_sil == 0, f"{n_sil} silent gaps over 1.5s")

    # Visual defects
    r = _filter_stderr(master, vf="blackdetect=d=0.5:pix_th=0.06")
    check("black_frames", "black_start" not in r, "none" if "black_start" not in r else "black segment detected")
    r = _filter_stderr(master, vf="freezedetect=n=0.001:d=2.0")
    check("frozen_video", "freeze_start" not in r, "none" if "freeze_start" not in r else "frozen segment over 2s")

    failed = [c for c in checks if not c["passed"] and c["severity"] == "error"]
    return {"passed": not failed, "failed": [c["name"] for c in failed], "checks": checks}
