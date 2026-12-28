"""Shared by sheets.py, cases.py, results.py and gate.py (REVIEW §1)."""
import difflib, glob, hashlib, json, os, re, subprocess, sys

WS = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))
SHEETS = os.path.join(WS, "2-shared", "sheets")
FAIL = ("❌", "⚠️")
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def rjson(p, default=None):
    try:
        return json.load(open(p, encoding="utf-8"))
    except (OSError, ValueError):
        return default


def wjson(p, d):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8", newline="\n") as f:
        json.dump(d, f, ensure_ascii=False, indent=1)
        f.write("\n")


def jsonl(p):
    out = []
    if os.path.exists(p):
        for line in open(p, encoding="utf-8", errors="replace"):
            if line.strip():
                out.append(json.loads(line))
    return out


def sha256(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def pages():
    """Every in-scope page: {fw, ui, repo, id, label, status, docPath, clips, page, doc (snapshot file or None)}."""
    for a in sorted(glob.glob(os.path.join(WS, "1-frameworks", "*", "*", "assignment.json"))):
        d = os.path.dirname(a)
        fw, ui = d.replace(os.sep, "/").split("/")[-2:]
        snap = {os.path.basename(x)[:-3]: x for x in glob.glob(os.path.join(d, "doc-snapshot", "pages", "*.md"))}
        root = min(snap, key=len) if snap else ""
        for p in rjson(a)["pages"]:
            if p.get("excluded") or p.get("reachable") == "none":
                continue
            dp = (p.get("docPath") or "").split("docs.copilotkit.ai/")[-1].replace("/", "_")
            hit = sorted((k for k in snap if k == dp or k.endswith("_" + dp)), key=len) if dp else [root]
            if dp == "quickstart" and not hit:
                hit = [root]
            doc = snap[hit[0]] if hit and hit[0] in snap else None
            if not doc:  # pages outside the repo's own docs root (Standard catalog share): 2-shared/sheets/docs/
                x = os.path.join(SHEETS, "docs", dp + ".md")
                doc = x if os.path.exists(x) else None
            yield dict(fw=fw, ui=ui, dir=d, id=p["id"], label=p.get("label"), status=p.get("status"), docPath=p.get("docPath"),
                       clips=[l["clip"] for l in p.get("links", []) if l.get("clip")], page=p, doc=doc)


def prepared(paths):
    """What CI made of finished files (ci_cases.py): ({sha256: meta file}, {sha256: transcript}). Looks in every
    downloaded run and in the run folder of each path."""
    runs = {os.path.dirname(os.path.dirname(os.path.abspath(p))) for p in paths} | set(glob.glob(os.path.join(WS, "3-output", "*", "runs", "*", "*", "*")))
    metas, heard = {}, {}
    for d in sorted(os.path.join(r, "review", "cases") for r in runs):
        for f in glob.glob(os.path.join(d, "meta", "*.json")):
            metas[(rjson(f) or {}).get("sha256")] = f
        for f in glob.glob(os.path.join(d, "heard*.json")):
            heard.update(rjson(f) or {})
    return metas, heard


FW = re.compile(r"(?i)google[- ]?antigravity|antigravity|openai[- ]agents[- ]python|openai agents( sdk)?( \(python\))?"
                r"|agent[- ]spec|langgraph([- ]\(?python\)?)?|deep ?agents|google[- ]adk[- ]js")


def norm(doc):
    return re.sub(r"[ \t]+", " ", FW.sub("FW", open(doc, encoding="utf-8").read())).strip()


def dhash(doc):
    return hashlib.sha256(norm(doc).encode()).hexdigest()[:16]


def similar(a, b):
    return difflib.SequenceMatcher(None, a.split("\n"), b.split("\n"), autojunk=False).ratio()


def ffprobe(p):
    j = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_entries",
                                   "format=duration:format_tags=comment:stream=codec_type,width,height", "-of", "json", p],
                                  capture_output=True, text=True, encoding="utf-8", check=True).stdout)
    s = j.get("streams", [])
    return dict(s=float(j["format"]["duration"]), comment=(j["format"].get("tags") or {}).get("comment", ""),
                audio=any(x["codec_type"] == "audio" for x in s))


def sheet_index():
    """{doc hash: (sheet name, sheet)}"""
    out = {}
    for f in glob.glob(os.path.join(SHEETS, "*.json")):
        s = rjson(f)
        for h in s.get("docs", {}):
            out[h] = (os.path.basename(f)[:-5], s)
    return out
