#!/usr/bin/env python3
"""CI review-prep jobs: the slow part of the review cases, for the finished files of a run folder. No LLM.

  python .qa/review/ci_cases.py out/run --out out/review --part 1 [--jobs 2] [--threads 4]

Files: deliver/ (failure videos, through names.json) and videos/*.mp4 (working clips). Writes <out>/review/cases/:
  cases/<id>/*.jpg, meta/<id>.json   cases.py media()          heard-<part>.json   hear.py, {sha256: transcript}
Uploaded as run-<date>-review-<part>; unpacked by tools/fetch_run.py it is <run>/review/cases/, where cases.py and
hear.py find it by sha256. Images, times and voice text only: answer sheets, statuses and results never come here.
A file that fails is reported and left out; it is then done locally.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from cases import case_id, media
from common import *


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("run")
    ap.add_argument("--out", required=True)
    ap.add_argument("--part", default="1")
    ap.add_argument("--jobs", type=int, default=2)
    ap.add_argument("--threads", type=int, default=4)
    a = ap.parse_args()
    work = os.path.join(a.out, "review", "cases")
    names = rjson(os.path.join(a.run, "deliver", "names.json"), {})
    files = [(c, os.path.join(a.run, "deliver", n)) for n, c in names.items()]
    files += [(os.path.basename(f)[:-4], f) for f in glob.glob(os.path.join(a.run, "videos", "*.mp4")) if os.path.basename(f)[:-4] not in names.values()]
    files = sorted(x for x in files if os.path.exists(x[1]))

    def one(x):
        cid = case_id(*x)
        try:
            media((*x, cid, None, work))
            f = os.path.join(work, "meta", cid + ".json")
            wjson(f, {**rjson(f), "file": os.path.relpath(x[1], a.run).replace(os.sep, "/")})
            return 1
        except Exception as e:
            print(f"::warning::review images: {x[0]}: {type(e).__name__}: {e}")
            return 0
    with ThreadPoolExecutor(a.jobs) as ex:
        print(sum(ex.map(one, files)), "of", len(files), "files have their images", flush=True)
    from hear import listen
    heard = {}
    listen([f for _, f in files], os.path.join(work, f"heard-{a.part}.json"), heard, a.threads)
    print(len(heard), "transcripts")


if __name__ == "__main__":
    main()
