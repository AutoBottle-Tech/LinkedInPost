from __future__ import annotations

import argparse
import json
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
    m = render(args.script, args.out, tts=args.tts, font=args.font)
    print(json.dumps({"duration_s": m["duration_s"], "qa_passed": m["qa_passed"], "outputs": list(m["outputs"])}, indent=2))
    return 0 if (m["qa_passed"] or args.allow_qa_fail) else 2


if __name__ == "__main__":
    sys.exit(main())
