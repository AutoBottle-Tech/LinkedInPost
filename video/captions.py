"""Word timing and ASS caption generation.

Timing source: `audio_word_timings` measures the real per-line audio with ffmpeg silencedetect
(leading/trailing silence, internal pauses) and spreads words over the voiced span, snapped to
the pauses (see alignment.py). If the audio has no detectable speech it falls back to
`word_timings`, which spreads words over the whole line by length. Neither is forced alignment;
the research doc's WhisperX is the upgrade path (model downloads are not reachable here).
"""
from __future__ import annotations

import re
from dataclasses import dataclass

from .profiles import CAPTION_MARGIN_V, LINKEDIN_CROP_Y, MASTER_H, MASTER_W, ONSCREEN_MARGIN_V

# Top text must sit inside the 4:5 centre crop, with a margin.
ONSCREEN_TOP_MARGIN_V = LINKEDIN_CROP_Y + 60


@dataclass(frozen=True)
class Word:
    text: str
    start: float
    end: float


def word_timings(text: str, start: float, duration: float) -> list[Word]:
    words = [w for w in re.split(r"\s+", text.strip()) if w]
    if not words or duration <= 0:
        return []
    weights = [len(w) + 1 for w in words]
    total = sum(weights)
    out, t = [], start
    for w, wt in zip(words, weights):
        d = duration * wt / total
        out.append(Word(w, t, t + d))
        t += d
    return out


def audio_word_timings(text: str, wav, start: float, duration: float) -> list[Word]:
    """Word timings from the actual audio of one line; `start` is the line's offset in the video."""
    from .alignment import audio_word_spans

    try:
        spans = audio_word_spans(text, wav, duration)
    except Exception:  # ffmpeg trouble must never break a render; use the proportional estimate
        spans = None
    if not spans:
        return word_timings(text, start, duration)
    return [Word(w, start + a, start + min(b, duration)) for w, a, b in spans]


def chunk_words(words: list[Word], max_words: int, max_chars: int) -> list[list[Word]]:
    chunks: list[list[Word]] = []
    cur: list[Word] = []
    for w in words:
        trial = " ".join(x.text for x in cur + [w])
        if cur and (len(cur) >= max_words or len(trial) > max_chars):
            chunks.append(cur)
            cur = []
        cur.append(w)
    if cur:
        chunks.append(cur)
    return chunks


def _ts(t: float) -> str:
    cs = int(round(t * 100))
    h, rem = divmod(cs, 360000)
    m, rem = divmod(rem, 6000)
    s, c = divmod(rem, 100)
    return f"{h}:{m:02d}:{s:02d}.{c:02d}"


def _esc(text: str) -> str:
    return text.replace("\\", "").replace("{", "(").replace("}", ")").replace("\n", " ")


def build_ass(
    chunks: list[list[Word]],
    onscreen: list[tuple[float, float, str, str]],
    highlight: bool = True,
    font: str = "DejaVu Sans",
) -> str:
    """ASS file with a Caption style (karaoke word highlight) and an OnScreen style (kinetic text)."""
    head = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {MASTER_W}
PlayResY: {MASTER_H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,{font},72,&H0000E5FF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,6,2,2,80,80,{CAPTION_MARGIN_V},1
Style: OnScreen,{font},96,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,7,3,8,90,90,{ONSCREEN_MARGIN_V},1
Style: OnScreenTop,{font},84,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,7,3,8,90,90,{ONSCREEN_TOP_MARGIN_V},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    lines = []
    for start, end, text, pos in onscreen:
        style = "OnScreenTop" if pos == "top" else "OnScreen"
        lines.append(f"Dialogue: 1,{_ts(start)},{_ts(end)},{style},,0,0,0,,{{\\fad(150,100)}}{_esc(text)}")
    for chunk in chunks:
        s, e = chunk[0].start, chunk[-1].end
        if highlight:
            parts, prev_end = [], chunk[0].start
            for w in chunk:
                gap = int(round((w.start - prev_end) * 100))
                if gap > 0:  # a pause inside the chunk: hold the highlight so words stay in sync
                    parts.append(f"{{\\k{gap}}}")
                parts.append(f"{{\\k{max(1, int(round((w.end - w.start) * 100)))}}}{_esc(w.text)} ")
                prev_end = w.end
            body = "".join(parts).strip()
        else:
            body = _esc(" ".join(w.text for w in chunk))
        lines.append(f"Dialogue: 0,{_ts(s)},{_ts(e)},Caption,,0,0,0,,{body}")
    return head + "\n".join(lines) + "\n"


def build_srt(chunks: list[list[Word]]) -> str:
    def ts(t: float) -> str:
        ms = int(round(t * 1000))
        h, ms = divmod(ms, 3600000)
        m, ms = divmod(ms, 60000)
        s, ms = divmod(ms, 1000)
        return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"

    out = []
    for i, chunk in enumerate(chunks, 1):
        out.append(f"{i}\n{ts(chunk[0].start)} --> {ts(chunk[-1].end)}\n{' '.join(w.text for w in chunk)}\n")
    return "\n".join(out)
