"""Idea -> VideoScript. An LLM drafts the script; the deterministic validator is the judge.

Loop: draft -> parse -> validate -> on errors, send the exact validation messages back and ask for a
corrected script (max attempts), so nothing unvalidated ever reaches the (paid) render stage.
The LLM call is injectable; the default calls the Gemini REST API with GEMINI_API_KEY.
"""
from __future__ import annotations

import json
import os
import re
import uuid
from pathlib import Path
from typing import Callable

from pydantic import ValidationError

from .profiles import PROFILES
from .schema import VideoScript
from .validate import Issue, has_errors, validate_script

ROOT = Path(__file__).resolve().parent.parent
KNOWLEDGE_DIR = ROOT / "generation-worker" / "src" / "modules" / "video-script" / "knowledge"
EXAMPLE = ROOT / "video" / "examples" / "reel_short.example.json"
MAX_ATTEMPTS = 3

LLM = Callable[[str], str]


class ScriptGenerationError(RuntimeError):
    def __init__(self, message: str, last_issues: list[str]):
        super().__init__(message)
        self.last_issues = last_issues


def load_knowledge() -> str:
    parts = []
    for name in ("profiles.md", "hook-formulas.md", "pacing-and-structure.md"):
        path = KNOWLEDGE_DIR / name
        if path.exists():
            parts.append(f"--- {name} ---\n{path.read_text().strip()}")
    return "\n\n".join(parts)


def build_prompt(topic: str, profile: str, angle: str = "", channels: list[str] | None = None, goal: str = "reach") -> str:
    p = PROFILES[profile]
    example = EXAMPLE.read_text().strip()
    return f"""You write short-form video scripts as strict JSON for an automated renderer.

{load_knowledge()}

## Brief
Topic: {topic}
Angle: {angle or "choose the sharpest angle"}
Profile: {profile} ({p.min_duration_s}-{p.max_duration_s}s, scene max {p.scene_max_s}s, {p.words_per_sec} spoken words per second max)
Channels: {", ".join(channels or ["instagram", "telegram", "whatsapp"])}
Goal: {goal}

## Output rules
* Output ONLY one JSON object, no prose, no code fences.
* It must match the shape of the example below exactly (same keys, no extra keys). Allowed visual.type is "kinetic_text" only.
* Scenes are contiguous (start_s of each equals end_s of the previous, first starts at 0) and sum to target.duration_s.
* Scene 1 role "hook", ends by 3.0s, has on_screen_text. Last scene role "cta", exactly one cta, cta.scene_id is its id.
* Do not invent statistics. Do not include numbers with %, x, k or million unless you add a stats[] entry with illustrative=true.
* Voiceover for a scene must fit its duration at the speaking rate above (words / seconds).
* id must be a short lowercase slug.

## Example
{example}
"""


def extract_json(text: str) -> dict:
    """Pull a JSON object out of an LLM reply, tolerating code fences and surrounding prose."""
    t = text.strip()
    fenced = re.search(r"```(?:json)?\s*(\{.*\})\s*```", t, re.S)
    if fenced:
        t = fenced.group(1)
    else:
        start, end = t.find("{"), t.rfind("}")
        if start == -1 or end <= start:
            raise ValueError("no JSON object found in the reply")
        t = t[start : end + 1]
    value = json.loads(t)
    if not isinstance(value, dict):
        raise ValueError("reply JSON is not an object")
    return value


def _repair_prompt(base: str, previous: str, problems: list[str]) -> str:
    listed = "\n".join(f"* {p}" for p in problems)
    return f"""{base}

## Your previous attempt failed validation
Previous JSON:
{previous}

Problems (fix every one; keep what already works):
{listed}

Return the full corrected JSON object only."""


def generate_script(
    topic: str,
    profile: str = "reel_short",
    *,
    llm: LLM,
    angle: str = "",
    channels: list[str] | None = None,
    goal: str = "reach",
    max_attempts: int = MAX_ATTEMPTS,
) -> tuple[VideoScript, list[Issue]]:
    """Return a validated script and its non-blocking warnings, or raise ScriptGenerationError."""
    if profile not in PROFILES:
        raise ValueError(f"unknown profile {profile!r}")
    base = build_prompt(topic, profile, angle, channels, goal)
    prompt, last_problems, reply = base, [], ""
    for _ in range(max_attempts):
        reply = llm(prompt)
        try:
            data = extract_json(reply)
            data.setdefault("id", f"{re.sub(r'[^a-z0-9]+', '-', topic.lower()).strip('-')[:40] or 'video'}-{uuid.uuid4().hex[:6]}")
            data["profile"] = profile  # the brief decides the profile, not the model
            script = VideoScript.model_validate(data)
        except (ValueError, ValidationError) as exc:
            last_problems = [f"invalid JSON or schema: {str(exc)[:600]}"]
            prompt = _repair_prompt(base, reply[:6000], last_problems)
            continue
        issues = validate_script(script)
        if not has_errors(issues):
            return script, [i for i in issues if i.level == "warn"]
        last_problems = [str(i) for i in issues if i.level == "error"]
        prompt = _repair_prompt(base, json.dumps(data, indent=1)[:6000], last_problems)
    raise ScriptGenerationError(f"no valid script after {max_attempts} attempts", last_problems)


def gemini_llm(model: str | None = None, api_key: str | None = None) -> LLM:
    """Default LLM: Gemini REST. UNTESTED against the live API (no key in the dev sandbox)."""
    import requests

    key = api_key or os.environ.get("GEMINI_API_KEY", "")
    if not key:
        raise RuntimeError("GEMINI_API_KEY is not set")
    name = model or os.environ.get("GOOGLE_MODEL") or "gemini-2.5-flash"

    def call(prompt: str) -> str:
        r = requests.post(
            f"https://generativelanguage.googleapis.com/v1beta/models/{name}:generateContent",
            headers={"x-goog-api-key": key, "Content-Type": "application/json"},
            json={"contents": [{"parts": [{"text": prompt}]}],
                  "generationConfig": {"temperature": 0.7, "responseMimeType": "application/json"}},
            timeout=120,
        )
        r.raise_for_status()
        return r.json()["candidates"][0]["content"]["parts"][0]["text"]

    return call
