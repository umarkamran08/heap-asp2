#!/usr/bin/env python3
"""Review cases from the files that will be uploaded (REVIEW §5). No LLM.

  python 2-shared/qa-kit/review/cases.py <list.txt> <work dir> [--batch 5] [--jobs 6] [--only <clip,...>]

list.txt: one `<clip>|<video file>` per line (the finished file: 1.2x with badge for a failure video).
Per clip, under a random case id so the reviewer sees neither clip name nor status:
  cases/<id>/case.md      answer sheet, what the user did, list of key frames        (first pass; clips that run the app)
  cases/<id>/k-*.jpg      key frames cut from the file itself, each with a code on top
  cases/<id>/video.md     length, black parts, strips, what the voice says            (second pass)
  cases/<id>/s-*.jpg      the whole video as tiles, still parts left out; e-*.jpg: doc text marked in a failure video
  cases/<id>/page.md      the doc page (voiced videos only)
key.json and meta/ (never shown to a reviewer): case -> clip, file, sha256, status, codes. batches.json: case ids per reviewer.
Voice text: heard.json from hear.py (what is really said).
Images and voice text CI already made of the very same file (ci_cases.py, found by sha256) are copied, not made again.
"""
import argparse, random, shutil, tempfile
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageChops, ImageDraw, ImageFont
from common import *

SKIP = re.compile(r"(?i)nextjs|^textarea|type a message")  # clicks that show nothing
ABC = "ACEFHJKLMNPRTUVWXY3479"
V = 3  # version of what media() makes: raise it when the images or meta change, so older ones are not reused
READY = {}  # sha256 -> meta file CI made (main)
NOT_DEMO = {"doc", "ide", "terminal", "versions", "failure", "server-error", "build-error", "notepad", "also", "dead-link", "end"}


