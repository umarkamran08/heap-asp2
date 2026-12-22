"""No video goes to Loom, and no link into a report, without a saved review (REVIEW §8).

  python gate.py <video file>...      says ok / blocked per file, exit 1 when any is blocked

Reads 3-output/*/review/results.jsonl (review/results.py). A review belongs to one exact file (sha256): an edited,
re-mixed or refilmed file needs its own. The last record of a file counts, and only `ok` passes. There is no override.
"""
import glob, hashlib, json, os, sys

WS = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))


def records(ws=WS):
    out = []
    for f in glob.glob(os.path.join(ws, "3-output", "*", "review", "results.jsonl")):
        out += [json.loads(x) for x in open(f, encoding="utf-8") if x.strip()]
    return sorted(out, key=lambda r: r["at"])


def why_blocked(path, ws=WS):
    """None when this exact file has an `ok` review, else the reason."""
    h = hashlib.sha256(open(path, "rb").read()).hexdigest()
    last = next((r for r in reversed(records(ws)) if r["sha256"] == h), None)
    if not last:
        return "this file has no review (2-shared/rules/packs/review.md)"
    return None if last["verdict"] == "ok" else f"review says {last['verdict']}: {'; '.join(last.get('why') or [])}"


def clip_ok(clip, ws=WS):
    """True when the newest record of the clip's newest reviewed file is `ok`."""
    last = next((r for r in reversed(records(ws)) if r["clip"] == clip), None)
    return bool(last) and last["verdict"] == "ok"


if __name__ == "__main__":
    bad = 0
    for p in sys.argv[1:]:
        w = why_blocked(p)
        bad += bool(w)
        print("blocked" if w else "ok", os.path.basename(p), w or "")
    sys.exit(1 if bad else 0)
