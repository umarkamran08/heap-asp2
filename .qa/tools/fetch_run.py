#!/usr/bin/env python3
"""Download one daily CI run's artifacts in parallel and unpack them into one run folder.

  python fetch_run.py <repo> <run-id> [--owner <registry owner>] [--date YYYY-MM-DD] [--out DIR] [--with-1x]

The report job uploads run-<date> (summary, narration, checks, logs, timelines) plus the clips in
run-<date>-clips-1..N (tools/split_clips.py; the finished 1.2x failure videos, badged and named, are in their
deliver/ with names.json), the review packets in run-<date>-review, the review cases' images and voice text in
run-<date>-review-1..4 (review/ci_cases.py) and, only when dispatched with keep_1x, the 1x
narrated clips in run-<date>-normal-speed. That one is skipped unless --with-1x (a ❌/⚠️ clip's review `video`
dig-in path is the 1x file); one that was never uploaded is not reported as missing. Each is downloaded on its own (retried up to 3 times)
and unpacked into DIR (each retried 3 times with a pause; an empty download counts as failed), default 3-output/<date>/runs/<repo>/r<run-id>/run-<date>/: the same folder
the single run-<date> zip used to give, so packet.py, deliver.py and the briefs read it unchanged.
A run made before the split (one run-<date> only) downloads the same way.
Exit 1 if any artifact still failed (the others are kept; run again to fetch only what is missing).
"""
import argparse
import json
import subprocess
import sys
import tempfile
import shutil
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

WS = Path(__file__).resolve().parents[3]


def gh(*args):
    return subprocess.run(["gh", *args], capture_output=True, text=True, encoding="utf-8", errors="replace")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("repo")
    ap.add_argument("run_id")
    ap.add_argument("--owner", default=json.load(open(Path(__file__).resolve().parents[3] / "registry.json", encoding="utf-8"))["owner"])
    ap.add_argument("--date", help="default: from the run-<date> artifact name")
    ap.add_argument("--out", type=Path)
    ap.add_argument("--with-1x", dest="with_1x", action="store_true",
                    help="also fetch run-<date>-normal-speed (the 1x narrated clips), when the run kept them")
    a = ap.parse_args()
    full = f"{a.owner}/{a.repo}"
    for attempt in range(3):  # the listing can hit a network error too
        r = gh("api", f"repos/{full}/actions/runs/{a.run_id}/artifacts?per_page=100")
        if r.returncode == 0:
            break
        time.sleep(3 * (attempt + 1))
    if r.returncode:
        sys.exit(f"cannot list artifacts: {r.stderr.strip()}")
    arts = [x for x in json.loads(r.stdout)["artifacts"] if x["name"].startswith("run-") and not x["expired"]]
    if not arts:
        sys.exit("no unexpired run-<date> artifacts in this run")
    date = a.date or min(arts, key=lambda x: len(x["name"]))["name"][4:14]
    if not a.with_1x:
        for x in arts:
            if x["name"].endswith("-normal-speed"):
                print(f"{x['name']}: skipped (1x copies; --with-1x to fetch)")
        arts = [x for x in arts if not x["name"].endswith("-normal-speed")]
    out = a.out or WS / "3-output" / date / "runs" / a.repo / f"r{a.run_id}" / f"run-{date}"
    out.mkdir(parents=True, exist_ok=True)
    done_p = out / ".fetched.json"
    done = set(json.loads(done_p.read_text()) if done_p.exists() else [])

    def one(art):
        name = art["name"]
        if name in done:
            return name, "already here"
        err = "?"
        for attempt in range(3):
            try:
                with tempfile.TemporaryDirectory() as tmp:
                    d = gh("run", "download", a.run_id, "-R", full, "-n", name, "-D", tmp)
                    if d.returncode == 0 and any(Path(tmp).rglob("*")):
                        shutil.copytree(tmp, out, dirs_exist_ok=True)
                        return name, f"ok ({art['size_in_bytes'] / 1e6:.0f} MB)"
                    err = (d.stderr.strip().splitlines()[-1:] or ["download gave no files"])[0]
            except Exception as e:  # a network or copy error must not pass as fetched
                err = f"{type(e).__name__}: {e}"
            time.sleep(3 * (attempt + 1))
        return name, f"FAILED after 3 tries: {err}"

    with ThreadPoolExecutor(max_workers=6) as ex:
        results = list(ex.map(one, sorted(arts, key=lambda x: x["name"])))
    failed = False
    for name, res in results:
        print(f"{name}: {res}")
        if res.startswith("FAILED"):
            failed = True
        else:
            done.add(name)
    done_p.write_text(json.dumps(sorted(done)))
    print(f"-> {out}")
    lost = sorted({x["name"] for x in arts} - done)
    if lost:  # never exit 0 with an artifact missing (2026-12-08: an empty .fetched.json and exit 0)
        print(f"MISSING: {', '.join(lost)} (run again to fetch only these)", file=sys.stderr)
        return 1
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
