import { type Page } from 'playwright';
import { isFast } from './fast';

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
};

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
