#!/usr/bin/env python3
"""Daily CI post-processing (no LLM, no Fish key, no voice sample, no network).

After the recorder ran:
  1. narration: for every narration/scripts/<clip>.json whose page in assignment.json is ❌ or ⚠️
     and whose clip was recorded: `narrate.py fit`, then `mix` with the saved narration/audio.
     A flagged line or a line without saved audio is recorded, never fatal.
  2. checks: `.qa/checks/batch.py` over every recorded clip, expected status from assignment.json.
     Clips a shard already checked (`--checks-only`, uploaded in videos/_shard-checks/) are reused.
  3. summary.md: record results, drift, narration, checks.

  python tools/ci_post.py --videos autorecorder/videos --out out/run [--drift out/run/drift/drift.md] [--versions out/run/versions.md]
Exit 0 unless the script itself breaks.
"""
import argparse
import glob
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

NARRATE_STATUSES = ("❌", "⚠️")
JOBS = max(2, os.cpu_count() or 2)
# Shards run the clip checks next to the recording (--checks-only) and upload them here; the
# report job reuses them instead of decoding every clip again.
SHARD_CHECKS = "_shard-checks"
# Storage: every clip is re-encoded from Playwright's VP8 webm to H.264 mp4 in the shard (--shrink).
# Working clips: crf 28 (about 4x smaller, code text stays sharp; tested 2026-12-01). ❌/⚠️ clips: crf 20
# (about 60% smaller, tested 2026-12-03), since they are the narrated, uploaded ones and a re-mix starts
# from them. The narration mix copies that H.264 video unchanged into <clip>.narrated.mp4, so the report
# job then drops the raw ❌/⚠️ clip (drop_narrated_raw): the narrated mp4 is the raw video plus the voice,
# and a local re-mix takes it as the clip. CLIP_CODEC=webm turns all of this off.
SHRINK_X264 = ["-c:v", "libx264", "-preset", "faster", "-tune", "stillimage", "-crf", "28",
               "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
NARRATED_X264 = ["-c:v", "libx264", "-preset", "faster", "-tune", "stillimage", "-crf", "20",
                 "-pix_fmt", "yuv420p", "-movflags", "+faststart"]


def load_pages(root):
    """clip name -> {id, label, status} from assignment.json."""
    p = root / "assignment.json"
    out = {}
    if not p.exists():
        return out
    a = json.loads(p.read_text(encoding="utf-8"))
    for page in a.get("pages", []):
        for link in page.get("links") or []:
            if link.get("clip"):
                out[link["clip"]] = {"id": page.get("id"), "label": page.get("label"),
                                     "status": page.get("status")}
    return out


def tail(s, n=6):
    return "\n".join((s or "").strip().splitlines()[-n:])


def run(cmd, env=None):
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", env=env)
    return r.returncode, r.stdout, r.stderr


def narrate(root, videos, out, pages, py):
    narr = root / "narration"
    script_dir = narr / "scripts"
    n = root / ".qa" / "narrate" / "narrate.py"
    rows = []
    if not script_dir.is_dir() or not n.exists():
        return rows, f"skipped: {'no narration/scripts' if not script_dir.is_dir() else 'no .qa/narrate/narrate.py'}"
    env = dict(os.environ)
    if (narr / "voice.json").exists():
        env["NARRATE_VOICE_JSON"] = str(narr / "voice.json")
    nout = out / "narration"
    nout.mkdir(parents=True, exist_ok=True)
    todo = []
    for s in sorted(script_dir.glob("*.json")):
        try:
            clip = json.loads(s.read_text(encoding="utf-8"))["clip"]
        except Exception as e:  # noqa: BLE001
            rows.append({"clip": s.stem, "result": f"bad script: {e}"})
            continue
        page = pages.get(clip, {})
        status = page.get("status")
        if status not in NARRATE_STATUSES:
            continue
        row = {"clip": clip, "page": page.get("id"), "status": status, "flags": [], "noAudio": []}
        rows.append(row)
        todo.append((s, clip, row))

    def one(job):
        s, clip, row = job
        webm, tl = videos / f"{clip}.webm", videos / f"{clip}.timeline.json"
        if not webm.exists():  # the recorder's H.264 option writes <clip>.mp4
            webm = videos / f"{clip}.mp4"
        if not webm.exists() or not tl.exists():
            row["result"] = "not recorded" if not webm.exists() else "no timeline"
            return
        fit_p = nout / f"{clip}.fit.json"
        rc, so, se = run([py, str(n), "fit", str(s), str(tl), "--clip", str(webm),
                          "--audio-dir", str(narr / "audio"), "--out", str(fit_p)], env)
        (nout / f"{clip}.fit.txt").write_text(so + se, encoding="utf-8")
        if fit_p.exists():
            fit = json.loads(fit_p.read_text(encoding="utf-8"))
            row["flags"] = [f"{l['at']}:{l['flag']}" for l in fit["lines"] if l.get("flag")]
            # A line whose mark is not in this take is left out of the mix (owner, 2026-11-25).
            row["flags"] += [f"{l['at']}:dropped (no mark)" for l in fit["lines"] if l.get("dropped")]
            # v2 finding flow (AUTORECORDER §2c): the voice-sync verdict marks the take for a retake.
            vs = fit.get("voiceSync")
            if vs and not vs.get("ok", True):
                row["flags"] += [f"voice-sync (v2, retake): {x}" for x in vs.get("issues", [])]
            row["noAudio"] = [l["at"] for l in fit["lines"]
                              if not l.get("dropped") and l.get("durationSource", "").startswith("estimate")]
        elif rc == 2:
            row["flags"] = ["script label missing from timeline"]
        else:
            row["flags"] = [f"fit failed (exit {rc}): {tail(se, 2)}"]
        if row["noAudio"]:
            row["result"] = "raw clip only (lines without saved audio)"
            return
        mp4 = nout / f"{clip}.narrated.mp4"
        rc, so, se = run([py, str(n), "mix", str(s), str(webm), str(tl), str(mp4),
                          "--audio-dir", str(narr / "audio")], env)
        (nout / f"{clip}.mix.txt").write_text(so + se, encoding="utf-8")
        row["result"] = "narrated" if rc == 0 and mp4.exists() else f"mix failed: {tail(se, 2)}"
        if row["result"] == "narrated":
            row["_raw"], row["_narrated"] = webm, mp4

    # One ffmpeg mix per clip, several at once (each is mostly single-threaded encode work).
    with ThreadPoolExecutor(max_workers=JOBS) as ex:
        list(ex.map(one, todo))
    return rows, None


def probe_dur(p):
    rc, so, _ = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)])
    try:
        return float(so.strip())
    except ValueError:
        return None


