#!/usr/bin/env python3
"""Validate ios/GoalDigger/Resources/ClubHistory/*.json (module club_history).

Run: python3 tools/myturn/validate_club_history.py   (exit 0 = all files pass)

Checks the shape ios/GoalDigger/Models/ClubHistory.swift decodes, the section
sizes in docs/PLAN_2026-12-16.md (D), that every honour count equals its year
list, ten finishes, a story (3-5 sentences, under 420 characters), an ask and a
follow_up (both questions) on every moment and legend, no em or en dashes, and
none of the present-tense superlatives CONTENT_PRINCIPLES.md section 3 bans.
"""
import json, pathlib, re, sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
DIR = ROOT / "ios/GoalDigger/Resources/ClubHistory"
BANNED = re.compile(r"\b(only|last|most|record|latest|newest|all-time|never|still)\b", re.I)
SEASON = re.compile(r"^\d{4}-\d{2}$")
DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
SENTENCE_END = re.compile(r"[.!?](?:\s|$)")


def told(kind, item):
    """story, ask and follow_up: the opened row of a moment or a legend."""
    errs, name = [], f"{kind} {item.get('title') or item.get('name')}"
    story = (item.get("story") or "").strip()
    n = len(SENTENCE_END.findall(story))
    if not 3 <= n <= 5: errs.append(f"{name}: story has {n} sentences, wants 3-5")
    if len(story) >= 420: errs.append(f"{name}: story is {len(story)} characters, wants under 420")
    for k in ("ask", "follow_up"):
        if not (item.get(k) or "").strip().endswith("?"): errs.append(f"{name}: {k} must be a question ending in '?'")
    if "image" in item and not (isinstance(item["image"], str) and item["image"]):
        errs.append(f"{name}: image must be a non-empty asset name")
    return errs


def check(path):
    errs = []
    d = json.loads(path.read_text())
    need = {"club": str, "content_version": str, "verified_at": str, "teaser": str,
            "story": list, "eras": list, "moments": list, "legends": list,
            "honours": list, "finishes": list, "sources": list}
    for k, t in need.items():
        if not isinstance(d.get(k), t):
            errs.append(f"{k}: missing or not {t.__name__}")
    if errs:
        return errs
    if d["club"] != path.stem: errs.append("club does not match the file name")
    if not DATE.match(d["verified_at"]): errs.append("verified_at is not YYYY-MM-DD")
    if len(d["story"]) != 5: errs.append(f"story has {len(d['story'])} lines, wants 5")
    if not 6 <= len(d["eras"]) <= 8: errs.append(f"{len(d['eras'])} eras, wants 6-8")
    if not 8 <= len(d["moments"]) <= 10: errs.append(f"{len(d['moments'])} moments, wants 8-10")
    if not 8 <= len(d["legends"]) <= 10: errs.append(f"{len(d['legends'])} legends, wants 8-10")
    for e in d["eras"]:
        if not (e.get("years") and e.get("name") and len(e.get("lines", [])) == 2):
            errs.append(f"era {e.get('name')}: needs years, name and two lines")
    for m in d["moments"]:
        if not DATE.match(m.get("date", "")): errs.append(f"moment {m.get('title')}: bad date")
        if not m.get("title"): errs.append(f"moment {m.get('date')}: needs a title")
        errs += told("moment", m)
    for l in d["legends"]:
        if not all(l.get(k) for k in ("name", "years", "role", "why")):
            errs.append(f"legend {l.get('name')}: needs name, years, role, why")
        errs += told("legend", l)
    for h in d["honours"]:
        if h.get("count") != len(h.get("years", [])):
            errs.append(f"honour {h.get('competition')}: count {h.get('count')} != {len(h.get('years', []))} years")
    if len(d["finishes"]) != 10: errs.append(f"{len(d['finishes'])} finishes, wants 10")
    for f in d["finishes"]:
        if not SEASON.match(f.get("season", "")) or not isinstance(f.get("position"), int) or not 1 <= f["position"] <= 24:
            errs.append(f"finish {f}: bad season or position")
    seasons = [f.get("season") for f in d["finishes"]]
    if seasons != sorted(seasons, reverse=True): errs.append("finishes are not newest first")
    if not d["sources"] or not all(s.startswith("https://") for s in d["sources"]):
        errs.append("sources must be https URLs")

    def texts(o):
        if isinstance(o, str): yield o
        elif isinstance(o, list):
            for x in o: yield from texts(x)
        elif isinstance(o, dict):
            for k, v in o.items():
                if k not in ("sources", "image"): yield from texts(v)
    for t in texts(d):
        if "—" in t or "–" in t: errs.append(f"dash: {t[:60]}")
        if BANNED.search(t): errs.append(f"banned word '{BANNED.search(t).group(0)}': {t[:60]}")
    return errs


def main():
    files = sorted(DIR.glob("*.json"))
    if not files:
        print(f"no files in {DIR}"); return 1
    bad = 0
    for p in files:
        errs = check(p)
        print(f"{'FAIL' if errs else 'OK  '}  {p.name}")
        for e in errs: print(f"      {e}")
        bad += bool(errs)
    return bad


if __name__ == "__main__":
    sys.exit(main())
