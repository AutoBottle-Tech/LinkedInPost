import json
from pathlib import Path

import pytest

from video.remote import run_job, sign_callback, upload_outputs

# Cross-language vector: worker/src/render/render.test.ts asserts the same value.
VECTOR = "t=1800000000,v1=d9d51f6a4d14bd3bdd8bbca91dc50d7d0623554ebdf5c41604207bd109e60e91"


def test_signature_matches_the_worker_vector():
    assert sign_callback("s", "body", 1800000000) == VECTOR


class FakeBlob:
    def __init__(self, name, store):
        self.name, self.store = name, store

    def upload_from_filename(self, path):
        self.store[self.name] = Path(path).read_bytes()

    def generate_signed_url(self, **kw):
        assert kw["version"] == "v4" and kw["method"] == "GET"
        return f"https://signed.example/{self.name}"


class FakeBucket:
    name = "bkt"

    def __init__(self):
        self.store = {}

    def blob(self, name):
        return FakeBlob(name, self.store)


def make_result(tmp_path, qa_passed=True):
    res = tmp_path / "result"
    res.mkdir(parents=True)
    (res / "master.mp4").write_bytes(b"video")
    (res / "manifest.json").write_text("{}")
    (res / "qa.json").write_text(json.dumps({"passed": qa_passed, "failed": [] if qa_passed else ["loudness"]}))
    return {"qa_passed": qa_passed}


def test_upload_only_under_video_renders_prefix(tmp_path):
    make_result(tmp_path)
    with pytest.raises(ValueError):
        upload_outputs(tmp_path / "result", "linkedin-images/x", FakeBucket())
    b = FakeBucket()
    out = upload_outputs(tmp_path / "result", "video-renders/job1", b)
    assert set(b.store) == {"video-renders/job1/master.mp4", "video-renders/job1/manifest.json", "video-renders/job1/qa.json"}
    assert out["master.mp4"]["signed_url"].startswith("https://signed.example/")
    assert out["master.mp4"]["bytes"] == 5


def run(tmp_path, render_fn, bucket=None):
    calls = []
    status = None
    try:
        status = run_job("{}", "job1", "video-renders/job1", tmp_path, "espeak", callback_url="https://w/cb", secret="x",
                         gha_run_id="9", bucket=bucket or FakeBucket(), render_fn=render_fn,
                         post=lambda url, secret, payload: calls.append(payload))
    except Exception as exc:
        return calls, exc
    return calls, status


def test_topic_job_drafts_script_before_rendering(tmp_path):
    from video.schema import VideoScript
    import json as _json
    example = _json.loads((Path(__file__).parent.parent / "examples" / "reel_short.example.json").read_text())
    seen = {}

    def render_fn(spec_path, out, **k):
        seen["spec"] = Path(spec_path).read_text()
        return make_result(tmp_path)

    status = run_job("", "job1", "video-renders/job1", tmp_path, "espeak", callback_url="https://w/cb", secret="x",
                     bucket=FakeBucket(), render_fn=render_fn, post=lambda *a: None,
                     topic="retries", profile="reel_short", llm=lambda prompt: _json.dumps(example))
    assert status == "ready"
    VideoScript.model_validate_json(seen["spec"])


def test_ready_flow_sends_rendering_then_ready_with_outputs(tmp_path):
    calls, status = run(tmp_path, lambda *a, **k: make_result(tmp_path))
    assert status == "ready"
    assert [c["status"] for c in calls] == ["rendering", "ready"]
    assert calls[1]["outputs"]["master.mp4"]["gcs_uri"] == "gs://bkt/video-renders/job1/master.mp4"
    assert calls[1]["qa"]["passed"] is True and calls[1]["gha_run_id"] == "9"


def test_qa_failure_is_reported_as_qa_failed(tmp_path):
    calls, status = run(tmp_path, lambda *a, **k: make_result(tmp_path, qa_passed=False))
    assert status == "qa_failed" and calls[-1]["qa"]["failed"] == ["loudness"]


def test_exception_reports_failed_and_reraises(tmp_path):
    def boom(*a, **k):
        raise RuntimeError("ffmpeg exploded")

    calls, exc = run(tmp_path, boom)
    assert isinstance(exc, RuntimeError)
    assert [c["status"] for c in calls] == ["rendering", "failed"]
    assert "ffmpeg exploded" in calls[-1]["error"]
