#!/usr/bin/env python3
"""Answer sheets: what must be visible when a doc page works, written from the page alone (REVIEW §6).

  python 2-shared/qa-kit/review/sheets.py need <work dir> [--clips a,b]   docs with no sheet yet, or changed since -> <work dir>/docs/<name>.md
                                                                          and <work dir>/todo.json (12 per batch)
  python 2-shared/qa-kit/review/sheets.py add <work dir>                  <work dir>/sheets/<name>.json -> 2-shared/sheets/ (checked)

A sheet is tied to the text of the doc page (framework names left out), so one sheet serves the same page in several
frameworks (at least 97% the same text) and a changed page needs a new look. Doc-only pages (no app in the clip) need none.
"""
import argparse, os, shutil
from common import *

KEYS = {"page": str, "promise": str, "quote": str, "test": str, "must_see": list, "fails_if": list, "optional": list}


def need(a):
    have, groups = sheet_index(), []
    want = set(a.clips.split(",")) if a.clips else None
    for p in pages():
        if not p["clips"] or (want and not want & set(p["clips"])) or p["page"].get("shape") == "doc":
            continue
        if not p["doc"]:
            print("no doc text for", p["fw"], p["ui"], p["id"], p["docPath"])
            continue
        h, t = dhash(p["doc"]), norm(p["doc"])
        if h in have:
            continue
        slug = (p["docPath"] or "quickstart").split("docs.copilotkit.ai/")[-1].replace("/", "_") or "quickstart"
        for g in groups:
            if g["ui"] == p["ui"] and g["slug"] == slug and (h in g["docs"] or similar(g["text"], t) >= .97):
                g["docs"][h] = f"{p['fw']}/{p['ui']}/{p['id']}"
                break
        else:
            groups.append(dict(ui=p["ui"], slug=slug, fw=p["fw"], text=t, doc=p["doc"], docs={h: f"{p['fw']}/{p['ui']}/{p['id']}"}))
    todo = []
    for g in groups:
        name = f"{g['ui']}__{g['slug']}__{g['fw']}"
        os.makedirs(os.path.join(a.work, "docs"), exist_ok=True)
        shutil.copy(g["doc"], os.path.join(a.work, "docs", name + ".md"))
        todo.append(dict(name=name, docs=g["docs"]))
    wjson(os.path.join(a.work, "todo.json"), todo)
    print(f"{len(todo)} sheets to write for {sum(len(t['docs']) for t in todo)} page texts")


def add(a):
    ok = 0
    for t in rjson(os.path.join(a.work, "todo.json")):
        s = rjson(os.path.join(a.work, "sheets", t["name"] + ".json"))
        if not s or any(not isinstance(s.get(k), v) for k, v in KEYS.items()) or not s["must_see"]:
            print("missing or incomplete:", t["name"])
            continue
        q = norm_text(s["quote"])
        doc = norm_text(open(os.path.join(a.work, "docs", t["name"] + ".md"), encoding="utf-8").read())
        lost = [x for x in q.split("[...]") if x.strip() and x.strip() not in doc]
        if lost:
            print("quote not on the page:", t["name"], lost[0][:90])
        wjson(os.path.join(SHEETS, t["name"] + ".json"), {**{k: s[k] for k in KEYS}, "docs": t["docs"]})
        ok += 1
    print(ok, "sheets saved in 2-shared/sheets/")


def norm_text(s):
    return re.sub(r"\s+", " ", re.sub(r"\]\([^)]*\)|[`*_\[\]\\]", "", s.replace("[...]", "\0"))).replace("\0", "[...]")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["need", "add"])
    ap.add_argument("work")
    ap.add_argument("--clips")
    a = ap.parse_args()
    {"need": need, "add": add}[a.cmd](a)