def shrink(videos, pages):
    """<clip>.webm -> <clip>.mp4 (H.264) for every clip: SHRINK_X264 for working pages, NARRATED_X264
    for ❌/⚠️ pages. The webm is removed only once the mp4's duration matches. One line per clip."""
    if os.environ.get("CLIP_CODEC", "").lower() == "webm":
        return ["skipped: CLIP_CODEC=webm"]
    todo = sorted(videos.glob("*.webm"))

    def one(w):
        mp4 = w.with_suffix(".mp4")
        enc = NARRATED_X264 if pages.get(w.stem, {}).get("status") in NARRATE_STATUSES else SHRINK_X264
        rc, _, se = run(["ffmpeg", "-v", "error", "-y", "-i", str(w), *enc, "-an", str(mp4)])
        a, b = probe_dur(w), (probe_dur(mp4) if mp4.exists() else None)
        if rc != 0 or b is None or (a and abs(a - b) > 1.0):
            mp4.unlink(missing_ok=True)
            return f"{w.name}: kept webm (encode failed: {tail(se, 1)})"
        sizes = (w.stat().st_size, mp4.stat().st_size)
        w.unlink()
        return f"{w.name}: {sizes[0] / 1e6:.1f} MB -> {mp4.name} {sizes[1] / 1e6:.1f} MB"

    # Each encode is threaded but the VP8 decode is one thread: several at once keeps the cores busy.
    with ThreadPoolExecutor(max_workers=max(1, JOBS // 2)) as ex:
        return list(ex.map(one, todo))


def video_codec(p):
    rc, so, _ = run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name",
                     "-of", "csv=p=0", str(p)])
    return so.strip() if rc == 0 else ""


