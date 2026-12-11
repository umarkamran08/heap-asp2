#!/usr/bin/env python3
"""Renames finished failure videos for delivery: ANTIGRAVITY-react-10-Components.1.2x.mp4 -> "antigravityreact components error.mp4".

  python 2-shared/qa-kit/report/names.py <folder>... [--dry]

Run it last, after speed.py and loom_badge.py (CI's report job does: out/run/deliver; the film workflows: out/).
Only finished files are renamed: both the 1.2x marker (`qa-speed=`) and the badge (`loom-badge`) in the mp4 comment.
A 1x file, or a clip whose 1.2x copy or badge failed, keeps its clip id name. Renamed files no longer match the
clip-id pattern, so a re-run changes nothing. Clip ids stay as they are everywhere else (recorder, narration,
assignment.json); each folder gets a names.json {new file name: clip id} for matching Loom links back to their pages.
"""
import json
import re
import sys
from pathlib import Path

from speed import probe

FRAMEWORK = {"LGP": "langgraph", "OAP": "openaiagents", "OAI": "openaiagents"}  # others: the clip prefix in lower case
UI = {"rn": "reactnative"}
CLIP = re.compile(r"^(([A-Z0-9]+)-([a-z]+)-\d+-([A-Za-z0-9]+))(?:\.1\.2x)?\.mp4$")
WORD = re.compile(r"A2UI|[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z0-9]+|[A-Z]+")


def nice(name):
    m = CLIP.match(name)
    if not m:
        return None
    clip, fw, ui, page = m.groups()
    words = " ".join(WORD.findall(re.sub("A2[Uu][Ii]", "A2UI", page))).lower()
    return clip, f"{FRAMEWORK.get(fw, fw.lower())}{UI.get(ui, ui)} {words} error.mp4"


def finished(path):
    try:
        c = probe(str(path))["comment"]
    except Exception as e:  # an unreadable file keeps its name; the others are still renamed
        print(f"::warning::names: cannot read {path.name}: {e}")
        return False
    return "qa-speed=" in c and "loom-badge" in c


def main(args):
    for d in (Path(a) for a in args if a != "--dry"):
        if not d.is_dir():
            print("no such folder:", d)
            continue
        mapping = d / "names.json"
        names = json.loads(mapping.read_text("utf8")) if mapping.exists() else {}
        todo = []
        for f in sorted(d.glob("*.mp4")):
            n = nice(f.name)
            if not n:
                continue
            if not finished(f):
                print("not finished (no 1.2x marker or no badge), name kept:", f.name)
                continue
            todo.append((f, *n))
        new = [t[2] for t in todo]
        clash = {n for n in new if new.count(n) > 1 or (d / n).exists()}
        for f, clip, n in todo:
            if n in clash:
                print("SKIPPED, name already used:", f.name, "->", n)
                continue
            print(f.name, "->", n)
            if "--dry" not in args:
                f.rename(d / n)
                names[n] = clip
                mapping.write_text(json.dumps(names, indent=1), "utf8")
        print(f"names: {len(todo)} finished clip(s) in {d}")


if __name__ == "__main__":
    main(sys.argv[1:])
