import copy
import json
from pathlib import Path

import pytest

from video.scriptgen import ScriptGenerationError, build_prompt, extract_json, generate_script

EXAMPLE = json.loads((Path(__file__).parent.parent / "examples" / "reel_short.example.json").read_text())


class FakeLLM:
    def __init__(self, replies):
        self.replies, self.prompts = list(replies), []

    def __call__(self, prompt):
        self.prompts.append(prompt)
        return self.replies[min(len(self.prompts) - 1, len(self.replies) - 1)]


def broken(**patch):
    d = copy.deepcopy(EXAMPLE)
    d.update(patch)
    return d


def test_extract_json_handles_fences_and_prose():
    assert extract_json('```json\n{"a": 1}\n```') == {"a": 1}
    assert extract_json('Sure! Here:\n{"a": {"b": 2}}\nHope that helps') == {"a": {"b": 2}}
    with pytest.raises(ValueError):
        extract_json("no json here")


def test_valid_reply_is_accepted_first_try_and_profile_is_forced():
    llm = FakeLLM([json.dumps(EXAMPLE)])
    script, warnings = generate_script("Hooks", "reel_short", llm=llm)
    assert len(llm.prompts) == 1 and script.profile == "reel_short" and script.scenes[0].role == "hook"


def test_missing_id_gets_a_slug_from_the_topic():
    d = copy.deepcopy(EXAMPLE)
    del d["id"]
    script, _ = generate_script("Why Hooks Matter!", llm=FakeLLM([json.dumps(d)]))
    assert script.id.startswith("why-hooks-matter-")


def test_validation_errors_are_fed_back_and_the_repair_is_accepted():
    bad = copy.deepcopy(EXAMPLE)
    bad["scenes"][0]["on_screen_text"] = None  # violates mute-first hook rule
    llm = FakeLLM([json.dumps(bad), json.dumps(EXAMPLE)])
    script, _ = generate_script("Hooks", llm=llm)
    assert len(llm.prompts) == 2
    assert "hook_no_onscreen" in llm.prompts[1] and "previous attempt failed" in llm.prompts[1]
    assert script.scenes[0].on_screen_text is not None


def test_unparseable_reply_triggers_repair_too():
    llm = FakeLLM(["I cannot do that", json.dumps(EXAMPLE)])
    generate_script("Hooks", llm=llm)
    assert len(llm.prompts) == 2 and "invalid JSON" in llm.prompts[1]


def test_gives_up_after_max_attempts_and_reports_the_issues():
    bad = copy.deepcopy(EXAMPLE)
    bad["scenes"][0]["voiceover"] = "Hi guys, welcome back to the channel today."
    llm = FakeLLM([json.dumps(bad)])
    with pytest.raises(ScriptGenerationError) as e:
        generate_script("Hooks", llm=llm, max_attempts=2)
    assert len(llm.prompts) == 2
    assert any("banned_opener" in p for p in e.value.last_issues)


def test_invented_statistic_is_rejected_not_rendered():
    bad = copy.deepcopy(EXAMPLE)
    bad["scenes"][1]["on_screen_text"]["text"] = "85% skip intros"
    with pytest.raises(ScriptGenerationError):
        generate_script("Hooks", llm=FakeLLM([json.dumps(bad)]), max_attempts=1)


def test_prompt_carries_the_knowledge_profile_and_rules():
    p = build_prompt("Hooks", "linkedin_b2b", channels=["linkedin"])
    assert "linkedin_b2b" in p and "30-75s" in p
    assert "--- hook-formulas.md ---" in p and "--- profiles.md ---" in p and "--- pacing-and-structure.md ---" in p
    assert "Do not invent statistics" in p and "ONLY one JSON object" in p


def test_unknown_profile_rejected():
    with pytest.raises(ValueError):
        generate_script("x", "nope", llm=FakeLLM(["{}"]))
