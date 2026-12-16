#!/usr/bin/env python3
"""Narrate a recorded QA clip in the owner's cloned voice (Fish Audio), CI-ready.

Rules for the script text: rules/packs/voice.md.

Subcommands
  fit     <script> <timeline> [--clip C] [--audio-dir D]     slot/duration report, writes <clip>.fit.json
                                                             (v2 takes, AUTORECORDER §2c: + voiceSync, exit 1 when it fails)
  tts     <script> [--audio-dir D]                           generate only the missing lines
  mix     <script> <clip.webm> <timeline> <out.mp4>          voice + steady room tone, no cuts
  rewrite <script> <timeline> --fit F [--out S] [--in-place] LLM-rewrite only the flagged lines
  all     <script> <clip.webm> <timeline> <out.mp4>          fit -> rewrite (<=2 rounds) -> tts -> mix
  import-cache <script...> --from DIR                        copy legacy voice/cache entries into the new cache
  voice-id [--write narration/voice.json]                    print/save the reference sha256 (cache key, not secret)

CI-safe (no Fish key, no reference wav, no LLM): fit, mix, voice-id. The cache key's reference
sha256 then comes from VOICE_REF_SHA256 or narration/voice.json. Local only: tts, rewrite, all.

Pure stdlib + requests/ormsgpack (tts only) + ffmpeg/ffprobe on PATH.
"""
import argparse, difflib, glob, hashlib, json, math, os, re, shutil, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL = os.environ.get("FISH_MODEL", "s2.1-pro-free")
WPS = 2.5                 # words per second used to size lines
LEAD = 0.6                # a line starts this long after its mark (a person reacting)
MAX_OVERLAP = 0.3         # fit fails above this
MAX_GAP = float("inf")    # silences are fine (owner, 2026-11-08): gaps are reported, never flagged
REWRITABLE = ("overlap", "gap")
OVERLAP_NOTE = "overlap (recorder wait failed)"
FISH_URL = "https://api.fish.audio/v1/tts"


# ---------------------------------------------------------------- environment

def _workspace_candidates():
    """Directories that may hold fishaduio.env / voice/ when running locally (not in CI)."""
    seen, out = set(), []
    for d in [os.getcwd(), HERE]:
        d = os.path.abspath(d)
        while True:
            if d not in seen:
                seen.add(d); out.append(d)
            p = os.path.dirname(d)
            if p == d:
                break
            d = p
    return out

# Workspace layout: secrets + voice sample in 4-private/, rules in 2-shared/ (never in a repo).
_LOCAL_SUBDIRS = ("", "4-private", "2-shared")

def _find_local(rel):
    for d in _workspace_candidates():
        for sub in _LOCAL_SUBDIRS:
            p = os.path.join(d, sub, rel) if sub else os.path.join(d, rel)
            if os.path.exists(p):
                return p
    return None

def fish_key():
    k = os.environ.get("FISH_API_KEY", "").strip()
    if k:
        return k
    # Look through every .env above the cwd (and 4-private/), not just the first one found:
    # other tools (e.g. the CopilotKit CLI) may drop their own .env higher up.
    for d in _workspace_candidates():
        for sub in _LOCAL_SUBDIRS:
            p = os.path.join(d, sub, ".env") if sub else os.path.join(d, ".env")
            if os.path.isfile(p):
                for line in open(p, encoding="utf8"):
                    if line.startswith("FISH_API_KEY="):
                        return line.split("=", 1)[1].strip()
    sys.exit("error: FISH_API_KEY not set and not found in any workspace .env (4-private/.env)")

def ref_paths():
    wav = os.environ.get("VOICE_REF_WAV") or _find_local(os.path.join("voice-private", "reference-new.wav"))
    txt = os.environ.get("VOICE_REF_TXT") or _find_local(os.path.join("voice-private", "reference-new.txt"))
    return wav, txt

def voice_json_path():
    """NARRATE_VOICE_JSON, else narration/voice.json found upward from cwd (a repo's committed voice id)."""
    p = os.environ.get("NARRATE_VOICE_JSON")
    if p:
        return p if os.path.exists(p) else None
    return _find_local(os.path.join("narration", "voice.json"))

_REF_SHA = None
_REF_SHA_SRC = None
def ref_sha():
    """sha256 of the reference voice, used only in cache keys. Not a secret.

    Order: VOICE_REF_SHA256 env -> sha256 of the reference wav (local) -> narration/voice.json
    {"refSha256": ...} (CI: no wav, no key). Empty string when none is available."""
    global _REF_SHA, _REF_SHA_SRC
    if _REF_SHA is None:
        env = os.environ.get("VOICE_REF_SHA256", "").strip().lower()
        wav, _ = ref_paths()
        if env:
            _REF_SHA, _REF_SHA_SRC = env, "env VOICE_REF_SHA256"
        elif wav and os.path.exists(wav):
            _REF_SHA = hashlib.sha256(open(wav, "rb").read()).hexdigest()
            _REF_SHA_SRC = "reference wav"
        else:
            vj = voice_json_path()
            sha = ""
            if vj:
                try:
                    sha = str(load_json(vj).get("refSha256", "")).strip().lower()
                except (OSError, ValueError):
                    sha = ""
            _REF_SHA, _REF_SHA_SRC = sha, (vj if sha else None)
    return _REF_SHA

def default_audio_dir():
    """NARRATE_AUDIO_DIR, else <workspace>/4-private/voice-private/audio locally, else ./narrate-audio (CI)."""
    if os.environ.get("NARRATE_AUDIO_DIR"):
        return os.environ["NARRATE_AUDIO_DIR"]
    v = _find_local("voice-private")
    return os.path.join(v, "audio") if v and os.path.isdir(v) else os.path.abspath("narrate-audio")

def legacy_cache_dir():
    d = os.environ.get("NARRATE_LEGACY_CACHE")
    if d:
        return d if os.path.isdir(d) else None
    return _find_local(os.path.join("voice", "cache"))


# ---------------------------------------------------------------- io helpers

def load_json(p):
    with open(p, encoding="utf8") as f:
        return json.load(f)

def _finite(obj):
    """JSON has no Infinity/NaN (MAX_GAP is inf): write them as null so every reader can parse the file."""
    if isinstance(obj, float) and not math.isfinite(obj):
        return None
    if isinstance(obj, dict):
        return {k: _finite(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_finite(v) for v in obj]
    return obj

def save_json(p, obj):
    os.makedirs(os.path.dirname(os.path.abspath(p)), exist_ok=True)
    with open(p, "w", encoding="utf8", newline="\n") as f:
        json.dump(_finite(obj), f, indent=1, ensure_ascii=False, allow_nan=False)
        f.write("\n")

def probe_dur(p):
    return float(subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p]).strip())

def video_codec(p):
    try:
        return subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                                        "stream=codec_name", "-of", "csv=p=0", p], text=True).strip()
    except (subprocess.CalledProcessError, OSError):
        return ""

# Video of the narrated mp4. An H.264 clip (CI's ci_post --shrink, or a narrated mp4 given back as the
# clip for a re-mix) is copied as is: no second encode, so the narrated mp4 keeps the raw clip's
# quality and CI can drop the raw clip (ci_post). Any other clip (a webm) is encoded at crf 28.
MIX_X264 = ["-c:v", "libx264", "-preset", "faster", "-tune", "stillimage", "-crf", "28", "-pix_fmt", "yuv420p"]

AUDIO_EXTS = (".mp3", ".wav")   # cache lookup order: mp3 preferred, wav still read
MP3_BITRATE = os.environ.get("NARRATE_MP3_BITRATE", "192k")

def to_mp3(src, dst):
    """Encode src (any ffmpeg-readable audio) to dst .mp3: libmp3lame CBR MP3_BITRATE, same sample
    rate and channel count as the source (ffmpeg keeps both when not told otherwise). Written via a
    temp file and checked (decodes, duration within 0.05 s of the source) before it replaces dst."""
    tmp = dst + ".part.mp3"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", src, "-map", "0:a:0", "-c:a", "libmp3lame",
                    "-b:a", MP3_BITRATE, "-map_metadata", "-1", tmp], check=True)
    d_src, d_new = probe_dur(src), probe_dur(tmp)
    if abs(d_src - d_new) > 0.05:
        os.remove(tmp)
        raise RuntimeError(f"mp3 encode of {src}: duration {d_new:.3f}s vs {d_src:.3f}s")
    subprocess.run(["ffmpeg", "-v", "error", "-i", tmp, "-f", "null", "-"], check=True)  # decodes
    os.replace(tmp, dst)
    return dst

def words(text):
    return len(re.findall(r"[A-Za-z0-9']+", text))

