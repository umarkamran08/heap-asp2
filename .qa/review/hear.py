#!/usr/bin/env python3
"""What the voice in each video really says (faster-whisper, local, free) -> <work dir>/heard.json {sha256: [[from, to, text]]}.

  python 2-shared/qa-kit/review/hear.py <list.txt> <work dir> [--part 1/2]     finished files are skipped; two parts side by side are fine

Lines that differ from the script are for the reviewer and the main session to judge; nothing is decided here.
"""
import argparse
import numpy as np
from common import *


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("list")
    ap.add_argument("work")
    ap.add_argument("--part", default="1/1")
    ap.add_argument("--threads", type=int, default=3)
    a = ap.parse_args()
    i, n = map(int, a.part.split("/"))
    out = os.path.join(a.work, "heard.json" if n == 1 else f"heard-{i}.json")
    got = {**rjson(os.path.join(a.work, "heard.json"), {}), **rjson(out, {})}
    files = sorted({x.strip().split("|")[-1] for x in open(a.list, encoding="utf-8-sig") if "|" in x})[i - 1::n]
    from faster_whisper import WhisperModel
    m = WhisperModel("small.en", device="cpu", compute_type="int8", cpu_threads=a.threads)
    for f in files:
        h = sha256(f)
        if h in got or not ffprobe(f)["audio"]:
            continue
        pcm = subprocess.run(["ffmpeg", "-v", "error", "-i", f, "-ar", "16000", "-ac", "1", "-f", "f32le", "-"], capture_output=True, check=True).stdout
        got[h] = [[round(s.start, 1), round(s.end, 1), s.text.strip()] for s in m.transcribe(np.frombuffer(pcm, np.float32), beam_size=1)[0]]
        wjson(out, got)
    print(len(got), "transcripts in", out)


if __name__ == "__main__":
    main()
