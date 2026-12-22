#!/usr/bin/env python3
"""Turns the reviewers' answers into one record per video file, and lists what the main session must look at (REVIEW §7).

  python 2-shared/qa-kit/review/results.py read <work dir> --date <YYYY-MM-DD>            out/*.jsonl -> 3-output/<date>/review/results.jsonl
  python 2-shared/qa-kit/review/results.py decide <work dir> --date <d> <case> ok|reject "<why>"   after looking at the frames

Verdict `ok`: every code right, the page's result matches the status in assignment.json, no serious problem, a failure video's claim
shown and true. Everything else is `look`. Only the main session turns `look` into `ok` or `reject`; a status is never changed here.
The last record of a file (by sha256) counts. loom_put.py and apply_loom.py refuse a file or clip without an `ok` (gate.py).
"""
import argparse, datetime
from common import *


def outcome(answers):
    s = set(answers)
    if "not_seen" in s:
        return "fails"
    if "cant_tell" in s:
        return "unclear"
    if s == {"seen"}:
        return "works"
    return "partly tested" if "seen" in s else "not tested"


def judge(k, pg, vd):
    why, res = [n for n in k["notes"] if not n.startswith("no timeline")], None
    fail = k["status"] in FAIL
    if k["app"]:
        items = {i.get("n"): i.get("answer") for i in (pg or {}).get("items", [])}
        if set(items) != set(range(1, len(k["must_see"]) + 1)) or not set(items.values()) <= {"seen", "not_seen", "not_tried", "cant_tell"}:
            why.append("page answers missing")
        else:
            res = outcome(items.values())
            # A failure video is held by its claim (below): only a page that plainly works contradicts it.
            if (k["status"] == "❌" and res == "works") or (not fail and res != "works"):
                why.append(f"status {k['status']}, review says {res}")
    got = {**((pg or {}).get("codes") or {}), **((vd or {}).get("codes") or {})}
    bad = [f[:-4] for f, c in k["codes"].items() if (k["app"] or f[0] != "k") and str(got.get(f[:-4], got.get(f, ""))).upper() != c]
    if bad:
        why.append("not opened (wrong code): " + ", ".join(bad))
    if not vd:
        why.append("video answers missing")
    else:
        why += [f"{p.get('time')} {p.get('what')}" for p in vd.get("problems", []) if p.get("serious")]
        if fail and k["voice"]:
            c = vd.get("claim") or {}
            if c.get("shown") != "yes":
                why.append(f"problem shown: {c.get('shown')} ({c.get('why')})")
            if c.get("true") != "yes":
                why.append(f"claim true: {c.get('true')} ({c.get('why')})")
    return res, why


def path(date):
    return os.path.join(WS, "3-output", date, "review", "results.jsonl")


def put(date, rec):
    os.makedirs(os.path.dirname(path(date)), exist_ok=True)
    with open(path(date), "a", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(rec, ensure_ascii=False) + "\n")


def record(k, **x):
    return {"at": datetime.datetime.now().isoformat(timespec="seconds"), **{f: k[f] for f in ("clip", "sha256", "repo", "page", "status")},
            "file": os.path.basename(k["file"]), **x}


def read(a):
    key = rjson(os.path.join(a.work, "key.json"))
    pg, vd = {}, {}
    for f in sorted(glob.glob(os.path.join(a.work, "out", "*.jsonl")), key=os.path.getmtime):
        for n, line in enumerate(open(f, encoding="utf-8-sig"), 1):
            if line.strip():
                try:
                    x = json.loads(line)
                    (pg if f.endswith("-page.jsonl") else vd)[x["case"]] = x
                except (ValueError, KeyError) as e:
                    print("unreadable line:", os.path.basename(f), n, e)
    last = {}
    for r in jsonl(path(a.date)):
        last[r["sha256"]] = r
    n = {"ok": 0, "look": 0}
    for cid, k in key.items():
        if cid not in vd or (k["app"] and cid not in pg):  # reviewer still busy, or a pass is missing
            print("not reviewed:", cid, k["clip"])
            continue
        res, why = judge(k, pg.get(cid), vd.get(cid))
        v = "look" if why else "ok"
        n[v] += 1
        old = last.get(k["sha256"])
        if old and old.get("by") == "main session":
            continue  # already decided
        small = [f"{p.get('time')} {p.get('what')}" for p in (vd.get(cid) or {}).get("problems", []) if not p.get("serious")]
        items = [i for i in (pg.get(cid) or {}).get("items", []) if i.get("answer") != "seen"]
        if not old or (old["verdict"], old.get("why")) != (v, why):
            put(a.date, record(k, by="reviewer", verdict=v, result=res, why=why, small=small))
        if v == "look":
            print(f"\n{cid} {k['clip']} {k['status']} -> {res}")
            for w in why:
                print("   -", w)
            for i in items:
                print(f"   {i.get('n')}. {i.get('answer')} [{i.get('frame')}] {i.get('why')}")
    print("\n", n)


def decide(a):
    k = rjson(os.path.join(a.work, "key.json"))[a.case]
    put(a.date, record(k, by="main session", verdict=a.verdict, result=None, why=[a.why], small=[]))
    print(k["clip"], a.verdict)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["read", "decide"])
    ap.add_argument("work")
    ap.add_argument("case", nargs="?")
    ap.add_argument("verdict", nargs="?", choices=["ok", "reject"])
    ap.add_argument("why", nargs="?")
    ap.add_argument("--date", required=True)
    a = ap.parse_args()
    if a.cmd == "decide" and not a.why:
        ap.error("decide needs <case> ok|reject \"<why>\"")
    {"read": read, "decide": decide}[a.cmd](a)