def drop_narrated_raw(rows):
    """Remove a ❌/⚠️ raw clip once its narrated mp4 holds the same video: the raw is H.264 (so the mix
    copied it, no second encode), the narrated mp4 has an H.264 video and an audio stream, and the
    durations match. Otherwise the raw stays. Runs after the checks, which read the raw clip."""
    for r in rows:
        raw, nar = r.pop("_raw", None), r.pop("_narrated", None)
        if not raw or not nar or raw.suffix != ".mp4" or not raw.exists():
            continue
        a, b = probe_dur(raw), probe_dur(nar)
        rc, so, _ = run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", str(nar)])
        if video_codec(raw) == "h264" and video_codec(nar) == "h264" and "audio" in so \
                and a and b and abs(a - b) <= 1.0:
            raw.unlink()
            r["raw"] = "in narrated mp4"


def clip_files(videos):
    """One recording per clip: the webm, else the shrunk mp4."""
    found = {Path(c).stem: c for c in glob.glob(str(videos / "*.webm"))}
    for c in glob.glob(str(videos / "*.mp4")):
        found.setdefault(Path(c).stem, c)
    return [found[k] for k in sorted(found)]


def checks(root, videos, out, pages, py, reuse=()):
    batch = root / ".qa" / "checks" / "batch.py"
    clips = clip_files(videos)
    if not batch.exists():
        return "_skipped: no `.qa/checks/batch.py`_\n"
    if not clips:
        return "_no clips recorded_\n"
    manifest = []
    for c in clips:
        name = Path(c).stem
        item = {"clip": c}
        st = pages.get(name, {}).get("status")
        if st:
            item["expect_status"] = st
        # v2 takes: the narration fit's voice-sync verdict joins the clip's checks (batch.py).
        fit_p = out / "narration" / f"{name}.fit.json"
        if fit_p.exists():
            item["fit"] = str(fit_p)
        manifest.append(item)
    cout = out / "checks"
    cout.mkdir(parents=True, exist_ok=True)
    mp = cout / "manifest.json"
    mp.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    cmd = [py, str(batch), str(mp), "--out", str(cout), "--jobs", str(JOBS)]
    for d in reuse:
        cmd += ["--reuse", str(d)]
    rc, so, se = run(cmd)
    (cout / "batch.log").write_text(so + se, encoding="utf-8")
    sm = cout / "summary.md"
    if sm.exists():
        text = sm.read_text(encoding="utf-8")
        return "\n".join(l[2:] if l.startswith("# ") else l for l in text.splitlines()) + "\n"
    return f"_checks batch failed (exit {rc})_\n```\n{tail(se, 10)}\n```\n"


def record_md(videos):
    p = videos / "RECORD_RESULTS.json"
    if not p.exists():
        return "_no RECORD_RESULTS.json (recorder did not finish)_\n"
    r = json.loads(p.read_text(encoding="utf-8"))
    md = f"{r.get('passed', 0)} passed, {r.get('failed', 0)} failed (a failed take is often the doc defect itself).\n"
    bad = [x for x in r.get("results", []) if not x.get("success")]
    if bad:
        md += "\n| Page | Clip | Error |\n|---|---|---|\n"
        for x in bad:
            err = (x.get("error") or "").replace("|", "\\|").replace("\n", " ")[:220]
            md += f"| {x.get('id')} | {x.get('filename', '')} | {err} |\n"
    return md