def load_timeline(p):
    """v1 {clip, marks} or v2 {schema:2, clip, marks, checkpoints, keyframes, durationS}. Only marks are used."""
    tl = load_json(p)
    marks = sorted(({"t": float(m["t"]), "label": m["label"]} for m in tl.get("marks", [])), key=lambda m: m["t"])
    return tl, marks

BG_LEVEL = 0.6     # background (room tone + mic hiss) level relative to the original mix
MIX_B_BG = 0.08    # script `"mix": "b"`: room tone + hiss at this share of the BG_LEVEL result (no hum)
FOLLOW_GAP = 0.35  # seconds of breath between a '+' line and the line before it

def line_starts(segs, marks, durs, drop_missing=False, reattach=False):
    """Slot start per line. 'at': '+' = the line follows the previous one in the same segment
    (starts FOLLOW_GAP after the previous line's voice ends); anything else is a mark (see resolve).
    drop_missing (owner, 2026-11-25): a line whose mark is not in this take (e.g. `added#2` when the
    take selected one added block) gets None instead of an error, and so do the '+' lines chained to
    it: it is dropped, never played over another segment.
    reattach (look-B takes only, `page.look: "b"`): a '+' whose previous line was dropped follows the last
    line that is present instead (FOLLOW_GAP after its voice ends), so the closing '+' after an optional
    `server-error` line still plays after `result` when the take has no server-error. Same rule as core/voice.ts."""
    out = []
    keys = number_repeats(segs)
    for i, s in enumerate(segs):
        if s["at"] == "+":
            if not out:
                raise KeyError("first line can't be '+' (it has no previous line)")
            if out[-1] is None and reattach:
                j = next((j for j in range(i - 1, -1, -1) if out[j] is not None), None)
                out.append(None if j is None else out[j] + durs[j] + FOLLOW_GAP)
                continue
            out.append(None if out[-1] is None else out[-1] + durs[i - 1] + FOLLOW_GAP)
        else:
            try:
                out.append(resolve(marks, keys[i]))
            except KeyError:
                if not drop_missing:
                    raise
                out.append(None)
    return out

def number_repeats(segs):
    """Mark key per line: a label written bare on several lines means its successive marks (the k-th bare
    `added` is `added#k`, unless the script names that occurrence itself). Same rule as core/voice.ts."""
    explicit = {sg["at"] for sg in segs if "#" in sg["at"]}
    seen, out = {}, []
    for sg in segs:
        at = sg["at"]
        if at == "+" or "#" in at:
            out.append(at); continue
        seen[at] = seen.get(at, 0) + 1
        k = seen[at]
        out.append(at if k == 1 or f"{at}#{k}" in explicit else f"{at}#{k}")
    return out

def resolve(marks, key):
    """'label' -> first mark with that label, 'label#n' -> nth (1-based)."""
    label, _, n = key.partition("#")
    n = int(n or 1)
    hits = [m["t"] for m in marks if m["label"] == label]
    if len(hits) < n:
        raise KeyError(f"mark '{key}' not in timeline (labels: {sorted(set(m['label'] for m in marks))})")
    return hits[n - 1]

def find_clip(clip_name, timeline_p):
    d = os.path.dirname(os.path.abspath(timeline_p))
    # The recording is <clip>.webm, or <clip>.mp4 (H.264: AUTORECORD_CODEC or CI's ci_post --shrink).
    # A CI run drops a ❌/⚠️ raw clip once its narrated mp4 holds the same video: narration/<clip>.narrated.mp4.
    cands = [os.path.join(d, clip_name + ext) for ext in (".webm", ".mp4")]
    cands += [os.path.join(d, clip_name + ".narrated.mp4"),
              os.path.join(os.path.dirname(d), "narration", clip_name + ".narrated.mp4")]
    roots = [os.environ["NARRATE_ROOT"]] if os.environ.get("NARRATE_ROOT") else _workspace_candidates()[:4]
    for r in roots:
        for ext in (".webm", ".mp4"):
            cands += glob.glob(os.path.join(r, "*", "autorecorder", "videos", clip_name + ext))
            cands += glob.glob(os.path.join(r, "autorecorder", "videos", clip_name + ext))
    return next((c for c in cands if os.path.exists(c)), None)


# ---------------------------------------------------------------- cache

def script_speed(script):
    """Script key `speed` (speaking rate asked of Fish, e.g. 0.9); 1.0 when absent."""
    try:
        return float((script or {}).get("speed") or 1.0)
    except (TypeError, ValueError):
        return 1.0

def cache_key(text, speed=1.0):
    """The speed is part of the key only when it is not 1.0, so every existing line keeps its key."""
    extra = "" if float(speed) == 1.0 else f"\0speed={float(speed):g}"
    return hashlib.sha256((text + "\0" + MODEL + "\0" + ref_sha() + extra).encode("utf8")).hexdigest()[:32]

def legacy_key(text):
    # voice/narrate.py: sha1(text)[:16].wav (model s2.1-pro-free, reference-20s.wav were fixed there)
    return hashlib.sha1(text.encode()).hexdigest()[:16]

def cached_audio(text, audio_dir, meta=None, import_legacy=True, copy=True, speed=1.0):
    """Return (path, source) where source is 'cache' | 'legacy' | None.
    Legacy hits are imported once (encoded to <key>.mp3); copy=False just returns the legacy path.
    speed: the script's `speed` (legacy audio is 1.0 only)."""
    if not ref_sha():
        return None, None
    k = cache_key(text, speed)
    for ext in AUDIO_EXTS:
        p = os.path.join(audio_dir, k + ext)
        if os.path.exists(p):
            return p, "cache"
    if import_legacy and MODEL == "s2.1-pro-free" and float(speed) == 1.0:
        ld = legacy_cache_dir()
        if ld:
            old = os.path.join(ld, legacy_key(text) + ".wav")
            if os.path.exists(old):
                if not copy:
                    return old, "legacy"
                os.makedirs(audio_dir, exist_ok=True)
                p = to_mp3(old, os.path.join(audio_dir, k + ".mp3"))
                write_meta(audio_dir, k, text, p, meta, imported_from=os.path.basename(old))
                return p, "legacy"
    return None, None

def write_meta(audio_dir, k, text, path, meta=None, **extra):
    m = {"text": text, "model": MODEL, "refSha256": ref_sha(), "duration": round(probe_dur(path), 3),
         "file": os.path.basename(path)}
    m.update(meta or {}); m.update(extra)
    save_json(os.path.join(audio_dir, k + ".json"), m)

# Script `speed` != 1.0: asked of Fish as `prosody.speed` (TTS request field, with `volume` in dB), or with
# NARRATE_SPEED_VIA=atempo generated at 1.0 and slowed/sped locally (atempo, pitch kept) before caching.
SPEED_VIA = os.environ.get("NARRATE_SPEED_VIA", "fish")

def fish_tts(text, out_path, speed=1.0):
    import requests, ormsgpack  # only needed when generating
    wav, txt = ref_paths()
    if not (wav and os.path.exists(wav) and txt and os.path.exists(txt)):
        sys.exit("error: reference voice missing (set VOICE_REF_WAV and VOICE_REF_TXT)")
    req = {"text": text,
           "references": [{"audio": open(wav, "rb").read(),
                           "text": open(txt, encoding="utf8").read().strip()}],
           "format": "wav", "normalize": True, "latency": "normal"}
    if float(speed) != 1.0 and SPEED_VIA == "fish":
        req["prosody"] = {"speed": float(speed), "volume": 0}
    body = ormsgpack.packb(req)
    headers = {"Authorization": f"Bearer {fish_key()}", "Content-Type": "application/msgpack", "model": MODEL}
    for attempt in range(6):
        r = requests.post(FISH_URL, data=body, headers=headers, timeout=300)
        if r.status_code == 429 or r.status_code >= 500:
            time.sleep(2 ** attempt); continue
        if not r.ok:  # never echo headers (they hold the key)
            raise RuntimeError(f"Fish Audio HTTP {r.status_code}: {r.text[:200]}")
        tmp = out_path + ".part"
        with open(tmp, "wb") as f:
            f.write(r.content)
        if float(speed) != 1.0 and SPEED_VIA == "atempo":
            apply_atempo(tmp, out_path, speed)
            os.remove(tmp)
        else:
            os.replace(tmp, out_path)
        return
    raise RuntimeError("Fish Audio kept rate-limiting / failing")


def apply_atempo(src, dst, speed):
    """dst = src at `speed` (atempo, pitch kept), same sample rate, 16-bit wav."""
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "wav", "-i", src, "-filter:a", f"atempo={float(speed):g}",
                    "-c:a", "pcm_s16le", "-f", "wav", dst], check=True)


# ---------------------------------------------------------------- fit

