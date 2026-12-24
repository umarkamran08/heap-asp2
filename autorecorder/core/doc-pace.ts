import { type Page } from 'playwright';
import { frameInset, isLookB } from './look';
import { getGlobalCursorPos, glideDurationMs, humanGlide, sleep } from './overlays/cursor';
import { rand } from './overlays/human';

/**
 * Look B: how a person finds their way around the docs (owner, 2026-12-11: "a human would navigate
 * slower ... make it look like i try to find the pages and snippets"). Every timing of it is here.
 *
 * From a page change to its highlight: about 4-6 s, less when the text is already on screen. All moves
 * follow the clock (`deadline`), so a slow-painting CI browser never stretches them.
 */
export const DOC_PACE = {
  /** Hand speed while looking around (duration multiplier of a look-B glide). */
  slow: [1.2, 1.7],
  /** Sidebar: entries hovered before the right one (a second one this often), and the rest on each. */
  sideSecondChance: 0.25,
  sideRestMs: [160, 380],
  /** The hesitation on the right link before the click. */
  linkHoverMs: [220, 480],
  /** Evidence on another page: one slow move to the link (whatever the distance), and the rest on it before the click. */
  pageLinkGlideMs: [900, 1200],
  pageLinkRestMs: [500, 750],
  /** ... the hand leaves this long before the line ends, so the page opens just after it. */
  pageLinkLeaveMs: 1700,
  /** A clicked link that has not opened its page by now: the page is loaded by URL, so the wait never shows. */
  linkOpenMs: 2500,
  /** The beat on a new page's title. */
  titleMs: [350, 750],
  /** One turn of the wheel while reading down, and the pause after it. */
  stepPx: [480, 760],
  stepPauseMs: [180, 420],
  /** Further than this and no "On this page" link: bigger turns, as someone skipping ahead. */
  farPx: 1800,
  /** Further than this (and it saves this much): the "On this page" link instead of the wheel. */
  tocJumpPx: 1100,
  tocSavesPx: 600,
  farStepPx: [650, 900],
  /** Now and then a little past the text and back. */
  pastChance: 0.45,
  pastPx: [90, 190],
  /** Text already on screen: the hand comes down the article to it with one stop on the way. */
  lookRestMs: [200, 450],
  /** The rest beside the text before it is selected. */
  nearRestMs: [220, 480],
  /** Combined video: the hand leaves for the sidebar this long before a covered page's line ends. */
  sideLeaveMs: 800,
  /** ... and, under the line that introduces the covered pages, clicks the first one this long before it ends. */
  firstClickMs: 1000,
} as const;

/** From the second covered page on, a person knows where to look (owner, 2026-12-11): about 4-5 s to the highlight. */
const BRISK = {
  slow: [1.2, 1.6],
  sideRestMs: [100, 200],
  linkHoverMs: [200, 380],
  titleMs: [400, 750],
  stepPx: [650, 900],
  stepPauseMs: [120, 240],
  pastChance: 0.15,
  nearRestMs: [300, 550],
} as const;

type Range = readonly [number, number];
type Pace = { [K in keyof typeof DOC_PACE]: (typeof DOC_PACE)[K] extends number ? number : Range };
let brisk = false;

/** The pace now: DOC_PACE, with BRISK over it while `setBrisk(true)`. */
export function pace(): Pace {
  return brisk ? { ...DOC_PACE, ...BRISK } : DOC_PACE;
}

export function isBrisk(): boolean {
  return brisk;
}

export function setBrisk(on: boolean): void {
  brisk = on;
}

/** A value in a [lo, hi] range of DOC_PACE (the take's seeded stream: differs per spot, same per page). */
export const pick = ([lo, hi]: readonly [number, number] | readonly number[]): number => lo + rand() * (hi - lo);

/** A slow, looking-around move. */
export async function lookGlide(page: Page, x: number, y: number): Promise<void> {
  await humanGlide(page, x, y, undefined, { deadline: Date.now() + 2500, slow: pick(pace().slow) });
}

/** Evidence on another page: the slow, direct move to the link that opens it. */
export async function linkGlide(page: Page, x: number, y: number): Promise<void> {
  const from = getGlobalCursorPos();
  const usual = glideDurationMs(Math.hypot(x - from.x, y - from.y), () => 0.5) * (isLookB() ? 0.7 : 1);
  await humanGlide(page, x, y, undefined, { deadline: Date.now() + 2500, slow: pick(DOC_PACE.pageLinkGlideMs) / usual });
}

