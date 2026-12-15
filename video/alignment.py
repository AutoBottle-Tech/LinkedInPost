"""Word timing derived from the actual per-line audio (no ML models, ffmpeg only).

`silencedetect` finds leading/trailing silence and internal pauses. Words are then spread over
the voiced segments between pauses, weighted by estimated syllables, and the segment breaks are
snapped to the detected pauses. This is still not forced alignment (WhisperX is the upgrade
path); it is exact on the speech boundaries and pauses and approximate inside each segment.
"""
from __future__ import annotations

import re
from pathlib import Path

from .util import run

NOISE_DB = -35
MIN_PAUSE_S = 0.12


def detect_silences(wav: Path, duration: float, noise_db: float = NOISE_DB, min_pause: float = MIN_PAUSE_S) -> list[tuple[float, float]]:
    """Return (start, end) silences in seconds, clipped to [0, duration]."""
    r = run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(wav), "-af",
             f"silencedetect=noise={noise_db}dB:d={min_pause}", "-f", "null", "-"])
    out: list[tuple[float, float]] = []
    start: float | None = None
    for line in r.stderr.splitlines():
        m = re.search(r"silence_start: (-?[\d.]+)", line)
        if m:
            start = max(0.0, float(m.group(1)))
            continue
        m = re.search(r"silence_end: (-?[\d.]+)", line)
        if m and start is not None:
            out.append((start, min(duration, float(m.group(1)))))
            start = None
    if start is not None:  # silence runs to end of file (no silence_end printed)
        out.append((start, duration))
    return out


def voiced_segments(silences: list[tuple[float, float]], duration: float) -> list[tuple[float, float]]:
    segs, cur = [], 0.0
    for s, e in sorted(silences):
        if s > cur + 1e-6:
            segs.append((cur, s))
        cur = max(cur, e)
    if duration > cur + 1e-6:
        segs.append((cur, duration))
    return [(a, b) for a, b in segs if b - a > 1e-3]


def syllables(word: str) -> int:
    w = re.sub(r"[^a-z]", "", word.lower())
    if not w:
        return 1 if re.search(r"\d", word) else 1
    groups = len(re.findall(r"[aeiouy]+", w))
    if w.endswith("e") and not w.endswith(("le", "ee")) and groups > 1:
        groups -= 1
    return max(1, groups)


def weight(word: str) -> float:
    base = syllables(word) + 0.15 * len(re.sub(r"\W", "", word))
    if re.search(r"[,;:.!?]$", word):
        base += 0.3  # trailing punctuation: speakers lengthen the final syllable
    return base


def _spread(words: list[str], a: float, b: float) -> list[tuple[str, float, float]]:
    wts = [weight(w) for w in words]
    total, t, out = sum(wts), a, []
    for w, wt in zip(words, wts):
        d = (b - a) * wt / total
        out.append((w, t, t + d))
        t += d
    if out:
        out[-1] = (out[-1][0], out[-1][1], b)
    return out


def align_words(words: list[str], segments: list[tuple[float, float]]) -> list[tuple[str, float, float]]:
    """Assign words to voiced segments (breaks snapped to pauses) and spread them inside each."""
    if not words or not segments:
        return []
    n_seg = min(len(segments), len(words))
    if n_seg < len(segments):  # fewer words than segments: keep the longest segments
        keep = sorted(sorted(range(len(segments)), key=lambda i: segments[i][1] - segments[i][0], reverse=True)[:n_seg])
        segments = [segments[i] for i in keep]
    wts = [weight(w) for w in words]
    total_w, total_d = sum(wts), sum(b - a for a, b in segments)
    cum_w = [0.0]
    for x in wts:
        cum_w.append(cum_w[-1] + x)
    # Word index at which each segment (except the last) ends, nearest to its duration share.
    cuts, cum_d, prev = [], 0.0, 0
    for k, (a, b) in enumerate(segments[:-1]):
        cum_d += b - a
        target = total_w * cum_d / total_d
        lo, hi = prev + 1, len(words) - (n_seg - 1 - k)
        idx = min(range(lo, hi + 1), key=lambda i: abs(cum_w[i] - target))
        cuts.append(idx)
        prev = idx
    cuts.append(len(words))
    out, i0 = [], 0
    for (a, b), i1 in zip(segments, cuts):
        out.extend(_spread(words[i0:i1], a, b))
        i0 = i1
    return out


def audio_word_spans(text: str, wav: Path, duration: float) -> list[tuple[str, float, float]] | None:
    """Word spans relative to the start of `wav`, or None when the audio has no usable speech."""
    words = [w for w in re.split(r"\s+", text.strip()) if w]
    if not words or duration <= 0:
        return None
    segs = voiced_segments(detect_silences(wav, duration), duration)
    if not segs or sum(b - a for a, b in segs) < 0.05:
        return None
    return align_words(words, segs)
