"""Delivery speed-up for narrated failure clips (❌/⚠️ pages on look B).

The take, timeline, fit, checks and review all stay at 1x; only the delivered (uploaded) file is sped up.

  python speed.py <in.mp4> <out.mp4>        one clip by hand (e.g. into 3-output/<date>/work/)

Video setpts=PTS/SPEED, audio atempo=SPEED (pitch kept), libx264 crf 20 preset faster yuv420p, aac 160k,
+faststart. The output must have video and audio and last input/SPEED (within 0.3 s). The output carries
the marker comment `qa-speed=<SPEED>` (deliver.py adds `src=<source sha256>`); a file that already has one is never sped again.
"""
import json, os, subprocess, sys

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


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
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