/** Sidebar: one or two entries near the right one, each a little closer, before it is clicked. */
export async function searchSidebar(page: Page, row: { x: number; y: number; w: number; h: number }, top: number, bottom: number): Promise<void> {
  if (!isLookB()) return;
  const at = (k: number): number => row.y + row.h * (k + 0.3 + rand() * 0.4);
  const fits = (k: number): boolean => at(k) > top + 8 && at(k) < bottom - 8;
  let side = rand() < 0.5 ? -1 : 1;
  const stops = rand() < DOC_PACE.sideSecondChance ? [2 + Math.round(rand() * 2), 1] : [1 + Math.round(rand() * 2)];
  for (const n of stops) {
    if (!fits(side * n)) side = -side;
    if (!fits(side * n)) continue;
    await lookGlide(page, row.x + Math.min(row.w * 0.6, 30 + rand() * 80), at(side * n));
    await sleep(pick(DOC_PACE.sideRestMs));
    side = -side;
  }
}

/** Hand drifting down sidebar rows (the pages about to be opened) until `until` (Date.now() ms). Never throws. */
export async function driftSidebar(page: Page, rows: { x: number; y: number; w: number; h: number }[], until: number): Promise<void> {
  if (!isLookB() || !rows.length) return;
  try {
    for (let k = 0; until - Date.now() > 900; k = k + 1 + Math.round(rand() * 2)) {
      const r = rows[k % rows.length];
      await lookGlide(page, r.x + Math.min(r.w * 0.6, 30 + rand() * 80), r.y + r.h * (0.3 + rand() * 0.4));
      await sleep(Math.min(pick(DOC_PACE.sideRestMs), Math.max(0, until - Date.now())));
    }
  } catch {
    /* only a hand movement */
  }
  if (Date.now() < until) await sleep(until - Date.now());
}

/** A page just opened: the hand comes over to its title, a beat. Never throws. */
export async function lookAtTitle(page: Page): Promise<void> {
  if (!isLookB()) return;
  const b = await page.locator('h1:visible').first().boundingBox({ timeout: 1500 }).catch(() => null);
  if (b) await lookGlide(page, b.x + Math.min(b.width * 0.5, 70 + rand() * 260), b.y + b.height * (0.55 + rand() * 0.5));
  await sleep(pick(pace().titleMs));
}

/** One stop on the way down the article to a text at `y` that is already on screen. */
export async function lookDownTo(page: Page, y: number): Promise<void> {
  if (!isLookB()) return;
  if (brisk) return lookAtTitle(page); // a glance at the title, then the spot
  const a = await page.locator('article:visible, main:visible').first().boundingBox({ timeout: 1000 }).catch(() => null);
  if (!a) return;
  const from = Math.max(getGlobalCursorPos().y, frameInset() + 40);
  await lookGlide(page, a.x + Math.min(a.width * 0.6, 60 + rand() * 420), from + (y - from) * (0.45 + rand() * 0.25));
  await sleep(pick(DOC_PACE.lookRestMs));
}

/** Reads down the visible paragraphs, the hand along under the lines, until `until` (Date.now() ms). Never throws. */
export async function readArticle(page: Page, until: number): Promise<void> {
  try {
    const rows = (await page.evaluate((top) => {
      const out: { x: number; w: number; y: number }[] = [];
      for (const p of Array.from(document.querySelectorAll('article p, main p'))) {
        const r = p.getBoundingClientRect();
        if (r.width > 200 && r.top > top && r.bottom < window.innerHeight - 120) out.push({ x: r.left, w: r.width, y: r.bottom });
      }
      return out;
    }, frameInset() + 60)) as { x: number; w: number; y: number }[];
    for (const r of rows) {
      if (until - Date.now() < 900) break;
      await humanGlide(page, r.x + r.w * (0.02 + rand() * 0.1), r.y + 5 + rand() * 5, undefined, { deadline: until, slow: 1.6 });
      await sleep(Math.min(150 + rand() * 250, Math.max(0, until - Date.now())));
      await humanGlide(page, r.x + r.w * (0.45 + rand() * 0.35), r.y + 5 + rand() * 5, undefined, { deadline: until, slow: 3.2 + rand() });
    }
  } catch {
    /* only a hand movement */
  }
  if (Date.now() < until) await sleep(until - Date.now());
}