def compute_fit(script_p, timeline_p, audio_dir, clip_p=None, max_overlap=MAX_OVERLAP, max_gap=MAX_GAP):
    script = load_json(script_p)
    tl, marks = load_timeline(timeline_p)
    clip = script.get("clip") or tl.get("clip")
    total, total_src = tl.get("durationS"), "timeline"
    if total is None:
        clip_p = clip_p or find_clip(clip, timeline_p)
        if clip_p:
            total, total_src = probe_dur(clip_p), "clip"
    segs = script["segments"]
    durs, hows = [], []
    for seg in segs:
        path, src = cached_audio(seg["text"], audio_dir, copy=False, speed=script_speed(script))  # fit never writes audio
        if path:
            durs.append(probe_dur(path)); hows.append("legacy" if src == "legacy" else "audio")
        else:
            durs.append(words(seg["text"]) / WPS); hows.append("estimate")
    starts = line_starts(segs, marks, durs, drop_missing=True, reattach=(tl.get("page") or {}).get("look") == "b")
    rows = []
    for i, (seg, t) in enumerate(zip(segs, starts)):
        d, how = durs[i], hows[i]
        if t is None:  # mark not in this take: the mix leaves the line out (owner, 2026-11-25)
            rows.append({"i": i, "at": seg["at"], "slotStart": None, "slotEnd": None, "slot": None, "duration": round(d, 2),
                         "durationSource": how, "words": words(seg["text"]), "targetWords": None,
                         "overlap": 0.0, "gap": 0.0, "flag": None, "dropped": "no mark"})
            continue
        end = next((x for x in starts[i + 1:] if x is not None), total)
        if end is None:  # unknown clip length: assume the last line just fits
            end, how = t + LEAD + d, how + "+noend"
        voice_end = t + LEAD + d
        overlap = max(0.0, voice_end - end)
        gap = max(0.0, end - voice_end)
        rows.append({"i": i, "at": seg["at"], "slotStart": round(t, 2), "slotEnd": round(end, 2),
                     "slot": round(end - t, 2), "duration": round(d, 2), "durationSource": how,
                     "words": words(seg["text"]), "targetWords": max(3, int((end - t - LEAD - 1.0) * WPS)),
                     "overlap": round(overlap, 2), "gap": round(gap, 2),
                     "flag": ("past-end" if total is not None and t >= total else
                              "overlap" if overlap > max_overlap else ("gap" if gap > max_gap else None))})
        if rows[-1]["flag"] == "overlap":  # the recorder waits for each line, so an overlap means that wait failed
            rows[-1]["note"] = OVERLAP_NOTE
    ok = not any(r["flag"] for r in rows)
    dropped = [r["at"] for r in rows if r.get("dropped")]
    out = {"clip": clip, **({"dropped": dropped} if dropped else {}), "script": os.path.abspath(script_p), "timeline": os.path.abspath(timeline_p),
           "clipDuration": total, "clipDurationSource": total_src if total is not None else None,
           "lead": LEAD, "wps": WPS, "maxOverlap": max_overlap, "maxGap": max_gap, "ok": ok, "lines": rows}
    # Opt-in v2 finding flow (AUTORECORDER §2c): the recorder writes page.findingFlow; only those takes
    # get the voice-sync verdict, so every other clip's fit and CI outcome is unchanged.
    if ((tl.get("page") or {}).get("findingFlow")) == "v2":
        pg = tl.get("page") or {}
        out["voiceSync"] = v2_voice_sync(segs, starts, durs, marks, total, checkpoints=tl.get("checkpoints") or [],
                                         shape=pg.get("shape") or "full", level=pg.get("level"), look=pg.get("look"))
    return out


# ---------------------------------------------------------------- v2 voice sync

V2_SPEC_PATH = os.path.join(HERE, "v2-marks.json")

def load_v2_spec():
    return load_json(V2_SPEC_PATH) if os.path.exists(V2_SPEC_PATH) else None

def _base(at):
    return at.partition("#")[0]

def v2_spec_for(spec, shape, look=None):
    """The v2 spec for a page shape: v2-marks.json `shapes.<shape>` over the top-level (full) keys; for a
    page with a look (`page.look`, e.g. "b": no Notepad), then `looks.<look>` and `looks.<look>.shapes.<shape>`."""
    spec = dict(spec or {})
    looks = spec.pop("looks", None) or {}
    over = (spec.pop("shapes", None) or {}).get(shape or "full") or {}
    spec.update(over)
    lk = dict(looks.get(look) or {}) if look else {}
    if lk:
        lk.pop("about", None)
        lover = (lk.pop("shapes", None) or {}).get(shape or "full") or {}
        spec.update(lk)
        spec.update(lover)
    return spec

def _closing_ok(label, want):
    """closingPlusAfter values are a label or a list of accepted labels."""
    return label in (want if isinstance(want, list) else [want])

def v2_voice_sync(segs, starts, durs, marks, total, spec=None, checkpoints=(), shape="full", level=None, look=None):
    """Voice-sync verdict for a v2 take (owner, 2026-12-07): fails on (1) a dropped line whose mark is not
    optional (v2-marks.json `optional`: `waiting` on a quick reply, `server-error` with clean server logs),
    (2) a required line missing from the script, (3) two placed lines overlapping, (4) [off since 2026-12-16: silence gaps are only reported in
    `gaps`, never a failure], (5) a failed
    `evidence` checkpoint (the evidence line played with nothing selected).
    Also reports voiced / silent seconds and the longest silence.
    A page with a look that v2-marks.json `looks` lists (e.g. "b", no Notepad) also fails on (6) a forbidden
    line and (7) a closing line that is not a '+' after the look's `closingPlusAfter` label."""
    has_look = bool(look and ((spec or load_v2_spec() or {}).get("looks") or {}).get(look))
    spec = v2_spec_for(spec or load_v2_spec() or {}, shape, look if has_look else None)
    max_gap, max_ov = float(spec.get("maxGapS", 4.0)), float(spec.get("maxOverlapS", 0.1))
    optional = set(spec.get("optional", []))
    issues = []
    owner, cur = [], None
    for sg in segs:
        if sg["at"] != "+":
            cur = sg["at"]
        owner.append(cur)
    name = lambda i: segs[i]["at"] if segs[i]["at"] != "+" else f"{owner[i]} +"
    for i, t in enumerate(starts):
        if t is None and _base(owner[i] or "") not in optional:
            issues.append(f"dropped line '{name(i)}' (its mark is not in the take)")
    if (shape or "full") == "build" and not any(m["label"] == "build-error" for m in marks):
        issues.append("shape build but no build error in this take (the build passed?): re-check the finding, "
                      "or set the page's shape to full and rewrite its script")
    # In v2 the `evidence` mark fires before the text is found, so a missed highlight would still have its
    # line: a failed `evidence` checkpoint means the line played over nothing selected.
    for c in checkpoints:
        if c.get("label") == "evidence" and not c.get("ok"):
            issues.append(f"evidence line played with nothing selected ({str(c.get('expect') or '')[:80]})")
    labels = {_base(sg["at"]) for sg in segs if sg["at"] != "+"}
    if has_look:  # no Notepad on this look: a missing page.level cannot be read from the script
        level = level if level in (1, 2) else 1
    level = level if level in (1, 2) else (1 if "notepad" in labels else 2)
    for r in (spec.get("required") or {}).get(f"level{level}", []):
        if r not in labels:
            issues.append(f"script has no '{r}' line (required on a level-{level} v2 clip)")
    covering = any(m["label"] == "also" for m in marks) or "also" in labels
    # Look B, page config `docsAfterDemo`: the docs come back after the demo (`evidence` / `also` marks there).
    demo_t = next((m["t"] for m in marks if m["label"] == "demo"), None)
    docs_after = has_look and demo_t is not None and any(m["t"] > demo_t and _base(m["label"]) in ("evidence", "also") for m in marks)
    if has_look:
        for f in (spec.get("forbidden") or {}).get(f"level{level}", []):
            if f in labels and not ((covering or docs_after) and f in (spec.get("coveringRequired") or [])):
                issues.append(f"script has a '{f}' line (look {look}, level {level}: never marked)")
        closing = ((spec.get("closingPlusAfterCovering") or {}).get(f"level{level}") if covering else None)             or (spec.get("closingPlusAfter") or {}).get(f"level{level}")
        if docs_after:
            closing = spec.get("closingPlusAfterDocs") or closing
        anchors = [sg["at"] for sg in segs if sg["at"] != "+"]
        if closing and (not segs or segs[-1]["at"] != "+" or not anchors or not _closing_ok(_base(anchors[-1]), closing)):
            issues.append(f"the closing line must be a '+' after '{closing}' (look {look}, level {level})")
    iv = sorted((t + LEAD, t + LEAD + durs[i], i) for i, t in enumerate(starts) if t is not None)
    for (s0, e0, i0), (s1, e1, i1) in zip(iv, iv[1:]):
        if e0 - s1 > max_ov:
            issues.append(f"overlap {e0 - s1:.1f}s: '{name(i0)}' runs into '{name(i1)}' at {s1:.1f}s")
    # Agent-wait windows (v2-marks.json `waitWindows`, per shape): each `sent` mark up to the first
    # `result` (shape `build`: `build-error`) mark after it (+ the line's lead).
    windows = []
    for a_lbl, b_lbl in spec.get("waitWindows", [["sent", "result"]]):
        sents = [m["t"] for m in marks if m["label"] == a_lbl]
        results = [m["t"] for m in marks if m["label"] == b_lbl]
        for ts in sents:
            tr = next((r for r in results if r >= ts), total if total is not None else ts)
            windows.append((ts, tr + LEAD))
    # Overlapping windows (two `sent` marks before one `result`) are merged, so no time is subtracted twice.
    merged = []
    for w0, w1 in sorted(windows):
        if merged and w0 <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], w1))
        else:
            merged.append((w0, w1))
    windows = merged
    if any(m["label"] == "also" for m in marks) and "also" not in labels:
        issues.append("the take showed covered pages (also marks) but the script has no 'also' line naming them")
    def outside(a, b):
        cut = sum(max(0.0, min(b, w1) - max(a, w0)) for w0, w1 in windows)
        return max(0.0, (b - a) - cut)
    voiced, reach = 0.0, 0.0
    for s0, e0, _ in iv:  # union of the voice intervals, clipped to the clip
        e0 = min(e0, total) if total else e0
        if e0 > max(s0, reach):
            voiced += e0 - max(s0, reach)
        reach = max(reach, e0)
    # The fixed tail of a take (Notepad closing, the failure log, the end) is not silence to fill: the last
    # gap stops at the first `notepad-closed` / `failure` / `end` mark after the last line starts.
    last_start = iv[-1][0] - LEAD if iv else 0.0
    tail = [m["t"] for m in marks if m["label"] in ("notepad-closed", "failure", "end") and m["t"] >= last_start]
    tail_at = min(tail) if tail else total
    gaps, end = [], 0.0
    for k, (s0, e0, i0) in enumerate(iv):
        end = max(end, e0)
        nxt = iv[k + 1][0] if k + 1 < len(iv) else (min(tail_at, total) if tail_at is not None and total is not None else tail_at)
        if nxt is None or nxt <= end:
            continue
        g = {"after": name(i0), "from": round(end, 2), "to": round(nxt, 2), "s": round(nxt - end, 2),
             "outsideWait": round(outside(end, nxt), 2)}
        gaps.append(g)
        # Silence gaps are reported, never a failure (owner, 2026-12-16): only a wrong or weird voice-over is.
        if False and g["outsideWait"] > max_gap:
            issues.append(f"{g['outsideWait']:.1f}s of silence after '{g['after']}' ({g['from']:.1f}-{g['to']:.1f}s)"
                          + (" before the clip ends" if k + 1 == len(iv) else ""))
    head = iv[0][0] if iv else (total or 0.0)
    silent = [head] + [g["s"] for g in gaps]
    return {"flow": "v2", "ok": not issues, "issues": issues, "level": level,
            "voicedS": round(voiced, 1), "silentS": round((total or 0.0) - voiced, 1) if total else None,
            "longestSilenceS": round(max(silent), 1) if silent else 0.0, "gaps": gaps,
            "maxGapS": max_gap, "maxOverlapS": max_ov, "shape": shape or "full", **({"look": look} if has_look else {})}

