"""GCS lifecycle safety for rendered videos.

Renders live under ``video-renders/`` and are served through 7 day signed URLs, so objects there are
deleted after 14 days. The bucket is shared with the image archive, so before applying anything this module
checks that no EXISTING Delete rule could match ``video-renders/`` (a rule without ``matchesPrefix`` applies
to the whole bucket and could delete renders early, or the image archive) and refuses to apply otherwise.

The logic is pure: it works on plain rule dicts in the shape google-cloud-storage exposes through
``bucket.lifecycle_rules`` (``{"action": {"type": ...}, "condition": {...}}``), so it is unit-tested with fakes.
Not verified against a live bucket from this repo's sandbox.
"""
from __future__ import annotations

import json
import os
from dataclasses import dataclass, field

PREFIX = "video-renders/"
RETENTION_DAYS = 14  # signed URLs last 7 days (remote.SIGNED_URL_TTL); keep objects twice as long


def desired_rule() -> dict:
    return {"action": {"type": "Delete"},
            "condition": {"age": RETENTION_DAYS, "matchesPrefix": [PREFIX]}}


@dataclass
class Report:
    dangerous: list[dict] = field(default_factory=list)  # whole-bucket Delete rules
    conflicting: list[dict] = field(default_factory=list)  # prefix-overlapping Delete rules, not ours
    already_present: bool = False
    merged: list[dict] = field(default_factory=list)  # full rule list to write

    @property
    def safe(self) -> bool:
        return not self.dangerous and not self.conflicting


def _is_delete(rule: dict) -> bool:
    return (rule.get("action") or {}).get("type") == "Delete"


def _prefixes(rule: dict) -> list[str]:
    cond = rule.get("condition") or {}
    return list(cond.get("matchesPrefix") or [])


def _same(rule: dict, want: dict) -> bool:
    return _is_delete(rule) and _prefixes(rule) == [PREFIX] and (rule.get("condition") or {}).get("age") == RETENTION_DAYS \
        and set((rule.get("condition") or {})) <= {"age", "matchesPrefix"}


def analyze(existing: list[dict]) -> Report:
    """Classify existing rules. Only Delete rules are dangerous: other actions cannot remove objects."""
    want = desired_rule()
    rep = Report()
    for rule in existing:
        if _same(rule, want):
            rep.already_present = True
            continue
        if not _is_delete(rule):
            continue
        prefixes = _prefixes(rule)
        if not prefixes:
            rep.dangerous.append(rule)
        elif any(p.startswith(PREFIX) or PREFIX.startswith(p) for p in prefixes):
            rep.conflicting.append(rule)
    rep.merged = list(existing) + ([] if rep.already_present else [want])
    return rep


def format_report(rep: Report, existing: list[dict]) -> str:
    lines = [f"existing rules: {len(existing)}", "desired rule: " + json.dumps(desired_rule())]
    for r in rep.dangerous:
        lines.append("DANGEROUS (no matchesPrefix, applies to the whole bucket incl. renders and image archive): " + json.dumps(r))
    for r in rep.conflicting:
        lines.append("CONFLICT (Delete rule overlapping " + PREFIX + "): " + json.dumps(r))
    if rep.already_present:
        lines.append("desired rule already present: nothing to add")
    lines.append("SAFE" if rep.safe else "UNSAFE")
    return "\n".join(lines)


def run(bucket, *, apply: bool = False, force: bool = False, out=print) -> int:
    """bucket: object with ``lifecycle_rules`` (iterable of dicts, assignable) and ``patch()``."""
    existing = [dict(r) for r in bucket.lifecycle_rules]
    rep = analyze(existing)
    out(format_report(rep, existing))
    if not apply:
        out("dry run: nothing changed (use --apply)")
        return 0 if rep.safe else 1
    if not rep.safe and not force:
        out("refusing to apply: unsafe existing rules (review them, or pass --force)")
        return 1
    if rep.already_present:
        out("nothing to apply")
        return 0
    bucket.lifecycle_rules = rep.merged
    bucket.patch()
    out("applied")
    return 0


def bucket_from_env():
    from google.cloud import storage

    client = storage.Client.from_service_account_info(json.loads(os.environ["GOOGLE_CREDENTIALS_JSON"]))
    return client.get_bucket(os.environ["GOOGLE_CLOUD_STORAGE_BUCKET"])
