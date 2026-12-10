"""Delivery speed-up for narrated failure clips (❌/⚠️ pages on look B).

The take, timeline, fit, checks and review all stay at 1x; only the delivered (uploaded) file is sped up.

  python speed.py <in.mp4> <out.mp4>        one clip by hand (e.g. into 3-output/<date>/work/)
  python speed.py --run <run> [--jobs 2]    CI report job: every <run>/narration/<clip>.narrated.mp4 to
                                            <run>/deliver/<clip>.mp4 (marker src=<sha256 of the narrated mp4>).
                                            A clip that fails is warned about and skipped; exit 0.

Video setpts=PTS/SPEED, audio atempo=SPEED (pitch kept), libx264 crf 20 preset faster yuv420p, aac 160k,
+faststart. The output must have video and audio and last input/SPEED (within 0.3 s). The output carries
the marker comment `qa-speed=<SPEED>` (deliver.py adds `src=<source sha256>`); a file that already has one is never sped again.
"""
import glob, hashlib, json, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

SPEED = 1.2           # the one delivery factor
TOLERANCE_S = 0.3     # output duration vs input / SPEED
MARKER = f"qa-speed={SPEED}"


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


def speed_copy(src, dst, speed=SPEED, tag=None):
    """Write a sped-up copy of the narrated mp4 src to dst and verify it. Returns dst's probe dict.
    `tag` is appended to the marker comment (deliver.py puts the source's sha256 there).
    Raises when src is already sped, has no audio, or the output fails the checks (dst is then removed)."""
    info = probe(src)
    if 'qa-speed=' in info['comment']:
        raise RuntimeError(f'{src} is already sped up ({info["comment"]}); not speeding it twice')
    if not (info['video'] and info['audio']):
        raise RuntimeError(f'{src} needs a video and an audio stream (video={info["video"]}, audio={info["audio"]})')
    os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
    tmp = dst + '.part.mp4'
    cmd = ['ffmpeg', '-y', '-v', 'error', '-i', src,
           '-filter_complex', f'[0:v]setpts=PTS/{speed}[v];[0:a]atempo={speed}[a]', '-map', '[v]', '-map', '[a]',
           '-c:v', 'libx264', '-crf', '20', '-preset', 'faster', '-pix_fmt', 'yuv420p',
           '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart',
           '-metadata', f'comment=qa-speed={speed}' + (f' {tag}' if tag else ''), tmp]
    r = subprocess.run(cmd, capture_output=True, text=True, encoding='utf8')
    try:
        if r.returncode != 0:
            raise RuntimeError(f'ffmpeg failed: {r.stderr.strip()[-300:]}')
        out = probe(tmp)
        want = info['duration'] / speed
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


def speed_run(run, jobs=2):
    """Sped copy of every narrated clip of a run folder, into <run>/deliver/<clip>.mp4 (deliver.py uses them)."""
    srcs = sorted(glob.glob(os.path.join(run, 'narration', '*.narrated.mp4')))

    def one(src):
        dst = os.path.join(run, 'deliver', os.path.basename(src)[:-len('.narrated.mp4')] + '.mp4')
        try:
            out = speed_copy(src, dst, tag=f'src={sha256(src)}')
            print(f'speed: {dst} ({SPEED}x, {out["duration"]:.2f}s)', flush=True)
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