def same_as_md(videos):
    """AUTORECORDER §2a: the daily quick check of each `sameAs` page (videos/same-as/<id>.json, written by
    the recorder instead of a clip) against its main page's take. A covered page that passes, or whose main
    page passes while it still fails, is flagged "split" so the owner can give it its own video."""
    files = sorted((videos / "same-as").glob("*.json")) if (videos / "same-as").is_dir() else []
    if not files:
        return ""
    rr = videos / "RECORD_RESULTS.json"
    takes = {x.get("id"): x for x in (json.loads(rr.read_text(encoding="utf-8")).get("results", []) if rr.exists() else [])}
    rows, splits = [], []
    for f in files:
        try:
            c = json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            continue
        pid, main = c.get("id"), c.get("sameAs")
        m = takes.get(main)
        main_res = ("not filmed this run" if m is None else
                    "failed: " + (m.get("error") or "")[:120] if not m.get("success") else "take passed the recorder's checks")
        still = c.get("stillFails")
        if still is False and c.get("mode") == "probe" and m is not None and m.get("success"):
            verdict = "both pass the recorder's checks (it cannot see this failure): matches, by eye"
        elif still is False:
            verdict = f"**split: {pid} no longer matches {main}** (it passes its check now)"
            splits.append(verdict)
        elif still is True and m is not None and m.get("success") and c.get("mode") == "probe":
            # Expected for most pairs: the recorder's checks often cannot see a level-2 failure on the main take.
            verdict = f"matches? {pid}'s probe fails, {main}'s take passed the recorder's checks: compare by eye if in doubt"
        elif still is None:
            verdict = "check did not run: see the detail"
        else:
            verdict = "matches"
        cell = lambda s: str(s or "").replace("|", "\\|").replace("\n", " ")[:220]
        rows.append(f"| {pid} | {main} | {c.get('mode', '')} | {cell(c.get('detail'))} | {cell(main_res)} | {verdict} |")
    md = ("## Same-issue pages (sameAs, AUTORECORDER §2a)\n\nNot filmed: the main page's video covers them. "
          "Each got a quick check today (doc-shaped: its evidence text on the live doc; else one probe run).\n\n")
    if splits:
        md += "\n".join(splits) + "\n\n"
    md += "| Page | Main page | Check | Result | Main page today | Verdict |\n|---|---|---|---|---|---|\n" + "\n".join(rows) + "\n"
    return md


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", type=Path, default=Path("."))
    ap.add_argument("--videos", type=Path, default=Path("autorecorder/videos"))
    ap.add_argument("--out", type=Path, default=Path("out/run"))
    ap.add_argument("--drift", type=Path, help="drift.md to include")
    ap.add_argument("--versions", type=Path, help="versions.md to include")
    ap.add_argument("--title", default=os.environ.get("GITHUB_REPOSITORY", "QA run"))
    ap.add_argument("--checks-only", action="store_true",
                    help="CI shard: run the clip checks only, into <videos>/_shard-checks (no narration, no summary)")
    ap.add_argument("--shrink", action="store_true",
                    help="with --checks-only: then re-encode the non-narrated clips to H.264 mp4 (SHRINK_X264)")
    a = ap.parse_args()
    root, out = a.root.resolve(), a.out.resolve()
    videos = a.videos if a.videos.is_absolute() else (root / a.videos)
    out.mkdir(parents=True, exist_ok=True)
    py = sys.executable
    pages = load_pages(root)

    if a.checks_only:
        sc = videos / SHARD_CHECKS
        print(checks(root, videos, sc, pages, py))
        if a.shrink:
            print("\n".join(shrink(videos, pages)))
        return 0
    reuse = sorted(p for p in videos.glob(f"{SHARD_CHECKS}/checks") if p.is_dir())
    rows, skipped = narrate(root, videos, out, pages, py)
    chk = checks(root, videos, out, pages, py, reuse)
    drop_narrated_raw(rows)

    md = [f"# {a.title} daily run\n"]
    md.append("## Recording\n\n" + record_md(videos))
    sa = same_as_md(videos)
    if sa:
        md.append(sa)
    if a.drift and a.drift.exists():
        md.append(a.drift.read_text(encoding="utf-8"))
    else:
        md.append("## Doc drift\n\n_drift report missing: drift unknown, every page was recorded_\n")
    if a.versions and a.versions.exists():
        md.append(a.versions.read_text(encoding="utf-8"))
    else:
        md.append("## Versions\n\n_versions report missing: the committed lockfiles were installed_\n")
    md.append("## Narration (❌/⚠️ pages)\n")
    if skipped:
        md.append(f"_{skipped}_\n")
    elif not rows:
        md.append("_no ❌/⚠️ page has a narration script_\n")
    else:
        md.append("| Clip | Status | Result | Fit flags | Lines without saved audio |\n|---|---|---|---|---|")
        for r in rows:
            md.append(f"| {r['clip']} | {r.get('status', '')} | {r.get('result', '')} | "
                      f"{', '.join(r.get('flags', [])) or '-'} | {', '.join(r.get('noAudio', [])) or '-'} |")
        md.append("\nFlagged lines and missing audio are fixed locally (`narrate.py rewrite` / `tts`), never in CI.\n")
    md.append("## Clip checks\n\n" + chk)
    (out / "narration-summary.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
    text = "\n".join(md) + "\n"
    (out / "summary.md").write_text(text, encoding="utf-8")
    print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
