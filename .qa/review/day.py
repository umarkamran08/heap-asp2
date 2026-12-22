#!/usr/bin/env python3
"""Supervisor entry point: packets for every downloaded run of a day, auto-pass lines, Sonnet batches of 5
(owner, 2026-11-24; auto-pass 2026-12-04, removed 2026-12-07: every clip is reviewed, REVIEW §5).

    python 2-shared/qa-kit/review/day.py 3-output/<date> [--repos heap-ntg1,heap-oap1] [--at-run-commit] [--post-upload]
                                                         [--out <review root>]

Finds <day>/runs/<repo>/r<id>/, maps each <repo> to its 1-frameworks/<fw>/<ui> folder by git remote, runs
packet.py per run into <review>/packets/<repo>/r<id>/ (<review> = --out, default <day>/review). Then, over the
newest take of every clip:
  - every clip goes to <review>/packets/batches.json, 5 per batch, defect-flagged clips spread over the batches.
    Clips packet.py marks `auto_pass` (clean ✅) are reviewed too (owner, 2026-12-07); the label only tells the
    reviewer every automatic check passed. <review>/verdicts/auto-pass.jsonl is rewritten empty.
Since 2026-12-22 the review itself is cases.py + results.py; these packets only help to dig in.

The CI report job already builds each run's packets (ci_build.py, artifact run-<date>-review): when
<run>/review/packets/index.json is there it is copied and used as is. --rebuild builds them here again (the repo's
assignment, narration or the clips changed after the run); --at-run-commit and --post-upload also rebuild.

--at-run-commit  read assignment/FINDINGS/config/narration as of each run's commit (gh run view headSha +
                 git archive into a temp dir): use it when the repo changed after the run (re-checking an old run).
"""
from __future__ import annotations

import argparse, glob, json, os, re, shutil, subprocess, sys, tempfile
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.insert(0, HERE)
import packet  # noqa: E402

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def repo_dirs():
    out = {}
    for d in glob.glob(os.path.join(ROOT, "1-frameworks", "*", "*")):
        if not os.path.exists(os.path.join(d, "assignment.json")):
            continue
        try:
            url = subprocess.run(["git", "-C", d, "remote", "get-url", "origin"], capture_output=True, text=True, timeout=20).stdout.strip()
        except Exception:
            continue
        name = url.rstrip("/").split("/")[-1].removesuffix(".git")
        if name:
            out[name] = d
    return out


def snapshot(repo_dir, repo, run_id, tmp):
    sha = subprocess.run(["gh", "run", "view", run_id, "-R", f"{json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'registry.json'), encoding='utf-8'))['owner']}/{repo}", "--json", "headSha", "-q", ".headSha"],
                         capture_output=True, text=True, timeout=60).stdout.strip()
    if not sha:
        return None, None
    dest = os.path.join(tmp, f"{repo}-{sha[:9]}")
    if not os.path.isdir(dest):
        os.makedirs(dest)
        paths = ["assignment.json", "FINDINGS.md", "autorecorder/config", "autorecorder/actions", "narration/scripts", "frontend",
                 "my-copilot-app", "src", "app", "backend", "agent"]
        have = [p for p in paths if subprocess.run(["git", "-C", repo_dir, "cat-file", "-e", f"{sha}:{p}"], capture_output=True).returncode == 0]
        tar = subprocess.run(["git", "-C", repo_dir, "archive", "--format=tar", sha] + have, capture_output=True, timeout=300).stdout
        subprocess.run(["tar", "-xf", "-", "-C", dest], input=tar, capture_output=True, timeout=300)
    return os.path.join(dest, "assignment.json"), sha[:9]


