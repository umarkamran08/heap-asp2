"""Delivery speed-up for narrated failure clips (❌/⚠️ pages on look B).

The take, timeline, fit, checks and review all stay at 1x; only the delivered (uploaded) file is sped up.

  python speed.py <in.mp4> <out.mp4>        one clip by hand (e.g. into 3-output/<date>/work/)
  python speed.py --run <run> [--jobs 2]    CI report job: every <run>/narration/<clip>.narrated.mp4 to
                                            <run>/deliver/<clip>.mp4 (marker src=<sha256 of the narrated mp4>).
                                            A clip that fails is warned about and skipped; exit 0. A clip already
                                            delivered from the same source (also under its names.json name) is
                                            skipped. Next in CI: loom_badge.py, then names.py on <run>/deliver.

Video setpts=PTS/SPEED, audio atempo=SPEED (pitch kept), libx264 crf 20 preset faster yuv420p, aac 160k,
+faststart. --run also cuts a long silent wait for the agent out of look-B demo clips (wait_cut; needs the repo's
narration/scripts/ under the current directory).
The output must have video and audio and last input/SPEED, less the cut (within 0.3 s). The output carries
the marker comment `qa-speed=<SPEED>` (deliver.py adds `src=<source sha256>`); a file that already has one is never sped again.
"""
import glob, hashlib, json, os, subprocess, sys, threading
from concurrent.futures import ThreadPoolExecutor

SPEED = 1.2           # the one delivery factor
TOLERANCE_S = 0.3     # output duration vs input / SPEED
WAIT_KEEP_S = 3.0     # seconds kept on each side of a cut wait
MARKER = f"qa-speed={SPEED}"
_NAMES_LOCK = threading.Lock()  # names.json is edited from speed_run's worker threads


def probe(path):
    """{'duration': s, 'video': bool, 'audio': bool, 'comment': str} from ffprobe."""
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration:format_tags=comment:stream=codec_type',
                          '-of', 'json', path], capture_output=True, text=True, encoding='utf8')
    if out.returncode != 0:
        raise RuntimeError(f'ffprobe failed on {path}: {out.stderr.strip()[:200]}')
    d = json.loads(out.stdout or '{}')
    fmt = d.get('format') or {}
    kinds = {s.get('codec_type') for s in d.get('streams') or []}
    return {'duration': float(fmt.get('duration') or 0), 'video': 'video' in kinds, 'audio': 'audio' in kinds,
            'comment': ((fmt.get('tags') or {}).get('comment') or '')}


def is_sped(path):
    """True when the file already carries a qa-speed marker (never speed a file twice)."""
    return 'qa-speed=' in probe(path)['comment']


def wait_cut(run, clip):
    """(start, end) seconds of the 1x clip to cut: the silent wait between `sent` and `result` of a look-B take
    (owner, 2026-12-11: get to the problem sooner). Keeps WAIT_KEEP_S after the prompt is sent and before the
    result line. None when the take is not look B, the wait is short, or the script speaks in between."""
    try:
        with open(os.path.join(run, 'videos', clip + '.timeline.json'), encoding='utf8') as f:
            t = json.load(f)
        with open(os.path.join('narration', 'scripts', clip + '.json'), encoding='utf8') as f:
            spoken = [s['at'].split('#')[0] for s in json.load(f)['segments']]
        at = {}
        for m in t['marks']:
            at.setdefault(m['label'], float(m['t']))
        if (t.get('page') or {}).get('look') != 'b' or 'sent' in spoken or 'waiting' in spoken:
            return None
        a, b = at['sent'] + WAIT_KEEP_S, at['result'] - WAIT_KEEP_S
        # A line that plays inside the wait (an action line running on, a click) is never cut.
        if any(a - 0.5 < x['t'] < b for x in t['marks'] if x['label'].split('#')[0] in spoken):
            return None
        return (a, b) if b - a >= 2 else None
    except (OSError, KeyError, ValueError, TypeError):
        return None


