/**
 * Cuts the dead head off a saved take.
 *
 * A take used to open on a still doc page for ~6 s (navigation, a second
 * navigation, waiting for the content) before the cursor first moved. After
 * the clip is saved, the video is cut to start ~1 s before that first move,
 * and every time in <clip>.timeline.json and <clip>.events.jsonl moves back by
 * the same amount (negative times clamp to 0). Never fails the take: on any
 * error it logs and leaves the untrimmed clip in place.
 */
import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

const LEAD_S = 1.0;
const MIN_CUT_S = 0.4;

function shiftTimes(value: unknown, cut: number): void {
  if (Array.isArray(value)) {
    for (const v of value) shiftTimes(v, cut);
    return;
  }
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if (typeof o.t === 'number') o.t = Math.max(0, Math.round((o.t - cut) * 1000) / 1000);
    for (const k of Object.keys(o)) if (k !== 't' && typeof o[k] === 'object') shiftTimes(o[k], cut);
  }
}

function clampTimes(value: unknown, cap: number): void {
  if (!Array.isArray(value)) return;
  for (const v of value) if (v && typeof v === 'object' && typeof (v as { t?: unknown }).t === 'number' && (v as { t: number }).t > cap) (v as { t: number }).t = cap;
}

function probeDurationS(file: string): number | undefined {
  try {
    const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8', timeout: 30_000 });
    const d = parseFloat(out.trim());
    return Number.isFinite(d) && d > 0 ? d : undefined;
  } catch {
    return undefined;
  }
}

/**
 * @param webm the saved clip
 * @param firstMoveS seconds from video start to the first cursor move (null: unknown, no trim)
 * @returns seconds cut (0 when nothing was cut)
 */
/** Seconds trimHead will cut for this first move (0: none). Also read by voice.ts while recording. */
export function headCutS(firstMoveS: number | null): number {
  if (firstMoveS == null || !Number.isFinite(firstMoveS)) return 0;
  const cut = Math.round((firstMoveS - LEAD_S) * 100) / 100;
  return cut < MIN_CUT_S ? 0 : cut;
}

/** Shifts <clip>.timeline.json / .events.jsonl back by `cut`, clamps them to the real end of `video`. */
function shiftSidecars(webm: string, video: string, cut: number): void {
    const tl = webm.replace(/\.webm$/, '.timeline.json');
    if (existsSync(tl)) {
      const doc = JSON.parse(readFileSync(tl, 'utf8')) as Record<string, unknown>;
      for (const k of ['marks', 'checkpoints', 'keyframes']) shiftTimes(doc[k], cut);
      if (typeof doc.durationS === 'number') doc.durationS = Math.max(0, Math.floor((doc.durationS - cut) * 10) / 10);
      if (cut) doc.trimmedHeadS = cut;
      // The end clamp (saveTimeline) still holds on the trimmed file: nothing past its real end.
      if (video !== webm) doc.video = basename(video);
      const real = probeDurationS(video);
      if (real) {
        const cap = Math.floor(real * 10) / 10;
        for (const k of ['marks', 'checkpoints', 'keyframes']) clampTimes(doc[k], cap);
        if (typeof doc.durationS === 'number' && doc.durationS > cap) doc.durationS = cap;
      }
      writeFileSync(tl, JSON.stringify(doc, null, 2));
    }
    const ev = webm.replace(/\.webm$/, '.events.jsonl');
    if (existsSync(ev)) {
      const lines = readFileSync(ev, 'utf8').split('\n').filter((l) => l.trim());
      const out = lines.map((l) => {
        try {
          const e = JSON.parse(l);
          shiftTimes(e, cut);
          return JSON.stringify(e);
        } catch {
          return l;
        }
      });
      writeFileSync(ev, out.join('\n') + (out.length ? '\n' : ''));
    }
}

