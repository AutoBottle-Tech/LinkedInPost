"""Script validation: reject and repair BEFORE any paid generation (research doc section 4)."""
from __future__ import annotations

import math
import re
from dataclasses import dataclass

from .profiles import (
    BANNED_OPENERS,
    DURATION_TOLERANCE_S,
    HOOK_MAX_END_S,
    PROFILES,
)
from .schema import VideoScript

_STAT_RE = re.compile(r"\d[\d,.]*\s*(%|percent\b|x\b|k\b|million\b|billion\b)", re.IGNORECASE)


@dataclass(frozen=True)
class Issue:
    level: str  # "error" | "warn"
    code: str
    message: str

    def __str__(self) -> str:
        return f"[{self.level}] {self.code}: {self.message}"


def _words(text: str) -> list[str]:
    return [w for w in re.split(r"\s+", text.strip()) if w]


def validate_script(s: VideoScript) -> list[Issue]:
    p = PROFILES[s.profile]
    issues: list[Issue] = []

    def err(code: str, msg: str) -> None:
        issues.append(Issue("error", code, msg))

    def warn(code: str, msg: str) -> None:
        issues.append(Issue("warn", code, msg))

    if not s.scenes:
        err("no_scenes", "script has no scenes")
        return issues

    # Duration and structure
    total = sum(sc.end_s - sc.start_s for sc in s.scenes)
    if abs(total - s.target.duration_s) > DURATION_TOLERANCE_S:
        err("duration_mismatch", f"scene durations sum to {total:.2f}s, target is {s.target.duration_s}s")
    if not (p.min_duration_s <= s.target.duration_s <= p.max_duration_s):
        err("duration_range", f"{s.profile} needs {p.min_duration_s}-{p.max_duration_s}s, got {s.target.duration_s}s")
    prev_end = 0.0
    for sc in s.scenes:
        d = sc.end_s - sc.start_s
        if d <= 0:
            err("scene_duration", f"scene {sc.id} has non-positive duration")
        if d > p.scene_max_s + 1e-9:
            err("scene_too_long", f"scene {sc.id} is {d:.1f}s, max {p.scene_max_s}s")
        if abs(sc.start_s - prev_end) > 0.01:
            err("scene_gap", f"scene {sc.id} starts at {sc.start_s}s but previous ended at {prev_end}s")
        prev_end = sc.end_s
        wps = len(_words(sc.voiceover)) / d if d > 0 else 0
        if wps > p.words_per_sec * 1.1:
            err("vo_too_fast", f"scene {sc.id} voiceover is {wps:.2f} words/s, limit {p.words_per_sec * 1.1:.2f}")
        if sc.on_screen_text and len(sc.on_screen_text.text) > p.onscreen_max_chars:
            err("onscreen_too_long", f"scene {sc.id} on-screen text over {p.onscreen_max_chars} chars")
        if sc.visual.type in ("still", "stock"):
            if not sc.visual.asset_path:
                err("asset_missing", f"scene {sc.id} visual {sc.visual.type} needs asset_path")
            if not sc.visual.license_id:
                err("license_missing", f"scene {sc.id} {sc.visual.type} asset needs license_id")
    if len(s.scenes) > math.ceil(s.target.duration_s / 2.5):
        err("too_many_scenes", f"{len(s.scenes)} scenes for {s.target.duration_s}s (max {math.ceil(s.target.duration_s / 2.5)})")

    # Hook
    first = s.scenes[0]
    if first.role != "hook":
        err("first_not_hook", "first scene must have role 'hook'")
    if first.end_s > HOOK_MAX_END_S + 1e-9:
        err("hook_too_long", f"hook scene ends at {first.end_s}s, must be <= {HOOK_MAX_END_S}s")
    if not (first.on_screen_text and first.on_screen_text.text.strip()):
        err("hook_no_onscreen", "first scene needs on-screen text (mute-first)")
    if len(_words(s.hook.text)) > p.hook_text_max_words:
        err("hook_text_long", f"hook text over {p.hook_text_max_words} words")
    if len(_words(first.voiceover)) > p.spoken_hook_max_words:
        err("hook_vo_long", f"spoken hook over {p.spoken_hook_max_words} words")
    opener = " ".join([s.hook.text, first.voiceover, first.on_screen_text.text if first.on_screen_text else ""]).lower()
    for phrase in BANNED_OPENERS:
        if phrase in opener:
            err("banned_opener", f"first 3s contains banned phrase {phrase!r}")

    # CTA: exactly one, last, type allowed for the profile
    ctas = [sc for sc in s.scenes if sc.role == "cta"]
    if len(ctas) != 1:
        err("cta_count", f"need exactly one cta scene, found {len(ctas)}")
    elif ctas[0] is not s.scenes[-1]:
        err("cta_not_last", "cta scene must be last (after the payoff)")
    elif s.cta.scene_id != ctas[0].id:
        err("cta_scene_id", f"cta.scene_id={s.cta.scene_id} does not match cta scene {ctas[0].id}")
    if s.cta.type not in p.cta_types and s.cta.type != "link":
        warn("cta_type", f"{s.profile} usually uses {p.cta_types}, got {s.cta.type}")

    # Statistics need provenance (the LLM may hallucinate numbers)
    texts = " ".join(
        [s.hook.text] + [sc.voiceover for sc in s.scenes] + [sc.on_screen_text.text for sc in s.scenes if sc.on_screen_text]
    )
    if _STAT_RE.search(texts):
        if not s.stats:
            err("stat_no_provenance", "numeric claim found but no entry in stats[] with source or illustrative=true")
        for st in s.stats:
            if not st.source and not st.illustrative:
                err("stat_unsourced", f"stat {st.text!r} needs a source or illustrative=true")

    # Music: licensed file or generated bed, never both; files need a license
    m = s.audio.music
    if m.generated and m.asset_path:
        err("music_both", "audio.music has both generated and asset_path; choose one")
    if m.asset_path and not m.license_id:
        err("music_license", "audio.music.asset_path needs license_id")

    # Captions
    if s.captions.max_words_per_line > p.caption_max_words:
        warn("caption_words", f"max_words_per_line {s.captions.max_words_per_line} > profile {p.caption_max_words}")

    # Disclosure: synthetic voice is always on in Phase 1
    if (s.disclosure.ai_generated or s.disclosure.realistic_synthetic_media) and not s.disclosure.caption_line:
        err("disclosure_caption", "ai_generated/realistic_synthetic_media set but disclosure.caption_line is empty")

    return issues


def has_errors(issues: list[Issue]) -> bool:
    return any(i.level == "error" for i in issues)