def font(n):
    for f in ("arial.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(f, n)
        except OSError:
            pass
    return ImageFont.load_default(n)


def same(a, b, tol=30):
    if a.size != b.size:
        return False
    d = ImageChops.difference(a.convert("L").resize((320, 180)), b.convert("L").resize((320, 180)))
    return sum(d.histogram()[25:]) < tol


def case_id(clip, path):
    return "c-" + hashlib.sha256((clip + os.path.basename(path) + "case").encode()).hexdigest()[:6]


def clock(t):
    return f"{int(t) // 60}:{int(t) % 60:02d}"


def find_take(clip, path, dur):
    """(timeline, events, place) of this file's take, or None. place(t) = where the take's second t is in the file:
    a failure video runs at 1.2x and may have one long wait before the reply cut out (speed.py wait_cut)."""
    run = os.path.dirname(os.path.dirname(os.path.abspath(path)))
    own = os.path.join(run, "videos", clip + ".timeline.json")
    sp = 1.2 if "qa-speed" in ffprobe(path)["comment"] else 1.0
    if os.path.exists(own):
        f, least, most = own, -3.0, 90.0 if sp > 1 else 3.0
    else:  # a file edited by hand, outside its run: only a take of the very same length counts
        c = glob.glob(os.path.join(WS, "3-output", "*", "runs", "*", "*", "*", "videos", clip + ".timeline.json"))
        c = [x for x in c if abs(rjson(x)["durationS"] / sp - dur) < .5]
        if not c:
            return None
        f, least, most = max(c, key=lambda x: rjson(x)["recordedAt"]), -.5, .5
    j = rjson(f)
    extra = j["durationS"] / sp - dur
    if not least <= extra <= most:
        return None
    end = None
    if sp > 1 and extra > .6:  # speed.py cuts the wait up to 3 s before the first `result`
        end = next((m["t"] for m in j["marks"] if m["label"] == "result"), None)
        if end is None:
            return None

    def place(t):
        return t / sp if end is None or t < end - 3 else max(t / sp - extra, 0)
    return j, jsonl(f.replace(".timeline.json", ".events.jsonl")), place


def stamp(im, text, dest):
    o = Image.new("RGB", (im.width, im.height + 44), "black")
    o.paste(im, (0, 44))
    ImageDraw.Draw(o).text((10, 5), text, fill="yellow", font=font(30))
    o.save(dest, quality=88)


def moments(tl, ev):
    """(raw time, why, weight) inside the demo parts; the highest weights stay when there are too many."""
    m = tl["marks"]
    parts = []
    for i, x in enumerate(m):
        if x["label"] == "demo":
            stop = next((y["t"] for y in m[i + 1:] if y["label"] in NOT_DEMO), tl["durationS"])
            parts.append((x["t"], stop))
    out = []
    for a, b in parts:
        inside = [e for e in ev if a <= e["t"] <= b]
        sent = [e["t"] for e in inside if e["kind"] == "step" and e.get("label") == "prompt-sent"] or [x["t"] for x in m if x["label"] == "sent" and a <= x["t"] <= b]
        out.append(((sent[0] - .3) if sent else a + 2.5, "before the first message" if sent else "app open", 8))
        for e in inside:
            t = e["t"]
            if e["kind"] == "step" and str(e.get("label", "")).startswith(("reply-finished", "run-error")):
                out.append((t + .6, "reply finished", 7))
            elif e["kind"] == "step" and e.get("label") in ("run-started", "reply-started"):
                out.append((t + .4, "agent at work", 3))
            elif e["kind"] == "click" and not SKIP.search(str(e.get("target"))):
                out += [(t - .25, "just before a click", 5), (t + 1.3, "after the click", 7)]
            elif e["kind"] == "ui" and e.get("ui") in ("buttons", "surface", "iframe", "error", "canvas", "input"):
                out.append((t + .6, "something new on screen", 4))
        out += [(x["t"] + .5, "reply judged", 6) for x in m if x["label"] in ("result", "error") and a <= x["t"] <= b]
        out.append((b - .5, "last moment of the app", 9))
        out = [(min(max(t, a + .3), b - .3), w, n) if a <= t + 1.5 and t - 1.5 <= b else (t, w, n) for t, w, n in out]
    return sorted(out)


def actions(ev, tl, place):
    demo = next((x["t"] for x in tl["marks"] if x["label"] == "demo"), None)
    out = []
    for e in ev:
        if demo is None or e["t"] < demo:
            continue
        if e["kind"] == "step" and e.get("label") == "prompt-sent":
            out.append(f"{clock(place(e['t']))} sent the message: {e.get('text')}")
        elif e["kind"] == "click" and not SKIP.search(str(e.get("target"))):
            out.append(f"{clock(place(e['t']))} clicked: {e.get('target')}")
    return out


def decode(path, dur, d, times):
    """One pass over the file: full-size frames at `times`, small tiles for the strips, black parts."""
    step = max(2.0, dur / 45)
    tmp = tempfile.mkdtemp(dir=d)
    fps = 25
    nums = sorted({min(int(dur * fps) - 2, max(0, int(t * fps))) for t in times} | {int(dur * fps) - 3})
    pick = "+".join(f"eq(n\\,{n})" for n in nums)
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-threads", "2", "-i", path, "-filter_complex",
                        f"[0:v]fps={fps},split[x][y];[x]select='{pick}',scale=1600:-2[f];[y]scale=640:-2,split[a][b];"
                        f"[a]fps=1/{step:.3f}:round=down:start_time=0[t];[b]blackdetect=d=0.4:pic_th=0.98[n]",
                        "-map", "[f]", "-fps_mode", "passthrough", "-q:v", "3", os.path.join(tmp, "f%03d.jpg"),
                        "-map", "[t]", "-q:v", "4", os.path.join(tmp, "t%03d.jpg"), "-map", "[n]", "-f", "null", "-"],
                       check=True, capture_output=True, text=True, encoding="utf-8", errors="replace").stderr
    bl = [f"{clock(float(a))} to {clock(float(b))}" for a, b in re.findall(r"black_start:([\d.]+) black_end:([\d.]+)", r)]

    def load(pre):
        out = []
        for f in sorted(x for x in os.listdir(tmp) if x[0] == pre):
            with Image.open(os.path.join(tmp, f)) as x:
                out.append(x.convert("RGB"))
        return out
    big, small = load("f"), load("t")
    shutil.rmtree(tmp)
    at = [n / fps for n in nums[:len(big)]]
    return (lambda t: big[min(range(len(at)), key=lambda i: abs(at[i] - t))]), big[-1], small, step, bl


