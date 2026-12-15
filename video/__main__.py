from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from .render import render
from .schema import VideoScript
from .validate import has_errors, validate_script


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m video", description="Script JSON -> video")
    sub = ap.add_subparsers(dest="cmd", required=True)
    v = sub.add_parser("validate", help="validate a VideoScript JSON file")
    v.add_argument("script", type=Path)
    r = sub.add_parser("render", help="render master + variants + QA + manifest")
    r.add_argument("script", type=Path)
    r.add_argument("--out", type=Path, required=True)
    r.add_argument("--tts", default="espeak", choices=["espeak", "silent", "openai"])
    r.add_argument("--font", default="DejaVu Sans")
    r.add_argument("--allow-qa-fail", action="store_true", help="exit 0 even if QA fails (still writes qa.json)")
    j = sub.add_parser("job", help="run a Worker-dispatched render job (reads spec and ids from env)")
    j.add_argument("--out", type=Path, default=Path("video/out"))
    j.add_argument("--tts", default=os.environ.get("VIDEO_TTS_PROVIDER") or "espeak", choices=["espeak", "silent", "openai"])
    sub.add_parser("schema", help="print the JSON Schema for VideoScript")
    args = ap.parse_args(argv)

    if args.cmd == "schema":
        print(json.dumps(VideoScript.model_json_schema(), indent=2))
        return 0
    if args.cmd == "validate":
        issues = validate_script(VideoScript.model_validate_json(args.script.read_text()))
        for i in issues:
            print(i)
        print("INVALID" if has_errors(issues) else "OK")
        return 1 if has_errors(issues) else 0
    if args.cmd == "job":
        from .remote import run_job

        # Spec and ids arrive via env (from the dispatch payload), never interpolated into a shell command.
        status = run_job(
            os.environ["RENDER_SPEC"], os.environ["RENDER_JOB_ID"], os.environ["RENDER_OUTPUT_PREFIX"], args.out, args.tts,
            callback_url=os.environ["VITE_WORKER_URL"].rstrip("/") + "/internal/render-callback",
            secret=os.environ["RENDER_CALLBACK_SECRET"], gha_run_id=os.environ.get("GITHUB_RUN_ID", ""),
        )
        print(f"job finished: {status}")
        return 0 if status in ("ready", "qa_failed") else 1
    m = render(args.script, args.out, tts=args.tts, font=args.font)
    print(json.dumps({"duration_s": m["duration_s"], "qa_passed": m["qa_passed"], "outputs": list(m["outputs"])}, indent=2))
    return 0 if (m["qa_passed"] or args.allow_qa_fail) else 2


if __name__ == "__main__":
    sys.exit(main())
