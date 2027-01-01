import { isFast } from './fast';

/**
 * Opt-in "look B" for a page's clip (owner, 2026-12-10): `look: 'b'` in its pages.config entry.
 *
 * Desktop style for finding clips: a browser window frame (tab strip + toolbar) over the doc and
 * demo, a different taskbar style, a busier VS Code (terminal panel, more tabs, the real
 * package.json for the versions line), no Notepad, and small cursor changes. Every page without the
 * flag records exactly as before: each look-B branch in the shared code asks `isLookB()`.
 *
 * The engine sets the flag at the start of every take (and clears it for CLI flows and probes).
 * Off in fast/probe mode. Look-B pages always take the v2 finding flow (core/finding-flow.ts).
 */
export type Look = 'b';

let look: Look | undefined;
let lookPage = '';

/** Engine: at the start of every take (undefined for pages without the flag). */
export function setLook(l: Look | undefined, pageId = ''): void {
  look = l === 'b' ? 'b' : undefined;
  lookPage = pageId;
}

export function isLookB(): boolean {
  return look === 'b' && !isFast();
}

/** Height of the browser window frame (tab strip + toolbar + bookmarks bar) over the doc and demo, CSS px. */
export const FRAME_HEIGHT = 145;

/** The docs site: laid out at its own, larger zoom than the app under test (overlays/look-b.ts). */
export const DOCS_HOST = 'docs.copilotkit.ai';

/** Taskbar height (same as overlays/taskbar.ts TASKBAR_HEIGHT; repeated to keep this module dependency-free). */
const BAR = 48;

/**
 * The band of the screen the page under test occupies on a browser page: [top, bottom) in viewport
 * px. Default: the whole viewport (unchanged). Look B: below the frame and above the taskbar.
 */
export function pageBand(vh: number): { top: number; bottom: number } {
  return isLookB() ? { top: FRAME_HEIGHT, bottom: vh - BAR } : { top: 0, bottom: vh };
}

/** Extra top clearance for "under the sticky header" guards on browser pages (0 unless look B). */
export function frameInset(): number {
  return isLookB() ? FRAME_HEIGHT : 0;
}

/** FNV-1a of the take's page id: per-clip choices that must not draw from the take's random stream. */
export function lookHash(salt = ''): number {
  let h = 2166136261;
  for (const ch of `${lookPage}|${salt}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