def strips(small, step, last, dur, d, code):
    """Whole video as tiles; a tile that looks like the one before is left out and the time runs on."""
    tiles = []
    for i, im in enumerate(small):
        t = min(dur, i * step)
        if tiles and same(tiles[-1][2], im, 12):
            tiles[-1][1] = t
        else:
            tiles.append([t, t, im])
    last = last.resize(tiles[-1][2].size)
    if same(tiles[-1][2], last, 12):
        tiles[-1][1] = dur
    else:
        tiles.append([dur, dur, last])
    out = []
    for n in range(0, len(tiles), 12):
        part = tiles[n:n + 12]
        w, h = part[0][2].size
        rows = (len(part) + 2) // 3
        o = Image.new("RGB", (w * 3, rows * (h + 30)), "black")
        dr = ImageDraw.Draw(o)
        for k, (a, b, im) in enumerate(part):
            x, y = (k % 3) * w, (k // 3) * (h + 30)
            o.paste(im, (x, y + 30))
            dr.text((x + 6, y + 2), clock(a) + (f" to {clock(b)} no change" if b - a >= 2 * step else ""), fill="yellow", font=font(22))
        name = f"s-{len(out) + 1}.jpg"
        stamp(o, f"strip {len(out) + 1}   code {code()}", os.path.join(d, name))
        out.append(name)
    return out


def reuse(clip, path, cid, work, sha):
    """Copies the images and meta CI made of this very file. False: not there or not complete, so make them here."""
    src = READY.get(sha)
    m = rjson(src) if src else None
    if not m or m.get("v") != V or m["clip"] != clip:
        return False
    imgs = os.path.join(os.path.dirname(os.path.dirname(src)), "cases", os.path.basename(src)[:-5])
    if not all(os.path.isfile(os.path.join(imgs, f)) for f in m["codes"]):
        return False
    for f in m["codes"]:
        shutil.copy(os.path.join(imgs, f), os.path.join(work, "cases", cid, f))
    wjson(os.path.join(work, "meta", cid + ".json"), {**m, "file": os.path.abspath(path).replace(os.sep, "/")})
    return True


def media(job):
    """The slow part: every image of a case + meta.json. Skipped when meta.json is there for this very file."""
    clip, path, cid, _, work = job
    d = os.path.join(work, "cases", cid)
    sha = sha256(path)
    old = rjson(os.path.join(work, "meta", cid + ".json"))
    if old and old["sha256"] == sha and old.get("v") == V:
        return
    rnd, codes = random.Random(cid + sha), {}

    def code_for(name):
        codes[name] = "".join(rnd.choice(ABC) for _ in range(5))
        return codes[name]

    os.makedirs(d, exist_ok=True)
    for f in os.listdir(d):  # images of an earlier build of this case
        if re.fullmatch(r"([kse]-\d+|_k)\.jpg", f):
            os.remove(os.path.join(d, f))
    if reuse(clip, path, cid, work, sha):
        return
    pr = ffprobe(path)
    dur = pr["s"]
    tl, ev, place = find_take(clip, path, dur) or (None, [], lambda t: t)
    app = not tl or any(x["label"] == "demo" for x in tl["marks"])
    marks, mo, evid = (tl["marks"] if tl else []), [], []
    if app:
        mo = [(place(t), why, w) for t, why, w in moments(tl, ev)] if tl else [(dur * k, "even step", 5) for k in (.35, .5, .65, .8, .9)]
        if not tl or marks[-1]["label"] == "end" and marks[-2]["label"] not in NOT_DEMO:  # the app is on screen until the file ends
            mo.append((dur - .3, "end of the video", 9))
        mo.sort()
    for i, x in enumerate(marks):
        if x["label"] == "evidence" and len(evid) < 5:
            nxt = next((y["t"] for y in marks[i + 1:] if y["t"] > x["t"] + 1), tl["durationS"])
            evid.append((place(min(x["t"] + 4, (x["t"] + nxt) / 2 + 1, nxt - .6)), place(x["t"])))
    frame, last, small, step, bl = decode(path, dur, d, [m[0] for m in mo] + [e[0] for e in evid])
    keep, lines = [], []
    for t, why, w in mo:
        im = frame(t)
        if "-rn-" in clip and not pr["audio"]:  # working clips: phone in the middle; failure clips place it elsewhere, so whole picture
            im = im.crop((int(im.width * .33), 0, int(im.width * .67), im.height))
        if keep and same(keep[-1][3], im):
            keep[-1] = (t, why, max(w, keep[-1][2]), im)
        else:
            keep.append((t, why, w, im))
    while len(keep) > 8:
        keep.remove(min(keep, key=lambda k: (k[2], k[0])))
    for n, (t, why, w, im) in enumerate(keep, 1):
        f = f"k-{n}.jpg"
        stamp(im, f"{f[:-4]}   code {code_for(f)}", os.path.join(d, f))
        lines.append(f"- {f}: {clock(t)}, {why}")
    st = strips(small, step, last, dur, d, lambda: code_for(f"s-{sum(k[0] == 's' for k in codes) + 1}.jpg"))
    for n, (t, start) in enumerate(evid, 1):
        f = f"e-{n}.jpg"
        stamp(frame(t), f"{f[:-4]}   code {code_for(f)}", os.path.join(d, f))
        evid[n - 1] = f"- {f}: {clock(start)}, text marked on the docs page"
    wjson(os.path.join(work, "meta", cid + ".json"),
          dict(clip=clip, file=os.path.abspath(path).replace(os.sep, "/"), sha256=sha, seconds=round(pr["s"], 1), voice=pr["audio"], comment=pr["comment"],
               timeline=bool(tl), app=app, frames=lines, v=V, actions=actions(ev, tl, place) if tl else [], strips=st, evidence=evid, black=bl, codes=codes))


def text(work, cid, p, sheets, heard):
    """The quick part: case.md, video.md, page.md and the key entry, from meta.json + answer sheet + transcript."""
    m, d = rjson(os.path.join(work, "meta", cid + ".json")), os.path.join(work, "cases", cid)
    fail, notes = p["status"] in FAIL, []
    info = {k: m[k] for k in ("clip", "file", "sha256", "seconds", "voice", "codes")}
    info.update(repo=f"{p['fw']}/{p['ui']}", page=p["id"], status=p["status"])
    sh = sheets.get(dhash(p["doc"])) if p["doc"] and m["app"] else None
    if sh:
        s = sh[1]
        body = [f"# {s['page']}", "", f"The page promises: {s['promise']}", f"In the page's words: \"{s['quote']}\"", f"How to test it: {s['test']}", "",
                "## must_see", *[f"{n}. {x}" for n, x in enumerate(s["must_see"], 1)], "", "## It has failed when", *[f"- {x}" for x in s["fails_if"]], "",
                "## Does not matter", *[f"- {x}" for x in s["optional"]], "", "## What the user did (can be incomplete)",
                *([f"- {x}" for x in m["actions"]] or ["- nothing was logged"]), "", "## Frames, in time order", *m["frames"]]
        open(os.path.join(d, "case.md"), "w", encoding="utf-8", newline="\n").write("\n".join(body) + "\n")
        info.update(sheet=sh[0], must_see=s["must_see"])
    elif m["app"]:
        notes.append("no answer sheet")
    said = heard.get(m["sha256"])
    body = [f"Length {clock(m['seconds'])}. Black parts: {', '.join(m['black']) or 'none'}.", "", "## Images", *[f"- {x}" for x in m["strips"]], *m["evidence"], "",
            "## What the voice says"]
    body += [f"- {clock(a)}: {t}" for a, b, t in said] if said else ["- (not available)" if m["voice"] else "- (no voice in this video)"]
    if fail and m["voice"] and p["doc"]:
        shutil.copy(p["doc"], os.path.join(d, "page.md"))
        body += ["", "This video reports a problem with a docs page. The page's text is in page.md. Fill in `claim`."]
    open(os.path.join(d, "video.md"), "w", encoding="utf-8", newline="\n").write("\n".join(body) + "\n")
    for bad, msg in ((not m["timeline"], "no timeline fits this file: frames at even steps"), (m["voice"] and not said, "voice not transcribed"),
                     (m["black"], "black: " + ", ".join(m["black"])), (fail and not m["voice"], "failure video without voice"),
                     (not fail and m["voice"], "working video with a voice"),
                     (fail and not ("qa-speed" in m["comment"] and "loom-badge" in m["comment"]), "failure video without the 1.2x marker or the badge")):
        if bad:
            notes.append(msg)
    info.update(app=bool(sh), notes=notes)
    return info


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("list")
    ap.add_argument("work")
    ap.add_argument("--batch", type=int, default=5)
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--only")
    ap.add_argument("--ready", action="store_true", help="only cases whose images (and voice text) are done and that no batch has yet: review in waves")
    ap.add_argument("--media", metavar="1/2", help="only build the images, this part of the list")
    a = ap.parse_args()
    by = {}
    for p in pages():
        for c in p["clips"]:
            by.setdefault(c, p)
    jobs = []
    for line in open(a.list, encoding="utf-8-sig"):
        if "|" not in line:
            continue
        clip, path = line.strip().split("|")[-2:]
        if a.only and clip not in a.only.split(","):
            continue
        if clip not in by:
            print("not in any assignment.json:", clip)
            continue
        jobs.append((clip, path, case_id(clip, path), by[clip], a.work))
    if a.media:
        i, n = map(int, a.media.split("/"))
        jobs = jobs[i - 1::n]
    metas, heard = prepared([j[1] for j in jobs])
    READY.update(metas)
    heard |= {k: v for f in glob.glob(os.path.join(a.work, "heard*.json")) for k, v in rjson(f, {}).items()}
    batches = rjson(os.path.join(a.work, "batches.json"), []) if a.ready else []
    if a.ready:
        given = {i for b in batches for i in b}

        def ready(j):
            m = rjson(os.path.join(a.work, "meta", j[2] + ".json"))
            return m and m.get("v") == V and j[2] not in given and (not m["voice"] or m["sha256"] in heard)
        jobs = [j for j in jobs if ready(j)]
    with ThreadPoolExecutor(a.jobs) as ex:
        list(ex.map(media, jobs))
    if a.media:
        return print(len(jobs), "cases have their images")
    key = rjson(os.path.join(a.work, "key.json"), {})
    sheets = sheet_index()
    for clip, path, cid, p, work in jobs:
        key[cid] = text(work, cid, p, sheets, heard)
    wjson(os.path.join(a.work, "key.json"), key)
    ids = [j[2] for j in jobs]
    random.Random(7).shuffle(ids)
    ids.sort(key=lambda i: not key[i]["app"])  # clips that run the app first, docs-only clips in their own batches
    b, first = [], len(batches)
    for kind in (True, False):
        x = [i for i in ids if key[i]["app"] == kind]
        b += [x[n:n + a.batch] for n in range(0, len(x), a.batch)]
    wjson(os.path.join(a.work, "batches.json"), batches + b)
    print(f"{len(ids)} cases, {sum(key[i]['app'] for i in ids)} with an answer sheet, {len(b)} batches")
    for n, x in enumerate(b, first + 1):
        print(f"b{n:02d}", ", ".join(x))
    for i in ids:
        if key[i]["notes"]:
            print(i, key[i]["clip"], "; ".join(key[i]["notes"]))


if __name__ == "__main__":
    main()
