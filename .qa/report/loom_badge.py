#!/usr/bin/env python3
"""Draws the Loom recording badge (stop, running timer, pause) on a finished 1.2x failure clip.

  python 2-shared/qa-kit/report/loom_badge.py <clip.mp4>...        in place
  python 2-shared/qa-kit/report/loom_badge.py <folder>...          every 1.2x mp4 in it (CI: out/run/deliver)

Run it after the speed-up and any cut, so the timer follows the video people watch: one second per second, with no
jumps. (Drawn at 1x it would have to run at 1/1.2.) A clip that already has the badge is skipped, so a re-run never
badges twice. In a folder, a file without the 1.2x marker (`qa-speed=`) is skipped; a file named on the command line
only gets a warning. One clip failing never stops the others (warned, exit 1 at the end). Needs Pillow and ffmpeg.
Font: Segoe UI Bold where installed (Windows), else the bundled Selawik Bold (fonts/, SIL OFL 1.1: Microsoft's
open, Segoe-metric-compatible font), so it runs on any runner.
"""
import math
import os
import subprocess
import sys
import tempfile
from functools import lru_cache

from PIL import Image, ImageDraw, ImageFont

from speed import probe

X, Y, W, H = 12, 369, 47, 107  # where the owner's badge sits, in the 1920x1080 frame
S = 8                          # drawn at 8x, then scaled down
MARK = "loom-badge"
SEGOE = "C:/Windows/Fonts/segoeuib.ttf"
SELAWIK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fonts", "selawkb.ttf")
FONT = SEGOE if os.path.isfile(SEGOE) else SELAWIK


@lru_cache(maxsize=4)
def font(path, size):
    return ImageFont.truetype(path, size)


def badge(second):
    im = Image.new("RGBA", (W * S, H * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)

    def box(x, y, w, h, r, fill, **kw):
        d.rounded_rectangle((x * S, y * S, (x + w) * S - 1, (y + h) * S - 1), r * S, fill, **kw)

    box(0, 0, W, H, 15, (42, 43, 45, 250), outline=(58, 59, 63, 255), width=S)
    box(9, 7, 29, 29, 4.5, (253, 82, 38, 255))
    box(16, 14, 15, 15, 1.8, (255, 255, 255, 255))
    d.text((W * S / 2, 49.5 * S), f"{second // 60}:{second % 60:02d}", font=font(FONT, 12 * S),
           fill=(255, 255, 255, 255), anchor="mm")
    box(17, 71, 5.4, 14.6, 1.9, (255, 255, 255, 255))
    box(24.4, 71, 5.4, 14.6, 1.9, (255, 255, 255, 255))
    return im.resize((W, H), Image.LANCZOS)


def add(path):
    info = probe(path)
    if MARK in info["comment"]:
        print("already has the badge:", path)
        return
    if "qa-speed=" not in info["comment"]:
        print("warning: no 1.2x marker, check it is the sped-up copy:", path)
    tmp = path + ".part.mp4"
    with tempfile.TemporaryDirectory() as d:
        for s in range(math.ceil(info["duration"]) + 1):
            badge(s).save(os.path.join(d, f"{s:04d}.png"))
        try:
            subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", path, "-framerate", "1", "-i", os.path.join(d, "%04d.png"),
                            "-filter_complex", f"[0:v][1:v]overlay={X}:{Y}:eof_action=repeat[v]", "-map", "[v]", "-map", "0:a",
                            "-c:v", "libx264", "-crf", "18", "-preset", "faster", "-pix_fmt", "yuv420p", "-c:a", "copy",
                            "-t", f"{info['duration']:.3f}", "-movflags", "+faststart",
                            "-metadata", f"comment={info['comment']} {MARK}".strip(), tmp], check=True)
            if abs(probe(tmp)["duration"] - info["duration"]) > 0.3:
                raise RuntimeError(f"length changed: {path}")
            os.replace(tmp, path)
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)
    print("badge added:", path)


def main(args):
    todo = []
    for a in args:
        if os.path.isdir(a):
            for f in sorted(os.listdir(a)):
                p = os.path.join(a, f)
                if f.endswith(".mp4") and not f.endswith(".part.mp4") and os.path.isfile(p):
                    try:
                        sped = "qa-speed=" in probe(p)["comment"]
                    except Exception as e:  # an unreadable file must not stop the folder
                        print(f"::warning::loom badge: cannot read {f}: {e}", flush=True)
                        continue
                    if sped:
                        todo.append(p)
                    else:
                        print("not a 1.2x copy, skipped:", p)
        else:
            todo.append(a)
    print(f"loom badge: {len(todo)} clip(s), font {FONT}")
    failed = 0
    for p in todo:
        try:
            add(p)
        except Exception as e:  # one broken clip must not stop the others
            failed += 1
            print(f"::warning::loom badge failed for {os.path.basename(p)}: {e}", flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
