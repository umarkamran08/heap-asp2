#!/usr/bin/env python3
"""CI report job: build the review packets (sheets, cards, batches) for the run just assembled. No LLM.

    python .qa/review/ci_build.py out/run --assignment assignment.json --out out/review --run-id $GITHUB_RUN_ID

Writes <out>/review/packets/ (the files packet.py writes, plus batches.json for this run), uploaded as
run-<date>-review; unpacked into the run folder (tools/fetch_run.py) it is <run>/review/packets/. Every path in
index.json and batches.json is relative to the run folder; a repo file (`config`) starts with "repo:" and is
relative to the repo. day.py picks these packets up (localise) instead of building them again.
"""
from __future__ import annotations

import argparse, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import day  # noqa: E402
import packet  # noqa: E402

REL = "review/packets"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("run_dir")
    ap.add_argument("--assignment", default="assignment.json")
    ap.add_argument("--out", required=True)
    ap.add_argument("--run-id", default=os.environ.get("GITHUB_RUN_ID", "ci"))
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", "").split("/")[-1])
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--batch", type=int, default=5)
    a = ap.parse_args()
    run = os.path.abspath(packet.run_files(a.run_dir))
    root = os.path.dirname(os.path.abspath(a.assignment))
    out = os.path.join(os.path.abspath(a.out), *REL.split("/"))
    packet.main([run, "--assignment", a.assignment, "--out", out, "--jobs", str(a.jobs), "--run-label", a.run_id])

    def rel(p):
        if not isinstance(p, str) or not os.path.isabs(p):
            return p
        for base, pre in ((run, ""), (root, "repo:")):
            if os.path.normcase(p).startswith(os.path.normcase(base)) and (len(p) == len(base) or p[len(base)] in "/\\"):
                return pre + os.path.relpath(p, base).replace("\\", "/")
        return p

    idx = os.path.join(out, "index.json")
    j = packet.rjson(idx) or {}
    for c in j.get("clips", []):
        if c.get("dig_in"):
            c["dig_in"] = {k: rel(v) for k, v in c["dig_in"].items()}
    with open(idx, "w", encoding="utf-8") as f:
        json.dump(j, f, ensure_ascii=False, indent=1)
    items = [{**c, "repo": a.repo, "run": a.run_id, "dir": REL} for c in j.get("clips", [])]
    items.sort(key=lambda c: (-len(c.get("risk") or []), c["clip"]))
    batches = day.make_batches(items, a.batch, {a.repo: "repo:"})
    for b in batches:
        for e in b:
            for k in ("sheet", "card"):
                e[k] = e[k].replace("\\", "/") if e.get(k) else e.get(k)
            e["sheets"] = [x.replace("\\", "/") for x in e["sheets"]]
    with open(os.path.join(out, "batches.json"), "w", encoding="utf-8") as f:
        json.dump(batches, f, ensure_ascii=False, indent=1)
    print(f"review packets: {len(items)} clips in {len(batches)} batches")


if __name__ == "__main__":
    main()