def print_fit(fit):
    print(f"\n{fit['clip']}  (clip {fit['clipDuration'] or '?'}s, ok={fit['ok']})")
    print(f"  {'#':>2} {'at':<16} {'slot':>13} {'len':>6} {'tts':>6} {'src':<9} {'over':>5} {'gap':>5}")
    for r in fit["lines"]:
        if r.get("dropped"):
            print(f"  {r['i']:>2} {r['at']:<16} {'-':>13} {'':>6} {r['duration']:6.1f} {r['durationSource']:<9}  <-- DROPPED: {r['dropped'].upper()}")
            continue
        print(f"  {r['i']:>2} {r['at']:<16} {r['slotStart']:6.1f}-{r['slotEnd']:<6.1f} {r['slot']:6.1f} "
              f"{r['duration']:6.1f} {r['durationSource']:<9} {r['overlap']:5.1f} {r['gap']:5.1f}"
              f"{'  <-- ' + (r.get('note') or r['flag']).upper() if r['flag'] else ''}")
    vs = fit.get("voiceSync")
    if vs:
        print(f"  v2 voice sync: {'ok' if vs['ok'] else 'FAIL (retake)'}  voiced {vs['voicedS']}s, silent {vs['silentS']}s, "
              f"longest silence {vs['longestSilenceS']}s")
        for x in vs["issues"]:
            print(f"    - {x}")

def fit_audio_dir(a):
    """fit: --audio-dir, else NARRATE_AUDIO_DIR, else the repo's narration/audio next to the script's
    narration/scripts/ (otherwise every line was an estimate), else the shared default."""
    if a.audio_dir:
        return a.audio_dir
    if os.environ.get("NARRATE_AUDIO_DIR"):
        return os.environ["NARRATE_AUDIO_DIR"]
    d = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(a.script))), "audio")
    return d if os.path.isdir(d) else default_audio_dir()

def cmd_fit(a):
    a.audio_dir = fit_audio_dir(a)
    fit = compute_fit(a.script, a.timeline, a.audio_dir, a.clip, a.max_overlap, a.max_gap)
    out = a.out or os.path.join(os.path.dirname(os.path.abspath(a.script)), f"{fit['clip']}.fit.json")
    save_json(out, fit)
    print_fit(fit)
    print(f"wrote {out}")
    return 0 if fit["ok"] and (fit.get("voiceSync") or {}).get("ok", True) else 1


# ---------------------------------------------------------------- tts

def set_page(script_p, script, page):
    """Write a top-level "page" (page id in assignment.json) into the script when given."""
    if page and script.get("page") != page:
        script["page"] = page
        save_json(script_p, script)

def cmd_tts(a):
    script = load_json(a.script)
    set_page(a.script, script, getattr(a, "page", None))
    if not ref_sha():
        sys.exit("error: reference voice missing (VOICE_REF_WAV) - needed for cache keys")
    wav, txt = ref_paths()
    if not (wav and os.path.exists(wav) and txt and os.path.exists(txt)) and any(
            not cached_audio(s["text"], a.audio_dir, copy=False, speed=script_speed(script))[0] for s in script["segments"]):
        sys.exit("error: lines are missing from the cache and the reference wav is not here: "
                 "tts runs locally only (VOICE.md section 1)")
    os.makedirs(a.audio_dir, exist_ok=True)
    made = reused = 0
    for seg in script["segments"]:
        meta = {"clip": script.get("clip"), "at": seg["at"]}
        spd = script_speed(script)
        if not 0.5 <= spd <= 2.0:
            sys.exit(f"error: script speed {spd} is outside Fish's prosody range 0.5-2.0")
        p, src = cached_audio(seg["text"], a.audio_dir, meta, speed=spd)
        if p:
            reused += 1; continue
        k = cache_key(seg["text"], spd)
        p = os.path.join(a.audio_dir, k + ".mp3")
        wav_tmp = os.path.join(a.audio_dir, k + ".tts.wav")
        print(f"tts {seg['at']}: {seg['text'][:60]}...")
        fish_tts(seg["text"], wav_tmp, spd)  # Fish returns wav; the cache keeps mp3
        try:
            to_mp3(wav_tmp, p)
        finally:
            if os.path.exists(wav_tmp):
                os.remove(wav_tmp)
        # `speed` only in the meta of a non-1.0 line (the recorder's core/voice.ts matches metas by it).
        write_meta(a.audio_dir, k, seg["text"], p, meta, **({"speed": spd, "speedVia": SPEED_VIA} if spd != 1.0 else {}))
        made += 1
    print(f"tts: {made} generated, {reused} reused ({a.audio_dir})")
    return 0


# ---------------------------------------------------------------- mix

def input_events(timeline_p):
    """[(t, 'click'|'key'|'backspace'|'enter')] from the clip's events.jsonl (recorder `input` events)."""
    ev = timeline_p[: -len(".timeline.json")] + ".events.jsonl" if timeline_p.endswith(".timeline.json") else None
    out = []
    if ev and os.path.exists(ev):
        for line in open(ev, encoding="utf8"):
            try:
                e = json.loads(line)
            except ValueError:
                continue
            # Mouse clicks only: the owner dropped keyboard sounds (2026-11-08); key events stay in the log.
            if e.get("kind") == "input" and e.get("input") == "click":
                out.append((float(e["t"]), e["input"]))
    return out

