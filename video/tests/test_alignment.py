import re
import subprocess
from pathlib import Path

import pytest

from video.alignment import align_words, audio_word_spans, detect_silences, syllables, voiced_segments
from video.captions import audio_word_timings, build_ass, chunk_words, word_timings
from video.util import probe_duration


def make_audio(path: Path, plan: list[tuple[str, float]]) -> float:
    """plan: [('tone'|'sil', seconds)] -> wav; returns duration."""
    inputs, labels = [], []
    for i, (kind, d) in enumerate(plan):
        src = f"sine=f=220:d={d}" if kind == "tone" else f"anullsrc=r=22050:cl=mono"
        inputs += ["-f", "lavfi"] + (["-t", str(d)] if kind == "sil" else []) + ["-i", src]
        labels.append(f"[{i}:a]")
    fc = "".join(f"{l}aformat=sample_rates=22050:channel_layouts=mono[a{i}];" for i, l in enumerate(labels))
    fc += "".join(f"[a{i}]" for i in range(len(plan))) + f"concat=n={len(plan)}:v=0:a=1[o]"
    subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *inputs, "-filter_complex", fc, "-map", "[o]", str(path)], check=True)
    return probe_duration(path)


def test_detects_leading_trailing_and_internal_pauses(tmp_path):
    wav = tmp_path / "a.wav"
    dur = make_audio(wav, [("sil", 0.4), ("tone", 1.0), ("sil", 0.5), ("tone", 1.0), ("sil", 0.3)])
    segs = voiced_segments(detect_silences(wav, dur), dur)
    assert len(segs) == 2
    assert segs[0][0] == pytest.approx(0.4, abs=0.06) and segs[0][1] == pytest.approx(1.4, abs=0.06)
    assert segs[1][0] == pytest.approx(1.9, abs=0.06) and segs[1][1] == pytest.approx(2.9, abs=0.06)


def test_words_break_on_the_pause_and_fill_voiced_span(tmp_path):
    wav = tmp_path / "a.wav"
    dur = make_audio(wav, [("sil", 0.4), ("tone", 1.0), ("sil", 0.5), ("tone", 1.0), ("sil", 0.3)])
    spans = audio_word_spans("one two three four", wav, dur)
    assert [s[0] for s in spans] == ["one", "two", "three", "four"]
    segs = voiced_segments(detect_silences(wav, dur), dur)
    # first word starts where speech starts, last ends where it ends
    assert spans[0][1] == pytest.approx(segs[0][0], abs=1e-6)
    assert spans[-1][2] == pytest.approx(segs[1][1], abs=1e-6)
    # the break between "two" and "three" falls on the pause
    assert spans[1][2] == pytest.approx(segs[0][1], abs=1e-6)
    assert spans[2][1] == pytest.approx(segs[1][0], abs=1e-6)
    assert spans[1][2] < spans[2][1] - 0.4  # pause is not covered by any word
    # durations sum to the voiced span; no overlap
    assert sum(b - a for _, a, b in spans) == pytest.approx(sum(b - a for a, b in segs), abs=1e-6)
    assert all(x[2] <= y[1] + 1e-9 for x, y in zip(spans, spans[1:]))


def test_pure_silence_falls_back_to_proportional(tmp_path):
    wav = tmp_path / "s.wav"
    dur = make_audio(wav, [("sil", 1.5)])
    assert audio_word_spans("hello there", wav, dur) is None
    w = audio_word_timings("hello there", wav, 3.0, dur)
    assert w[0].start == 3.0 and w[-1].end == pytest.approx(4.5)


def test_more_segments_than_words_and_syllables():
    out = align_words(["a", "b"], [(0, 1), (2, 3), (4, 5)])
    assert len(out) == 2 and all(0 <= s < e <= 5 for _, s, e in out)
    assert syllables("result") == 2 and syllables("the") == 1 and syllables("2026") == 1


def test_karaoke_ass_stays_within_scene_bounds(tmp_path):
    wav = tmp_path / "a.wav"
    dur = make_audio(wav, [("sil", 0.3), ("tone", 1.2), ("sil", 0.6), ("tone", 1.2), ("sil", 0.2)])
    start = 5.0
    words = audio_word_timings("Lead with the result then show proof", wav, start, dur)
    assert words[0].start >= start and words[-1].end <= start + dur + 1e-9
    chunks = chunk_words(words, 3, 28)
    ass = build_ass(chunks, [])
    for m in re.finditer(r"Dialogue: 0,(\d+):(\d+):(\d+)\.(\d+),(\d+):(\d+):(\d+)\.(\d+),Caption", ass):
        h1, m1, s1, c1, h2, m2, s2, c2 = map(int, m.groups())
        a, b = h1 * 3600 + m1 * 60 + s1 + c1 / 100, h2 * 3600 + m2 * 60 + s2 + c2 / 100
        assert start - 0.01 <= a < b <= start + dur + 0.01
    # karaoke centiseconds per chunk (including pause holds) equal the chunk length
    for line in ass.splitlines():
        if line.startswith("Dialogue: 0"):
            cs = sum(int(x) for x in re.findall(r"\\k(\d+)", line))
            t = re.findall(r"(\d+):(\d+):(\d+)\.(\d+)", line)[:2]
            a, b = [int(h) * 360000 + int(mi) * 6000 + int(s) * 100 + int(c) for h, mi, s, c in t]
            assert abs(cs - (b - a)) <= len(chunks) + 3
