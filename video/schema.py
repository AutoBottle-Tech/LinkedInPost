"""VideoScript: the single source of truth for every pipeline stage.

Subset of the schema in docs/video-pipeline-research.md section 4. Fields for
AI visuals, talking heads and per-platform publishing are deferred to later phases.
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


Profile = Literal["reel_short", "linkedin_b2b"]
Channel = Literal["instagram", "linkedin", "telegram", "whatsapp"]
SceneRole = Literal["hook", "context", "beat", "payoff", "cta"]
HookFormula = Literal[
    "contrarian", "number", "pov", "before_after", "result_first", "question", "mistake", "in_medias_res"
]


class Idea(_Strict):
    topic: str
    angle: str = ""
    persona_id: str = ""
    goal: Literal["reach", "save", "click", "lead"] = "reach"
    source_post_id: str | None = None


class Target(_Strict):
    duration_s: float
    aspect: Literal["9:16"] = "9:16"
    fps: int = 30


class Hook(_Strict):
    formula: HookFormula
    text: str


class OnScreenText(_Strict):
    text: str
    position: Literal["center", "top"] = "center"


class Visual(_Strict):
    # Phase 1: no AI footage. Stock/still paths are local files resolved relative to the script.
    type: Literal["kinetic_text", "still", "stock"] = "kinetic_text"
    asset_path: str | None = None
    search_query: str | None = None
    camera: Literal["static", "push_in"] = "push_in"
    license_id: str | None = None  # required for stock/still assets (manifest gate)


class Scene(_Strict):
    id: int
    role: SceneRole
    start_s: float
    end_s: float
    voiceover: str = ""
    on_screen_text: OnScreenText | None = None
    visual: Visual = Field(default_factory=Visual)


class Voice(_Strict):
    provider_voice_id: str = ""
    style: str = "conversational"


class Music(_Strict):
    asset_path: str | None = None
    volume_db: float = -22.0
    duck_db: float = -14.0
    license_id: str | None = None


class Audio(_Strict):
    voice: Voice = Field(default_factory=Voice)
    music: Music = Field(default_factory=Music)


class Captions(_Strict):
    mode: Literal["burned_in"] = "burned_in"
    max_words_per_line: int = 5
    highlight: Literal["word", "none"] = "word"


class Cta(_Strict):
    type: Literal["comment", "send", "save", "follow", "link"]
    text: str
    scene_id: int


class Stat(_Strict):
    """Any numeric claim in the script needs provenance or an explicit 'illustrative' flag."""

    text: str
    source: str | None = None
    illustrative: bool = False


class Publish(_Strict):
    caption: dict[str, str] = Field(default_factory=dict)
    hashtags: list[str] = Field(default_factory=list)
    alt_text: str = ""
    cover_text: str = ""


class Disclosure(_Strict):
    ai_generated: bool = False
    realistic_synthetic_media: bool = False
    synthetic_voice: bool = True  # TTS is always synthetic; disclose per platform rules
    caption_line: str = ""


class VideoScript(_Strict):
    schema_version: Literal["1.0"] = "1.0"
    id: str
    script_version: int = 1
    profile: Profile
    channels: list[Channel]
    language: str = "en"
    idea: Idea
    target: Target
    hook: Hook
    scenes: list[Scene]
    audio: Audio = Field(default_factory=Audio)
    captions: Captions = Field(default_factory=Captions)
    cta: Cta
    stats: list[Stat] = Field(default_factory=list)
    publish: Publish = Field(default_factory=Publish)
    disclosure: Disclosure = Field(default_factory=Disclosure)