def make_foley(events, total, out_wav, seed=11):
    """Mouse clicks, one per input event: the recorded sounds/click.wav (synth fallback). Mono 48 kHz."""
    import numpy as np, wave
    sr = 48000
    rng = np.random.default_rng(seed)
    buf = np.zeros(int((total + 1) * sr), dtype=np.float32)

    def burst(ms, tau_ms, amp, tone_hz=0.0, smooth=0.0):
        n = int(sr * ms / 1000)
        t = np.arange(n) / sr
        x = rng.standard_normal(n).astype(np.float32)
        if smooth:  # one-pole low-pass: duller, plasticky key
            for i in range(1, n):
                x[i] = x[i] * (1 - smooth) + x[i - 1] * smooth
        if tone_hz:
            x = x * 0.6 + np.sin(2 * np.pi * tone_hz * t).astype(np.float32) * 0.8
        return (x * np.exp(-t / (tau_ms / 1000)) * amp).astype(np.float32)

    def switch(amp, snap_hz, body_hz):
        """One micro-switch event: a ~0.3 ms snap, a few-kHz ring of the metal leaf (~5 ms),
        and a duller knock of the plastic shell (~10 ms)."""
        n = int(sr * 0.03)
        t = np.arange(n) / sr
        snap = rng.standard_normal(n).astype(np.float32) * np.exp(-t / 0.00025)
        ring = (np.sin(2 * np.pi * snap_hz * t) + 0.5 * np.sin(2 * np.pi * snap_hz * 1.63 * t)) * np.exp(-t / 0.0045)
        knock = np.sin(2 * np.pi * body_hz * t) * np.exp(-t / 0.009)
        return ((0.9 * snap + 0.45 * ring + 0.35 * knock) * amp).astype(np.float32)

    # Real recorded click (owner's pick, 2026-11-08): sounds/click.wav = press + release, onset at
    # ~4 ms. Each click gets a little random level and pitch so repeats don't sound identical.
    sample = None
    sp = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sounds", "click.wav")
    if os.path.exists(sp):
        with wave.open(sp, "rb") as w:
            sample = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32) / 32768
        sample *= 0.35 / max(1e-6, np.abs(sample).max())

    for t, kind in events:
        if kind == "click" and sample is not None:
            rate = rng.uniform(0.96, 1.04)  # +-4% pitch/speed
            idx = np.arange(0, len(sample) - 1, rate)
            s = np.interp(idx, np.arange(len(sample)), sample).astype(np.float32) * rng.uniform(0.8, 1.05)
            parts = [(-0.004, s)]
        elif kind == "click":  # fallback synth: press, then a softer, slightly higher release 80-120 ms later
            snap = rng.uniform(3600, 4600); body = rng.uniform(900, 1300); amp = rng.uniform(0.30, 0.38)
            parts = [(0.0, switch(amp, snap, body)),
                     (rng.uniform(0.08, 0.12), switch(amp * 0.6, snap * 1.08, body * 1.1))]
        else:
            parts = [(0.0, burst(24, rng.uniform(3.0, 4.5), rng.uniform(0.10, 0.17), 0, rng.uniform(0.35, 0.6)))]
        for dt, s in parts:
            i = int((t + dt) * sr)
            i = max(0, i)
            if 0 <= i < len(buf):
                j = min(len(buf), i + len(s))
                buf[i:j] += s[: j - i]
    pcm = (np.clip(buf, -1, 1) * 32767).astype("<i2")
    with wave.open(out_wav, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes(pcm.tobytes())
    return out_wav

def cmd_mix(a):
    script = load_json(a.script)
    tl, marks = load_timeline(a.timeline)
    reattach = (tl.get("page") or {}).get("look") == "b"   # look B: a '+' after a dropped line follows the last present one
    total = probe_dur(a.clip)
    # Which lines have their mark in this take (durations don't matter for that); the others are dropped.
    present = line_starts(script["segments"], marks, [0.0] * len(script["segments"]), drop_missing=True, reattach=reattach)
    paths = []
    for seg, t in zip(script["segments"], present):
        if t is None:
            paths.append(None)
            continue
        p, _ = cached_audio(seg["text"], a.audio_dir, {"clip": script.get("clip"), "at": seg["at"]}, speed=script_speed(script))
        if not p:
            sys.exit(f"error: no audio for line '{seg['at']}' - run `tts` first")
        paths.append(p)
    starts = line_starts(script["segments"], marks, [probe_dur(p) if p else 0.0 for p in paths], drop_missing=True,
                         reattach=reattach)
    # Lines whose mark is not in this take are left out (fit reports them as dropped: no mark).
    keep = [k for k, t in enumerate(starts) if t is not None]
    for k, t in enumerate(starts):
        if t is None:
            print(f"  dropped line '{script['segments'][k]['at']}': no mark in this take", file=sys.stderr)
    if not keep:
        sys.exit("error: no narration line has its mark in this take")
    texts = [script["segments"][k]["text"] for k in keep]
    placed = [(paths[k], starts[k] + LEAD) for k in keep]
    inputs, filters = [], []
    natural = getattr(a, "natural", False)
    # Script key `"mix": "b"`: near-silent room (fan + hiss at MIX_B_BG of today's level, no hum), a fixed
    # per-line gain offset (+-1.5 dB), a per-line tempo of 1.00-1.03 (never slower: a line never runs
    # longer than the saved audio that fit, voiceSync and the recorder time it by), presence EQ and
    # compressor, no echo. LEAD and FOLLOW_GAP are unchanged.
    mix_b = script.get("mix") == "b"
    bg = BG_LEVEL * (MIX_B_BG if mix_b else 1.0)
    mix_b_iv = []   # mix b: each line's [start, end] in the clip (for the room-tone match)
    for k, (audio, start) in enumerate(placed):
        inputs += ["-i", audio]
        ms = int(start * 1000)
        # --natural: each line a touch faster or slower (deterministic per text, +-3%), like a
        # person who doesn't speak every sentence at the same pace.
        tempo = ""
        h = int(hashlib.sha256(texts[k].encode("utf8")).hexdigest()[:8], 16)
        if mix_b:
            tp = 1.0 + (h % 31) / 1000
            tempo = f",atempo={tp:.3f}"
            g = int(hashlib.sha256(("gain\0" + texts[k]).encode("utf8")).hexdigest()[:8], 16)
            tempo += f",volume={-1.5 + (g % 31) / 10:.1f}dB"
            mix_b_iv.append((start, start + probe_dur(audio) / float(f"{tp:.3f}")))
        elif natural:
            tempo = f",atempo={0.97 + (h % 61) / 1000:.3f}"
        filters.append(f"[{k}:a]aresample=48000,aformat=channel_layouts=mono{tempo},adelay={ms}|{ms}[v{k}]")
    n = len(placed)
    if mix_b:
        return mix_b_finish(a, inputs, filters, n, total, mix_b_iv)
    # Room tone: brown noise + faint 110 Hz hum at one fixed level, no fades/ducking (VOICE.md section 3).
    # BG_LEVEL scales the room tone and the mic hiss together (owner, 2026-12-02: 0.6).
    filters.append(f"anoisesrc=color=brown:amplitude=0.07:duration={total:.2f}:sample_rate=48000:seed=7,"
                   f"highpass=f=60,lowpass=f=1000,volume={0.9 * bg:.3f}[fan]")
    filters.append(f"sine=frequency=110:duration={total:.2f}:sample_rate=48000,volume={0.0 if mix_b else 0.012 * BG_LEVEL:.4f}[hum]")
    # Mic floor (owner, 2026-11-23): an always-on headset-mic hiss across the whole clip, so the mic
    # sounds open the entire time, not only under the voice lines. ~15 dB under the voice, steady.
    filters.append(f"anoisesrc=color=pink:amplitude=0.16:duration={total:.2f}:sample_rate=48000:seed=3,"
                   f"highpass=f=150,lowpass=f=6000,volume={bg if mix_b else BG_LEVEL:.{3 if mix_b else 2}f}[hiss]")
    filters.append("".join(f"[v{k}]" for k in range(n)) + f"amix=inputs={n}:normalize=0[voice]")
    # --natural: put the voice in the same room as the room tone: headset/laptop-mic band
    # (cut lows and the airy top), a little presence, light compression, a small-room echo.
    # Mix b: the same band, presence and compression, without the echo.
    room = ("highpass=f=95,lowpass=f=8000,equalizer=f=2800:t=q:w=1.2:g=2,"
            "acompressor=threshold=-22dB:ratio=3:attack=8:release=150,") if mix_b else \
           ("highpass=f=95,lowpass=f=8000,equalizer=f=2800:t=q:w=1.2:g=2,"
            "acompressor=threshold=-22dB:ratio=3:attack=8:release=150,"
            "aecho=0.85:0.55:19|31:0.14|0.08,") if natural else ""
    filters.append(f"[voice]{room}loudnorm=I=-16:TP=-1.5[vn]")
    # Click sounds are off (owner, 2026-11-09: no mouse-click sound); voice + room tone only.
    # --foley turns them back on for a one-off.
    os.makedirs(os.path.dirname(os.path.abspath(a.out)) or ".", exist_ok=True)
    ev = input_events(a.timeline) if getattr(a, "foley", False) else []
    extra, foley_wav = [], None
    if ev:
        foley_wav = os.path.abspath(a.out) + ".foley.wav"
        make_foley(ev, total, foley_wav)
        extra = ["-i", foley_wav]
        filters.append(f"[{n + 1}:a]aformat=sample_rates=48000:channel_layouts=mono,volume=0.8[fx]")
        filters.append("[vn][fan][hum][hiss][fx]amix=inputs=5:normalize=0,aresample=48000,"
                       "aformat=sample_rates=48000:channel_layouts=stereo[aout]")
    else:
        filters.append("[vn][fan][hum][hiss]amix=inputs=4:normalize=0,aresample=48000,"
                       "aformat=sample_rates=48000:channel_layouts=stereo[aout]")
    cmd = ["ffmpeg", "-v", "error", "-y", *inputs, "-i", a.clip, *extra, "-filter_complex", ";".join(filters),
           "-map", f"{n}:v", "-map", "[aout]", *(["-c:v", "copy"] if video_codec(a.clip) == "h264" else MIX_X264),
           "-movflags", "+faststart", "-c:a", "aac", "-b:a", "160k", "-t", f"{total:.2f}", a.out]
    try:
        subprocess.run(cmd, check=True)
    finally:
        if foley_wav and os.path.exists(foley_wav):
            os.remove(foley_wav)
    print(f"wrote {a.out} ({probe_dur(a.out):.2f}s, {n} lines, {len(ev)} click/key sounds)")
    return 0


# Mix b room tone (owner, 2026-12-10: one continuous floor, no step when a line starts or ends). The saved
# lines carry the cloned reference's own noise floor (about -45 dBFS before loudnorm, ~-36 after); a room
# tone far below it made the hiss switch on and off with the voice. So: a mild expander on each line (before
# tempo/gain; durations unchanged) lowers its floor between words, the remaining floor is measured in the
# voice as heard, and one steady room tone (the usual fan + hiss, no hum) runs under the whole clip at that
# level + MIX_B_ROOM_DB, with no fades and no gating.
MIX_B_VOICE = "highpass=f=95,lowpass=f=8000,equalizer=f=2800:t=q:w=1.2:g=2,acompressor=threshold=-22dB:ratio=3:attack=8:release=150,loudnorm=I=-16:TP=-1.5"
MIX_B_EXPAND = "agate=threshold=-36dB:ratio=3:range=0.2:knee=4:attack=5:release=140:detection=rms"
MIX_B_ROOM_DB = 3.5   # in a pause inside a line its residual floor adds to the room tone (~+1.5 dB over the
                      # room tone alone), so pauses and the gaps between lines sit within 2 dB
MIX_B_BED = ("anoisesrc=color=brown:amplitude=0.07:duration={d:.2f}:sample_rate=48000:seed=7,highpass=f=60,lowpass=f=1000,volume=0.9[fan];"
             "anoisesrc=color=pink:amplitude=0.16:duration={d:.2f}:sample_rate=48000:seed=3,highpass=f=150,lowpass=f=6000[hiss];"
             "[fan][hiss]amix=inputs=2:normalize=0[bed]")

def _f32(args):
    import numpy as np
    raw = subprocess.run(["ffmpeg", "-v", "error", *args, "-ac", "1", "-ar", "48000", "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(np.float64)

def mix_b_floor(x, intervals, sr=48000):
    """RMS of the noise floor inside the voice lines: per line, the 21 ms windows within 3 dB of its 5th
    percentile (digital silence left out); the median over lines."""
    import numpy as np
    w, out = 1024, []
    for s0, e0 in intervals:
        seg = x[int((s0 + 0.1) * sr):int((e0 - 0.05) * sr)]
        db = np.array([10 * np.log10(np.mean(seg[i:i + w] ** 2) + 1e-20) for i in range(0, len(seg) - w, w // 2)])
        db = db[db > -90]
        if len(db) >= 8:
            lo = np.percentile(db, 5)
            out.append(10 ** (np.mean(db[db <= lo + 3.0]) / 20))
    return float(np.median(out)) if out else None

def mix_b_finish(a, inputs, filters, n, total, intervals):
    """Mix b output: the voice (cmd_mix's per-line chains + expander, then the voice chain) over one
    continuous room tone matched to the voice's own floor."""
    import numpy as np
    out_abs = os.path.abspath(a.out)
    os.makedirs(os.path.dirname(out_abs) or ".", exist_ok=True)
    voice_wav, room_raw = out_abs + ".voice.wav", out_abs + ".room.f32"
    foley_wav = None
    try:
        fs = [f.replace("aformat=channel_layouts=mono,", f"aformat=channel_layouts=mono,{MIX_B_EXPAND},", 1) for f in filters]
        fs.append("".join(f"[v{k}]" for k in range(n)) + f"amix=inputs={n}:normalize=0,{MIX_B_VOICE},"
                  f"apad,atrim=0:{total:.3f}[vn]")
        subprocess.run(["ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex", ";".join(fs), "-map", "[vn]",
                        "-ar", "48000", "-ac", "1", "-c:a", "pcm_f32le", voice_wav], check=True)
        floor = mix_b_floor(_f32(["-i", voice_wav]), intervals)
        if floor is None:
            sys.exit("error: mix b: no quiet stretch inside the lines to measure the floor")
        bed = _f32(["-filter_complex", MIX_B_BED.format(d=total + 0.5), "-map", "[bed]"])
        target = floor * 10 ** (MIX_B_ROOM_DB / 20)
        (bed * (target / max(1e-9, float(np.sqrt(np.mean(bed * bed)))))).astype("<f4").tofile(room_raw)
        ev = input_events(a.timeline) if getattr(a, "foley", False) else []
        fx_in, fx_f = [], ""
        if ev:
            foley_wav = out_abs + ".foley.wav"
            make_foley(ev, total, foley_wav)
            fx_in, fx_f = ["-i", foley_wav], "[3:a]aformat=sample_rates=48000:channel_layouts=mono,volume=0.8[fx];"
        mixf = (f"{fx_f}[1:a]aformat=sample_rates=48000:channel_layouts=mono[vn];"
                "[2:a]aformat=sample_rates=48000:channel_layouts=mono[room];"
                f"[vn][room]{'[fx]' if ev else ''}amix=inputs={3 if ev else 2}:normalize=0,aresample=48000,"
                "aformat=sample_rates=48000:channel_layouts=stereo[aout]")
        cmd = ["ffmpeg", "-v", "error", "-y", "-i", a.clip, "-i", voice_wav, "-f", "f32le", "-ar", "48000", "-ac", "1", "-i", room_raw,
               *fx_in, "-filter_complex", mixf, "-map", "0:v", "-map", "[aout]",
               *(["-c:v", "copy"] if video_codec(a.clip) == "h264" else MIX_X264),
               "-movflags", "+faststart", "-c:a", "aac", "-b:a", "160k", "-t", f"{total:.2f}", a.out]
        subprocess.run(cmd, check=True)
    finally:
        for f in (voice_wav, room_raw, foley_wav):
            if f and os.path.exists(f):
                os.remove(f)
    print(f"wrote {a.out} ({probe_dur(a.out):.2f}s, {n} lines, mix b: room tone {20 * math.log10(target):.1f} dBFS, "
          f"lines' floor {20 * math.log10(floor):.1f} dBFS)")
    return 0


# ---------------------------------------------------------------- rewrite

def find_voice_rules():
    p = os.environ.get("NARRATE_VOICE_RULES") or _find_local(os.path.join("instructions", "VOICE.md"))
    return open(p, encoding="utf8").read() if p else ""

def run_claude(prompt, model):
    exe = shutil.which("claude")
    if not exe:
        return None, "claude CLI not found on PATH (npm i -g @anthropic-ai/claude-code)"
    cmd = [exe, "-p", "--output-format", "json", "--model", model, "--tools", "",
           "--no-session-persistence"]
    try:  # prompt via stdin: avoids Windows command-line length limits
        r = subprocess.run(cmd, input=prompt, capture_output=True, text=True, encoding="utf8", timeout=600)
    except (OSError, subprocess.TimeoutExpired) as e:
        return None, f"claude CLI failed: {e}"
    if r.returncode != 0:
        return None, f"claude CLI exit {r.returncode}: {(r.stderr or r.stdout)[-400:]}"
    try:
        env = json.loads(r.stdout)
    except ValueError:
        return None, "claude CLI returned non-JSON output"
    if env.get("is_error"):
        return None, f"claude CLI error: {str(env.get('result'))[:400]}"
    return env.get("result", ""), None

def parse_rewrites(text):
    m = re.search(r"\{.*\}", text or "", re.S)
    if not m:
        raise ValueError("no JSON object in LLM reply")
    data = json.loads(m.group(0))
    return {int(x["i"]): x["text"].strip() for x in data.get("lines", []) if x.get("text", "").strip()}

def word_bounds(r):
    hi = r["targetWords"]
    return max(3, int(hi * 0.75)), hi

def build_prompt(script, fit, rules):
    flagged = [r for r in fit["lines"] if r["flag"] in REWRITABLE]
    ctx = "\n".join(f"[{r['i']}] at={r['at']} slot={r['slot']}s: {script['segments'][r['i']]['text']}"
                    for r in fit["lines"])
    asks = "\n".join(
        f"- i={r['i']} at={r['at']}: slot {r['slot']}s, spoken now {r['duration']}s "
        f"({'overlaps next line by ' + str(r['overlap']) + 's' if r['flag'] == 'overlap' else 'leaves ' + str(r['gap']) + 's of silence'}). "
        f"Current {r['words']} words. New line: {word_bounds(r)[0]} to {word_bounds(r)[1]} words (count them)."
        for r in flagged)
    return f"""You are editing the voice-over script for a screen-recorded docs QA clip.
Follow these narration rules exactly:

<rules>
{rules or '(rules file not found: casual, short sentences, a few umm/uh fillers, no timing-specific lines)'}
</rules>

Whole script for context (clip {fit['clip']}; the voice reads ~{WPS} words per second, and each line starts {LEAD}s after its slot begins):
{ctx}

Rewrite ONLY these lines so each fits its slot:
{asks}

Keep the meaning, facts, page/framework names and the line's role (intro, IDE, demo, evidence, notepad, ending).
For a gap, fill it with natural talk: expand on what the script already says (what is being tested, what happened, the reason),
stated as results, never "now I'm clicking". NEVER invent actions, checks, errors or facts that the script doesn't already state
(no "I reloaded", "I checked the console" unless it's in the script); restating and fillers are fine.
Don't touch other lines. Reply with ONLY a JSON object, no prose:
{{"lines": [{{"i": <index>, "text": "<new line>"}}]}}"""

def rewrite_once(script_p, fit, out_p, model, in_place=False, page=None):
    script = load_json(script_p)
    if page:
        script["page"] = page  # existing "page" is kept as loaded otherwise
    if not any(r["flag"] in REWRITABLE for r in fit["lines"]):
        print("rewrite: nothing to rewrite (past-end marks need a new timeline, not new text)"); return script_p, False
    rows = {r["i"]: r for r in fit["lines"] if r["flag"] in REWRITABLE}
    allowed = set(rows)
    prompt = build_prompt(script, fit, find_voice_rules())
    new, best_err = {}, None
    for attempt in range(3):  # LLMs miscount words: check sizes and send the misses back
        reply, err = run_claude(prompt, model)
        if err:
            print(f"rewrite skipped: {err}", file=sys.stderr); return script_p, False
        try:
            got = parse_rewrites(reply)
        except ValueError as e:
            print(f"rewrite attempt {attempt + 1}: {e}", file=sys.stderr); continue
        got = {i: t for i, t in got.items() if i in allowed}
        misses = []
        for i, t in got.items():
            lo, hi = word_bounds(rows[i])
            if not lo <= words(t) <= hi:
                misses.append(f"- i={i}: your line has {words(t)} words, it must be {lo} to {hi}: {t}")
        err_total = sum(max(0, words(t) - word_bounds(rows[i])[1]) * 3 + max(0, word_bounds(rows[i])[0] - words(t))
                        for i, t in got.items())
        if got and (best_err is None or err_total < best_err):
            new, best_err = got, err_total
        if got and not misses:
            break
        print(f"rewrite attempt {attempt + 1}: {len(misses)} line(s) off size, retrying", file=sys.stderr)
        prompt += ("\n\nYour previous reply had lines of the wrong size:\n" + "\n".join(misses) +
                   "\nFix them and reply again with the full JSON object for all requested lines.")
    if not new:
        print("rewrite skipped: no usable reply", file=sys.stderr); return script_p, False
    old_lines = [f"[{s['at']}] {s['text']}" for s in script["segments"]]
    for i, text in new.items():
        if i in allowed:
            script["segments"][i]["text"] = text
    new_lines = [f"[{s['at']}] {s['text']}" for s in script["segments"]]
    dest = script_p if in_place else out_p
    save_json(dest, script)
    diff = "\n".join(difflib.unified_diff(old_lines, new_lines, os.path.basename(script_p), os.path.basename(dest), lineterm=""))
    with open(dest + ".diff", "w", encoding="utf8", newline="\n") as f:
        f.write(diff + "\n")
    print(diff or "rewrite: LLM returned no changes")
    print(f"wrote {dest} (+ .diff)")
    return dest, bool(diff)

def default_rewrite_out(script_p):
    base, ext = os.path.splitext(script_p)
    return base + ".rewritten" + (ext or ".json")

def cmd_rewrite(a):
    fit = load_json(a.fit)
    out = a.out or default_rewrite_out(a.script)
    _, changed = rewrite_once(a.script, fit, out, a.model, a.in_place, a.page)
    return 0 if changed or not any(r["flag"] in REWRITABLE for r in fit["lines"]) else 1


# ---------------------------------------------------------------- all

def cmd_all(a):
    script_p = a.script
    work = a.out_script or (a.script if a.in_place else default_rewrite_out(a.script))
    fit_p = os.path.splitext(a.out)[0] + ".fit.json"
    for rnd in range(3):
        fit = compute_fit(script_p, a.timeline, a.audio_dir, a.clip, a.max_overlap, a.max_gap)
        print_fit(fit)
        if fit["ok"] or rnd == 2 or a.no_rewrite:
            break
        print(f"\n== rewrite round {rnd + 1} ==")
        script_p, changed = rewrite_once(script_p, fit, work, a.model, in_place=(script_p == work), page=a.page)
        if not changed:
            break
    a.script = script_p
    cmd_tts(a)
    fit = compute_fit(script_p, a.timeline, a.audio_dir, a.clip, a.max_overlap, a.max_gap)
    save_json(fit_p, fit)
    print_fit(fit)
    cmd_mix(a)
    if not fit["ok"]:
        print("warning: final fit still has flagged lines (see " + fit_p + ")", file=sys.stderr)
        return 1 if a.strict else 0
    return 0


# ---------------------------------------------------------------- tag-pages

def cmd_tag_pages(a):
    """Add "page" to each narration/scripts/*.json that lacks it, from assignment.json links."""
    root = a.repo
    pages = load_json(os.path.join(root, "assignment.json")).get("pages", [])
    by_clip = {}
    for pg in pages:
        for l in pg.get("links") or []:
            for v in (l.get("clip"), l.get("narration")):
                if v:
                    key = os.path.splitext(os.path.basename(str(v)))[0]
                    by_clip.setdefault(key, pg.get("id"))
    sdir = os.path.join(root, "narration", "scripts")
    tagged = had = 0; untagged = []
    for fn in sorted(os.listdir(sdir)) if os.path.isdir(sdir) else []:
        if not fn.endswith(".json") or fn.endswith(".fit.json"):
            continue
        sp = os.path.join(sdir, fn); s = load_json(sp)
        if not isinstance(s, dict) or "segments" not in s:
            continue
        if s.get("page"):
            had += 1; continue
        clip = s.get("clip") or os.path.splitext(fn)[0]
        pid = by_clip.get(clip) or by_clip.get(os.path.splitext(fn)[0])
        if pid:
            set_page(sp, s, pid); tagged += 1
        else:
            untagged.append(fn)
    print(f"tag-pages {root}: tagged {tagged}, already {had}, untagged {len(untagged)}")
    for fn in untagged:
        print(f"  untagged: {fn}")
    return 0


# ---------------------------------------------------------------- lint

LINT_MAX_SCRIPTS = 3   # a sentence in more scripts than this reads as a template (VOICE §5)
LINT_MIN_WORDS = 3     # shorter bits ("ok so", "yeah") are fillers, not sentences

def lint_sentences(text):
    """Normalized sentences of one line: lowercased, fillers/punctuation dropped, spaces collapsed."""
    out = []
    for raw in re.split(r"(?<=[.!?])\s+", text):
        norm = " ".join(re.findall(r"[a-z0-9']+", raw.lower()))
        norm = re.sub(r"\b(umm|um|uh|ahh|ah)\b ?", "", norm).strip()
        if len(norm.split()) >= LINT_MIN_WORDS:
            out.append(norm)
    return out

def lint_scripts(paths, max_scripts=LINT_MAX_SCRIPTS):
    """[(sentence, [script names])] for sentences found in more than max_scripts scripts."""
    seen = {}
    for sp in paths:
        s = load_json(sp)
        if not isinstance(s, dict) or "segments" not in s:
            continue
        name = os.path.basename(sp)
        for seg in s["segments"]:
            for sent in lint_sentences(seg.get("text", "")):
                seen.setdefault(sent, set()).add(name)
    return sorted(((k, sorted(v)) for k, v in seen.items() if len(v) > max_scripts), key=lambda kv: -len(kv[1]))

LINT_OPENER_SHARE = 0.15   # one two-word opener on more than this share of a repo's lines reads as a template
LINT_FILLERS = {"umm", "um", "uh"}
BANNED_WORD_RE = re.compile(r"(?<![\w'-])(ok|okay)(?![\w'-])", re.I)   # banned in new scripts (owner)

def lint_openers(paths):
    """Per repo (the paths given together): (lines, Counter of first-two-word openers, [(script, at, text)]
    lines with the standalone word ok/okay). Openers are lowercased, umm/um/uh dropped."""
    from collections import Counter
    lines, openers, banned = 0, Counter(), []
    for sp in paths:
        s = load_json(sp)
        if not isinstance(s, dict) or "segments" not in s:
            continue
        for seg in s["segments"]:
            text = seg.get("text", "")
            ws = [w for w in re.findall(r"[a-z0-9']+", text.lower()) if w not in LINT_FILLERS]
            if not ws:
                continue
            lines += 1
            openers[" ".join(ws[:2])] += 1
            if BANNED_WORD_RE.search(text):
                banned.append((os.path.basename(sp), seg.get("at"), text))
    return lines, openers, banned

def cmd_lint(a):
    """Soft repetition check over narration/scripts/*.json: warns, never fails (exit 0)."""
    paths, groups = [], []
    for r in a.paths:
        d = os.path.join(r, "narration", "scripts") if os.path.isdir(os.path.join(r, "narration", "scripts")) else r
        if os.path.isdir(d):
            g = [p for p in sorted(glob.glob(os.path.join(d, "*.json"))) if not p.endswith((".fit.json", ".rewritten.json"))]
        else:
            g = [d]
        paths += g
        groups.append((r, g))
    hits = lint_scripts(paths, a.max_scripts)
    for sent, names in hits:
        print(f"warning: in {len(names)} scripts: \"{sent}\"", file=sys.stderr)
        for n in names:
            print(f"  {n}", file=sys.stderr)
    print(f"lint: {len(paths)} scripts, {len(hits)} repeated sentence(s) (more than {a.max_scripts} scripts)")
    # Openers and banned words, per repo (each path given is one repo / dir / file set).
    for r, g in groups:
        n, openers, banned = lint_openers(g)
        if not n:
            continue
        over = [(o, c) for o, c in openers.most_common() if c > LINT_OPENER_SHARE * n]
        for o, c in over:
            print(f"warning: {r}: \"{o} ...\" opens {c} of {n} lines ({100 * c / n:.0f}%, limit {LINT_OPENER_SHARE:.0%})",
                  file=sys.stderr)
        for name, at, text in banned:
            print(f"warning: {r}: {name} '{at}' says ok/okay (banned in new scripts): {text[:120]}", file=sys.stderr)
        top = ", ".join(f"\"{o}\" {c}" for o, c in openers.most_common(3))
        print(f"lint: {r}: {n} lines, top openers {top}; {len(over)} over {LINT_OPENER_SHARE:.0%}, {len(banned)} line(s) with ok/okay")
    return 0


# ---------------------------------------------------------------- import-cache

def cmd_import(a):
    os.environ["NARRATE_LEGACY_CACHE"] = a.src
    n = hit = 0
    for sp in a.scripts:
        s = load_json(sp)
        for seg in s["segments"]:
            n += 1
            p, src = cached_audio(seg["text"], a.audio_dir, {"clip": s.get("clip"), "at": seg["at"]}, speed=script_speed(s))
            hit += bool(p)
    print(f"import-cache: {hit}/{n} lines now in {a.audio_dir}")
    return 0


# ---------------------------------------------------------------- voice-id

def cmd_voice_id(a):
    """Print (and with --write, save) the reference sha256 so CI can find cached audio without the wav."""
    sha = ref_sha()
    if not sha:
        sys.exit("error: no reference voice found (VOICE_REF_WAV, VOICE_REF_SHA256 or narration/voice.json)")
    print(f"refSha256 {sha}  (from {_REF_SHA_SRC}; model {MODEL})")
    if a.write:
        save_json(a.write, {"refSha256": sha, "model": MODEL,
                            "note": "sha256 of the private reference voice wav; cache key input only, "
                                    "not a secret. The wav itself is never committed (VOICE.md section 2)."})
        print(f"wrote {a.write}")
    return 0


# ---------------------------------------------------------------- cli

def main(argv=None):
    ap = argparse.ArgumentParser(prog="narrate.py", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)

    def common(p, fitopts=False, clipopt=True, audio_default=True):
        p.add_argument("--audio-dir", default=default_audio_dir() if audio_default else None)
        if fitopts:
            if clipopt:
                p.add_argument("--clip", help="clip .webm/.mp4 (for the last slot's end; auto-found if omitted)")
            p.add_argument("--max-overlap", type=float, default=MAX_OVERLAP)
            p.add_argument("--max-gap", type=float, default=MAX_GAP)
        return p

    p = common(sub.add_parser("fit"), True, audio_default=False); p.add_argument("script"); p.add_argument("timeline")
    p.add_argument("--out", help="fit json path (default <script dir>/<clip>.fit.json)"); p.set_defaults(fn=cmd_fit)

    p = common(sub.add_parser("tts")); p.add_argument("script")
    p.add_argument("--page", help="page id (assignment.json) to store as the script's \"page\""); p.set_defaults(fn=cmd_tts)

    p = common(sub.add_parser("mix")); p.add_argument("script"); p.add_argument("clip")
    p.add_argument("timeline"); p.add_argument("out")
    p.add_argument("--natural", action="store_true",
                   help="mic EQ, light compression, small-room echo, +-3%% pace per line (less robotic)")
    p.add_argument("--foley", action="store_true",
                   help="add mouse-click sounds at the clip's input events (off by default since 2026-11-09)")
    p.add_argument("--no-foley", action="store_true", help="no-op (clicks are off by default); kept for old callers")
    p.set_defaults(fn=cmd_mix)

    p = sub.add_parser("rewrite"); p.add_argument("script"); p.add_argument("timeline")
    p.add_argument("--fit", required=True); p.add_argument("--out"); p.add_argument("--in-place", action="store_true")
    p.add_argument("--page", help="page id to store as the script's \"page\"")
    p.add_argument("--model", default=os.environ.get("NARRATE_LLM_MODEL", "sonnet")); p.set_defaults(fn=cmd_rewrite)

    p = common(sub.add_parser("all"), True, clipopt=False); p.add_argument("script"); p.add_argument("clip")
    p.add_argument("timeline"); p.add_argument("out")
    p.add_argument("--model", default=os.environ.get("NARRATE_LLM_MODEL", "sonnet"))
    p.add_argument("--out-script", help="where rewritten script goes (default <script>.rewritten.json)")
    p.add_argument("--in-place", action="store_true"); p.add_argument("--no-rewrite", action="store_true")
    p.add_argument("--page", help="page id to store as the script's \"page\"")
    p.add_argument("--strict", action="store_true", help="exit 1 if the final fit is still flagged")
    p.set_defaults(fn=cmd_all)

    p = common(sub.add_parser("import-cache")); p.add_argument("scripts", nargs="+")
    p.add_argument("--from", dest="src", required=True); p.set_defaults(fn=cmd_import)

    p = sub.add_parser("tag-pages"); p.add_argument("repo", help="repo root with assignment.json")
    p.set_defaults(fn=cmd_tag_pages)

    p = sub.add_parser("lint", help="warn on sentences repeated across scripts, overused openers, ok/okay (never fails)")
    p.add_argument("paths", nargs="+", help="repo roots, narration/scripts dirs or script files")
    p.add_argument("--max-scripts", type=int, default=LINT_MAX_SCRIPTS)
    p.set_defaults(fn=cmd_lint)

    p = sub.add_parser("voice-id"); p.add_argument("--write", metavar="narration/voice.json")
    p.set_defaults(fn=cmd_voice_id)

    a = ap.parse_args(argv)
    try:
        return a.fn(a)
    except KeyError as e:  # unresolved mark label: script and timeline don't match
        print(f"error: {e.args[0]}", file=sys.stderr)
        return 2

if __name__ == "__main__":
    sys.exit(main())
