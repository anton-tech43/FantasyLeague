"""test_validate_calls.py: the `lineTemplate` rules of validate_calls.py, refused and allowed.

    python3 tools/myturn/test_validate_calls.py

validate_content.py proves the shipped content passes; this proves the rules
still fail what they are there to fail.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import validate_calls as v  # noqa: E402

errs: list = []


def run(call: dict) -> list:
    errs.clear()
    v.check_template(call, where="t", err=errs.append, check_idiom=lambda w, x: None)
    return list(errs)


goal = {"kind": "goal", "side": "them"}
assert run({"line": "x", "lineTemplate": "Nobody told {oppStar}.", "trigger": goal}), "oppStar on a goal trigger passed"
assert not run({"line": "x", "lineTemplate": "Nothing in. {oppStar} is quiet.", "trigger": {"kind": "halftime", "conceded": 0}})
assert run({"line": "x", "lineTemplate": "No placeholder here at all.", "trigger": goal}), "no placeholder passed"
assert run({"line": "x", "lineTemplate": "Against {him} today.", "trigger": goal}), "unknown placeholder passed"
assert run({"line": "x", "lineTemplate": "Against Liverpool today.", "trigger": goal}), "a literal club passed"
assert run({"line": "x", "lineTemplate": "Against {opp} and a very long way past the cap of fifty.", "trigger": goal}), "too long passed"
print("validate_calls lineTemplate rules: ok")