def localise(run, repo_dir, out):
    """Use the packets CI built for this run: copy them to `out` with their paths made absolute. False when none."""
    base = os.path.abspath(packet.run_files(run))
    src = os.path.join(base, "review", "packets")
    j = packet.rjson(os.path.join(src, "index.json"))
    if not j or not j.get("clips"):
        return False
    shutil.copytree(src, out, dirs_exist_ok=True, ignore=shutil.ignore_patterns("batches.json"))

    def full(k, v):
        if not isinstance(v, str) or k == "demo_url":
            return v
        if v.startswith("repo:"):
            return os.path.normpath(os.path.join(repo_dir, v[5:]))
        return os.path.normpath(os.path.join(base, v))

    for c in j["clips"]:
        c["dig_in"] = {k: full(k, v) for k, v in (c.get("dig_in") or {}).items()}
        # A ❌/⚠️ clip's video is the 1x narrated mp4: here only when the run kept it (keep_1x, fetch_run.py --with-1x).
        if c["dig_in"].get("video") and not os.path.exists(c["dig_in"]["video"]):
            c["dig_in"]["video"] = None
    with open(os.path.join(out, "index.json"), "w", encoding="utf-8") as f:
        json.dump(j, f, ensure_ascii=False, indent=1)
    return True


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("day")
    ap.add_argument("--repos")
    ap.add_argument("--at-run-commit", action="store_true")
    ap.add_argument("--post-upload", action="store_true")
    ap.add_argument("--rebuild", action="store_true", help="build packets here even when CI already did")
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--batch", type=int, default=5)
    ap.add_argument("--out", help="review root (default <day>/review): packets/ and verdicts/ go under it")
    a = ap.parse_args()
    day = os.path.abspath(a.day)
    dirs = repo_dirs()
    review_root = os.path.abspath(a.out) if a.out else os.path.join(day, "review")
    pk_root = os.path.join(review_root, "packets")
    vd_root = os.path.join(review_root, "verdicts")
    tmp = os.path.join(tempfile.gettempdir(), "qa-packet-snapshots")
    newest = {}
    for run in sorted(glob.glob(os.path.join(day, "runs", "*", "r*"))):
        repo, rid = os.path.basename(os.path.dirname(run)), os.path.basename(run)[1:]
        if a.repos and repo not in a.repos.split(","):
            continue
        if repo not in dirs:
            print(f"skip {repo}: no 1-frameworks folder with that git remote")
            continue
        asg, sha = os.path.join(dirs[repo], "assignment.json"), "HEAD"
        if a.at_run_commit:
            s_asg, s_sha = snapshot(dirs[repo], repo, rid, tmp)
            if s_asg and os.path.exists(s_asg):
                asg, sha = s_asg, s_sha
        out = os.path.join(pk_root, repo, "r" + rid)
        print(f"{repo} r{rid} (repo @ {sha}) ...", flush=True)
        args = [run, "--assignment", asg, "--out", out, "--jobs", str(a.jobs)] + (["--post-upload"] if a.post_upload else [])
        if not (a.rebuild or a.at_run_commit or a.post_upload) and localise(run, dirs[repo], out):
            print("  packets built by CI")
        else:
            packet.main(args)
        for c in (packet.rjson(os.path.join(out, "index.json"), {}) or {}).get("clips", []):
            if c.get("run") == rid or "run" not in c:
                k = (repo, c["clip"])
                if k not in newest or int(rid) > int(newest[k]["run"]):
                    newest[k] = {**c, "repo": repo, "run": rid, "dir": out}
    allc = sorted(newest.values(), key=lambda c: (-len(c.get("risk") or []), c["repo"], c["clip"]))
    # Every clip is reviewed, clean ✅ ones too (owner, 2026-12-07): `auto_pass` only labels a clip "clean"
    # for the reviewer; it never skips the review. auto-pass.jsonl is still rewritten (empty) so stale lines go.
    auto = []
    items = list(allc)
    for c in items:
        if c.get("auto_pass") is True:
            c["review_why"] = ["clean ✅ (every automatic check ok): confirm the promised effect in the frames"]
    os.makedirs(vd_root, exist_ok=True)
    with open(os.path.join(vd_root, "auto-pass.jsonl"), "w", encoding="utf-8") as f:  # rewritten, never appended
        for c in sorted(auto, key=lambda c: (c["repo"], c["clip"])):
            seen = ", ".join(c.get("ui_seen") or [])
            f.write(json.dumps({"clip": c["clip"], "repo": c["repo"], "run": c["run"], "auto": True,
                                "saw": f"not reviewed (REVIEW §5): every checkpoint ok, Expected UI seen: {seen}",
                                "verdict": "pass", "observed_status": "✅", "evidence": "log: checkpoints + Expected UI",
                                "confidence": 1.0, "flags": [], "dug_in": False}, ensure_ascii=False) + "\n")
    batches = make_batches(items, a.batch, dirs)
    n_b = len(batches)
    os.makedirs(pk_root, exist_ok=True)
    with open(os.path.join(pk_root, "batches.json"), "w", encoding="utf-8") as f:
        json.dump(batches, f, ensure_ascii=False, indent=1)
    print(f"{len(allc)} clips (newest take each): {len(auto)} auto-pass -> {os.path.join(vd_root, 'auto-pass.jsonl')}, "
          f"{len(items)} to review in {n_b} batches of <= {a.batch} -> {os.path.join(pk_root, 'batches.json')}")
    print(f"{sum(1 for c in items if c.get('risk'))} clips with defect flags")
    ok_status = [c for c in items if c.get("status") == "✅"]
    hist = Counter(re.sub(r"\d+ (card flag|demo error)", r"N \1", w).split(":")[0] for c in ok_status for w in c.get("review_why") or [])
    if ok_status:
        print(f"{len(ok_status)} ✅ clips still reviewed; why (a clip can have several reasons):")
        for w, n in hist.most_common():
            print(f"  {n:4d}  {w}")


def make_batches(items, size, dirs):
    """Batches of <= size clips, round-robin: risky clips (first in items) spread over the batches."""
    n_b = max(1, (len(items) + size - 1) // size)
    batches = [[] for _ in range(n_b)]
    for i, c in enumerate(items):
        batches[i % n_b].append(batch_entry(c, dirs))
    return batches


def batch_entry(c, dirs):
    """One clip for a reviewer or verifier: sheets, card and the dig-in paths (REVIEW §5 step 3)."""
    d = c.get("dig_in") or {}
    return {"clip": c["clip"], "repo": c["repo"], "run": c["run"], "status": c.get("status"),
            "sheet": os.path.join(c["dir"], c["sheet"]) if c.get("sheet") else None,
            "sheets": [os.path.join(c["dir"], x) for x in (c.get("sheets") or ([c["sheet"]] if c.get("sheet") else []))],
            "card": os.path.join(c["dir"], c["card"]) if c.get("card") else None,
            "risk": c.get("risk"), "attention": c.get("attention"), "review_why": c.get("review_why"),
            "run_dir": d.get("run_dir"), "video": d.get("video"), "events": d.get("events"), "timeline": d.get("timeline"),
            "frames": d.get("frames"), "error_log": d.get("error_log"), "demo_url": d.get("demo_url"),
            "config": d.get("config"), "repo_dir": dirs.get(c["repo"])}


if __name__ == "__main__":
    main()