def speed_copy(src, dst, speed=SPEED, tag=None, cut=None):
    """Write a sped-up copy of the narrated mp4 src to dst and verify it. Returns dst's probe dict.
    `tag` is appended to the marker comment (deliver.py puts the source's sha256 there).
    Raises when src is already sped, has no audio, or the output fails the checks (dst is then removed)."""
    info = probe(src)
    if 'qa-speed=' in info['comment']:
        raise RuntimeError(f'{src} is already sped up ({info["comment"]}); not speeding it twice')
    if not (info['video'] and info['audio']):
        raise RuntimeError(f'{src} needs a video and an audio stream (video={info["video"]}, audio={info["audio"]})')
    # The cut is trim + concat, not select/aselect: on CI's ffmpeg 8.0.1 select(between(t,..)) kept every
    # frame, so the length check rejected every cut clip and no 1.2x copy was made (2026-12-14).
    if cut:
        a, b = f'{cut[0]:.3f}', f'{cut[1]:.3f}'
        graph = (f'[0:v]trim=end={a},setpts=PTS-STARTPTS[v0];[0:a]atrim=end={a},asetpts=PTS-STARTPTS[a0];'
                 f'[0:v]trim=start={b},setpts=PTS-STARTPTS[v1];[0:a]atrim=start={b},asetpts=PTS-STARTPTS[a1];'
                 f'[v0][a0][v1][a1]concat=n=2:v=1:a=1[vc][ac];[vc]setpts=PTS/{speed}[v];[ac]atempo={speed}[a]')
    else:
        graph = f'[0:v]setpts=PTS/{speed}[v];[0:a]atempo={speed}[a]'
    os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
    tmp = dst + '.part.mp4'
    cmd = ['ffmpeg', '-y', '-v', 'error', '-i', src,
           '-filter_complex', graph, '-map', '[v]', '-map', '[a]',
           '-c:v', 'libx264', '-crf', '20', '-preset', 'faster', '-pix_fmt', 'yuv420p',
           '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart',
           '-metadata', f'comment=qa-speed={speed}' + (f' {tag}' if tag else ''), tmp]
    r = subprocess.run(cmd, capture_output=True, text=True, encoding='utf8')
    try:
        if r.returncode != 0:
            raise RuntimeError(f'ffmpeg failed: {r.stderr.strip()[-300:]}')
        out = probe(tmp)
        want = (info['duration'] - (cut[1] - cut[0] if cut else 0)) / speed
        if not (out['video'] and out['audio']):
            raise RuntimeError(f'sped copy lost a stream (video={out["video"]}, audio={out["audio"]})')
        if abs(out['duration'] - want) > TOLERANCE_S:
            raise RuntimeError(f'sped copy lasts {out["duration"]:.2f}s, expected {want:.2f}s (input {info["duration"]:.2f}s / {speed})')
        os.replace(tmp, dst)
        return out
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def delivered(folder, clip):
    """Paths in a delivery folder that hold this clip: its delivery name(s) from names.json (report/names.py),
    then <clip>.mp4. Only files that exist."""
    try:
        with open(os.path.join(folder, 'names.json'), encoding='utf8') as f:
            names = json.load(f)
    except (OSError, ValueError):
        names = {}
    out = [os.path.join(folder, n) for n, c in sorted(names.items()) if c == clip]
    out.append(os.path.join(folder, clip + '.mp4'))
    return [p for p in out if os.path.isfile(p)]


def forget(folder, path):
    """Delete a stale delivered file and its names.json entry."""
    os.remove(path)
    p = os.path.join(folder, 'names.json')
    with _NAMES_LOCK:
        try:
            with open(p, encoding='utf8') as f:
                names = json.load(f)
        except (OSError, ValueError):
            return
        if names.pop(os.path.basename(path), None) is not None:
            with open(p, 'w', encoding='utf8') as f:
                json.dump(names, f, indent=1)


def speed_run(run, jobs=2):
    """Sped copy of every narrated clip of a run folder, into <run>/deliver/<clip>.mp4 (deliver.py uses them).
    A clip already delivered from the same narrated mp4 (its marker holds the source's sha256), under its clip id or
    its delivery name, is skipped: a second pass never speeds or badges twice. A delivered file from another source
    (the clip was re-mixed) is replaced."""
    srcs = sorted(glob.glob(os.path.join(run, 'narration', '*.narrated.mp4')))
    folder = os.path.join(run, 'deliver')

    def one(src):
        clip = os.path.basename(src)[:-len('.narrated.mp4')]
        dst = os.path.join(folder, clip + '.mp4')
        try:
            sha = sha256(src)
            have = delivered(folder, clip)
            if any(f'src={sha}' in probe(p)['comment'] for p in have):
                print(f'speed: {clip} already delivered from this source, skipped', flush=True)
                return True
            for p in have:
                forget(folder, p)
            cut = wait_cut(run, clip)
            out = speed_copy(src, dst, tag=f'src={sha}', cut=cut)
            print(f'speed: {dst} ({SPEED}x, {out["duration"]:.2f}s' + (f', wait cut {cut[1] - cut[0]:.1f}s' if cut else '') + ')', flush=True)
            return True
        except Exception as e:  # the normal-speed clip is still delivered
            print(f'::warning::1.2x copy failed for {os.path.basename(src)}: {e}', flush=True)
            return False

    with ThreadPoolExecutor(max_workers=max(1, jobs)) as ex:
        ok = sum(ex.map(one, srcs))
    print(f'speed: {ok} of {len(srcs)} narrated clips at {SPEED}x')


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) in (2, 4) and argv[0] == '--run':
        speed_run(argv[1], int(argv[3]) if len(argv) == 4 else 2)
        return 0
    if len(argv) != 2:
        print('usage: python speed.py <in.mp4> <out.mp4>', file=sys.stderr)
        return 2
    src, dst = argv
    if os.path.abspath(src) == os.path.abspath(dst):
        print('in and out must differ', file=sys.stderr)
        return 2
    try:
        out = speed_copy(src, dst)
    except RuntimeError as e:
        print(f'speed: {e}', file=sys.stderr)
        return 1
    print(f'speed: wrote {dst} ({SPEED}x, {out["duration"]:.2f}s)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
