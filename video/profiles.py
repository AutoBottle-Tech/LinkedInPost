"""Profile values live here as config, not scattered through the code.

Numbers come from docs/video-pipeline-research.md section 4. Speaking rates and
safe-zone values are working defaults (general practice, unverified): tune per channel.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Profile:
    name: str
    min_duration_s: float
    max_duration_s: float
    scene_max_s: float
    words_per_sec: float
    caption_max_chars: int
    caption_max_words: int
    onscreen_max_chars: int
    hook_text_max_words: int
    spoken_hook_max_words: int
    cta_types: tuple[str, ...]


PROFILES: dict[str, Profile] = {
    "reel_short": Profile(
        name="reel_short",
        min_duration_s=12,
        max_duration_s=30,
        scene_max_s=4,
        words_per_sec=2.7,
        caption_max_chars=28,
        caption_max_words=5,
        onscreen_max_chars=42,
        hook_text_max_words=8,
        spoken_hook_max_words=10,
        cta_types=("send", "save"),
    ),
    "linkedin_b2b": Profile(
        name="linkedin_b2b",
        min_duration_s=30,
        max_duration_s=75,
        scene_max_s=6,
        words_per_sec=2.4,
        caption_max_chars=36,
        caption_max_words=6,
        onscreen_max_chars=60,
        hook_text_max_words=10,
        spoken_hook_max_words=14,
        cta_types=("comment", "follow"),
    ),
}

# Phrases that waste the first 3 seconds (research doc section 4).
BANNED_OPENERS = (
    "hi guys",
    "hey guys",
    "hello everyone",
    "today i'll",
    "today i will",
    "in today's fast-paced world",
    "welcome back",
)

# Render constants (master is always 9:16; variants are derived by FFmpeg).
MASTER_W, MASTER_H = 1080, 1920
MASTER_FPS = 30
HOOK_MAX_END_S = 3.0
DURATION_TOLERANCE_S = 0.5

# QA thresholds: starting values, tune per channel.
LOUDNESS_TARGET_LUFS = -14.0
LOUDNESS_TOLERANCE_LU = 2.0
TRUE_PEAK_MAX_DBTP = -1.0
WHATSAPP_MAX_BYTES = 16 * 1024 * 1024
TELEGRAM_MAX_BYTES = 50 * 1024 * 1024  # default Bot API limit for uploads (core.telegram.org/bots/api)

# Caption/on-screen layout on the 1080x1920 master. Bottom margin keeps captions
# clear of platform UI chrome (value is a working default, unverified per platform).
CAPTION_MARGIN_V = 460
ONSCREEN_MARGIN_V = 1000
# The 4:5 LinkedIn variant is a centre crop (1080x1350) of the master; everything must survive it.
LINKEDIN_CROP_H = 1350
LINKEDIN_CROP_Y = (MASTER_H - LINKEDIN_CROP_H) // 2  # 285

# Brand palette for kinetic-text backgrounds: (c0, c1) per scene, cycled.
PALETTE: list[tuple[str, str]] = [
    ("0x0A66C2", "0x0B2545"),
    ("0x1B1B3A", "0x693668"),
    ("0x0B2545", "0x13315C"),
    ("0x2D1E2F", "0x7B2D26"),
]
