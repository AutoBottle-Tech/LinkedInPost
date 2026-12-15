from video.bucket_lifecycle import PREFIX, analyze, desired_rule, run


class FakeBucket:
    def __init__(self, rules):
        self.lifecycle_rules = rules
        self.patched = 0

    def patch(self):
        self.patched += 1


def delete(age=30, **cond):
    return {"action": {"type": "Delete"}, "condition": {"age": age, **cond}}


def test_desired_rule():
    r = desired_rule()
    assert r["condition"] == {"age": 14, "matchesPrefix": [PREFIX]} and r["action"]["type"] == "Delete"


def test_whole_bucket_delete_is_dangerous():
    rep = analyze([delete()])
    assert len(rep.dangerous) == 1 and not rep.safe


def test_unrelated_prefix_is_safe_and_preserved():
    other = delete(matchesPrefix=["images/"])
    rep = analyze([other])
    assert rep.safe and rep.merged == [other, desired_rule()]


def test_overlapping_prefixes_conflict():
    assert analyze([delete(matchesPrefix=["video-"])]).conflicting
    assert analyze([delete(matchesPrefix=["video-renders/abc/"])]).conflicting


def test_non_delete_whole_bucket_rule_ignored():
    rep = analyze([{"action": {"type": "SetStorageClass", "storageClass": "NEARLINE"}, "condition": {"age": 5}}])
    assert rep.safe


def test_already_present_is_idempotent():
    b = FakeBucket([desired_rule()])
    out = []
    assert run(b, apply=True, out=out.append) == 0
    assert b.patched == 0


def test_dry_run_never_patches():
    b = FakeBucket([])
    assert run(b, out=lambda m: None) == 0 and b.patched == 0


def test_apply_refuses_on_conflict_unless_force():
    b = FakeBucket([delete()])
    assert run(b, apply=True, out=lambda m: None) == 1 and b.patched == 0
    assert run(b, apply=True, force=True, out=lambda m: None) == 0
    assert b.patched == 1 and desired_rule() in b.lifecycle_rules and len(b.lifecycle_rules) == 2


def test_apply_safe_adds_rule():
    b = FakeBucket([delete(matchesPrefix=["images/"])])
    assert run(b, apply=True, out=lambda m: None) == 0 and b.patched == 1