export function trimClipHead(webm: string, firstMoveS: number | null): number {
  const cut = headCutS(firstMoveS);
  if (!cut || firstMoveS == null) return 0;
  const tmp = webm.replace(/\.webm$/, '.trim.webm');
  try {
    // Re-encoded (VP8, like the recorder's own output): a stream copy can only
    // start on a keyframe, and Playwright's webm has few of them.
    execFileSync(
      'ffmpeg',
      ['-y', '-v', 'error', '-ss', cut.toFixed(2), '-i', webm, '-an', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-crf', '8', '-b:v', '8M', tmp],
      { stdio: 'ignore', timeout: 600_000 },
    );
    if (!existsSync(tmp)) throw new Error('ffmpeg wrote nothing');
    rmSync(webm, { force: true });
    renameSync(tmp, webm);

    shiftSidecars(webm, webm, cut);
    console.log(`   ✂️  Trimmed ${cut.toFixed(1)}s of still head (first cursor move at ${firstMoveS.toFixed(1)}s).`);
    return cut;
  } catch (e) {
    rmSync(tmp, { force: true });
    console.warn(`   Trim note: head not trimmed, clip kept as recorded (${e instanceof Error ? e.message : e})`);
    return 0;
  }
}

/**
 * v2 finding flow: cuts the saved clip at `endS` (the closing line's hold ended; what the page action
 * did after it is not filmed). Marks, checkpoints and keyframes past the new end clamp to it. Never
 * fails the take: on any error the clip stays as recorded.
 */
export function trimClipTail(webm: string, endS: number): number {
  const real = probeDurationS(webm);
  if (!real || endS >= real - 0.5) return 0;
  const tmp = webm.replace(/\.webm$/, '.tail.webm');
  try {
    execFileSync(
      'ffmpeg',
      ['-y', '-v', 'error', '-i', webm, '-t', endS.toFixed(2), '-an', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-crf', '8', '-b:v', '8M', tmp],
      { stdio: 'ignore', timeout: 600_000 },
    );
    if (!existsSync(tmp)) throw new Error('ffmpeg wrote nothing');
    rmSync(webm, { force: true });
    renameSync(tmp, webm);
    shiftSidecars(webm, webm, 0);
    console.log(`   ✂️  v2: cut ${(real - endS).toFixed(1)}s of tail after the closing line (${endS.toFixed(1)}s).`);
    return real - endS;
  } catch (e) {
    rmSync(tmp, { force: true });
    console.warn(`   Trim note: tail not cut, clip kept as recorded (${e instanceof Error ? e.message : e})`);
    return 0;
  }
}

/** Opt-in H.264 output: a harness sets `process.env.AUTORECORD_CODEC ??= 'h264'` in its project config. */
export function h264Enabled(): boolean {
  return process.env.AUTORECORD_CODEC === 'h264';
}

/**
 * One ffmpeg pass: head cut (same cut as trimClipHead) + H.264 <clip>.mp4.
 * On success the .webm is removed and the .mp4 path returned; on failure the
 * .webm stays (untrimmed) and is returned.
 */
export function encodeClipH264(webm: string, firstMoveS: number | null): string {
  const cut = headCutS(firstMoveS);
  const mp4 = webm.replace(/\.webm$/, '.mp4');
  try {
    execFileSync(
      'ffmpeg',
      ['-y', '-v', 'error', ...(cut ? ['-ss', cut.toFixed(2)] : []), '-i', webm, '-an',
        '-c:v', 'libx264', '-preset', 'slow', '-tune', 'animation', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4],
      { stdio: 'ignore', timeout: 900_000 },
    );
    if (!existsSync(mp4)) throw new Error('ffmpeg wrote nothing');
    shiftSidecars(webm, mp4, cut);
    rmSync(webm, { force: true });
    if (cut && firstMoveS != null) console.log(`   ✂️  Trimmed ${cut.toFixed(1)}s of still head (first cursor move at ${firstMoveS.toFixed(1)}s).`);
    console.log(`   H.264 clip: ${basename(mp4)}`);
    return mp4;
  } catch (e) {
    rmSync(mp4, { force: true });
    console.warn(`   H.264 note: encode failed, webm kept as recorded (${e instanceof Error ? e.message : e})`);
    return webm;
  }
}
