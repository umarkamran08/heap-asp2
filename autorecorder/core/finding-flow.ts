import { type Page } from 'playwright';
import { isFast } from './fast';
import { mark } from './timeline';
import { voiceGate, voiceHasLine, voiceHoldMs } from './voice';

/**
 * Opt-in "v2 finding flow" (owner trial, 2026-12-07; AUTORECORDER §2c, VOICE §5d).
 *
 * A page opts in with `findingFlow: 'v2'` in its pages.config entry; every other page records exactly
 * as before. The engine sets the flag at the start of each take (and clears it for the next page), so
 * shared helpers that never see the page config (doc evidence, the web reply wait, a repo's demo
 * action) can ask `isFlowV2()`. Off in fast/probe mode.
 *
 * What v2 changes (the voice still leads: `voiceGate` before every mark, `voiceHoldMs` after):
 *  - doc: no skim to the bottom; per evidence spot the `evidence` mark fires first, then a quick
 *    distance-based wheel travel (or an "On this page" click for far spots), drag-select, hold for the line;
 *  - IDE: VERSIONS.md opens under the tail of the `ide` line and is held only briefly;
 *  - demo: a `waiting` mark ~7 s after `sent` while no reply is on screen; after `result` only the line's
 *    hold, no fixed reading pauses;
 *  - failure terminal: shown after `result` and before Notepad under a `server-error` mark, only when a
 *    server printed an error (the page action calls `beforeNotepad`); otherwise skipped.
 */
export type FindingFlow = 'v2';

let flow: FindingFlow | undefined;

/** Engine: at the start of every take (undefined for pages that did not opt in). */
export function setFindingFlow(f: FindingFlow | undefined): void {
  flow = f === 'v2' ? 'v2' : undefined;
  beforeNote = null;
  ran = false;
  waitingFired = 0;
  waitingLastAt = 0;
  tailCutS = null;
}

let tailCutS: number | null = null;

/**
 * v2 level 2 (no Notepad): the video stops when the closing line's voice hold ends (timeline seconds).
 * Whatever the page action still did after it (React Native settle, then-steps, logcat: 9-20 s of
 * silent tail, rollout 2026-12-07) ran but is cut from the saved clip. Engine only.
 */
export function setV2TailCut(s: number | null): void {
  tailCutS = isFlowV2() && s != null && s > 0 ? s : null;
}

export function v2TailCut(): number | null {
  return tailCutS;
}

export function isFlowV2(): boolean {
  return flow === 'v2' && !isFast();
}

/** Timeline mark of the v2 failure terminal (distinct from `terminal`, the dev-server boot replay). */
export const SERVER_ERROR_MARK = 'server-error';

/** v2 timing (ms). */
export const V2_TIMING = {
  /** `waiting` fires this long after `sent` while no reply is on screen (web and React Native). */
  waitingAfterMs: 7000,
  /** React Native: once a reply is seen, the screen only has to stay still this long. */
  rnSettleMs: 3500,
  /** A second, optional `waiting#2` line fires this long after the first `waiting` (long agent waits). */
  waiting2AfterMs: 30000,
};

let waitingFired = 0;
let waitingLastAt = 0;

/**
 * v2: call on every poll of an agent wait (any send helper: the core reply wait, a repo's card or
 * Android chat helper) with the time the prompt went out. Fires `waiting` ~7 s after the send and,
 * when the script has a `waiting#2` line, `waiting#2` ~30 s after that, each through `voiceGate`.
 * A long gate means the previous line already covered the wait: then no mark. Returns true when it
 * waited on the voice (the caller re-polls). No-op outside v2.
 */
export async function v2WaitingTick(sentAt: number): Promise<boolean> {
  if (!isFlowV2()) return false;
  const now = Date.now();
  const due =
    (waitingFired === 0 && now - sentAt >= V2_TIMING.waitingAfterMs) ||
    (waitingFired === 1 && waitingLastAt > 0 && now - waitingLastAt >= V2_TIMING.waiting2AfterMs && voiceHasLine('waiting#2'));
  if (!due) return false;
  waitingFired++;
  const g0 = Date.now();
  await voiceGate('waiting');
  if (Date.now() - g0 < 1500) {
    mark('waiting');
    waitingLastAt = Date.now();
  } else waitingFired = 2; // the voice already covered the wait: no more waiting lines
  return true;
}


let beforeNote: ((page: Page) => Promise<void>) | null = null;
let ran = false;

/** Engine: what runs right before the Notepad note in a v2 take (the server-error terminal). */
export function armBeforeNotepad(fn: ((page: Page) => Promise<void>) | null): void {
  beforeNote = fn;
  ran = false;
}

/** Engine: whether the page action already ran the pre-Notepad step (then no end-of-take terminal). */
export function beforeNotepadRan(): boolean {
  return ran;
}

/**
 * Page actions call this right before `voiceGate('notepad')`. v2 only (no-op otherwise, and when the
 * engine armed nothing): shows the server's error terminal when a server printed one, under its own
 * voiced `server-error` mark, so it comes after `result` and before Notepad. Never throws.
 */
export async function beforeNotepad(page: Page): Promise<void> {
  if (!isFlowV2() || !beforeNote || ran) return;
  ran = true;
  try {
    await beforeNote(page);
  } catch (e) {
    console.warn(`   ⚠️ v2 pre-Notepad terminal failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Timeline mark of the v2 compile/build-error result (shape `build`, AUTORECORDER §2c). */
export const BUILD_ERROR_MARK = 'build-error';

/**
 * v2 shape `build`: the page action calls this once the compile error is on screen (the framework's
 * error overlay, or a terminal with the build output). The `build-error` line starts, then the screen
 * is held for it (and its `+` lines). Outside v2 it only marks `error` and holds `fallbackMs`, as before.
 */
export async function showBuildError(page: Page, detail: string, fallbackMs = 6000): Promise<void> {
  if (!isFlowV2()) {
    mark('error', detail.slice(0, 160));
    await page.waitForTimeout(fallbackMs).catch(() => {});
    return;
  }
  await voiceGate(BUILD_ERROR_MARK);
  mark(BUILD_ERROR_MARK, detail.slice(0, 160));
  await page.waitForTimeout(Math.max(1500, voiceHoldMs(BUILD_ERROR_MARK))).catch(() => {});
}
