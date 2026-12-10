import { readFileSync } from 'node:fs';
import path from 'node:path';
import { type Page } from 'playwright';
import { diagnoseError } from './diagnostics';
import { dragSelect, selectDocEvidence } from './doc-evidence';
import { isFast } from './fast';
import type { CoveredPage } from './findings';
import { frameInset, isLookB } from './look';
import { getGlobalCursorPos, humanClick, humanGlide, idleNudge, sleep, smoothWheelBurst } from './overlays/cursor';
import { holdWithMotion } from './overlays/hold-motion';
import { rand } from './overlays/human';
import { carryCursorToNextPage, ensureOverlays } from './overlays/taskbar';
import { checkpoint, keyframe, mark } from './timeline';
import { voiceGate, voiceHoldMs } from './voice';

/**
 * AUTORECORDER §2a: the `also` segment of a combined failure video (owner, 2026-12-10). It runs in the doc
 * step, right after the main page's own evidence: per covered (`sameAs`) page the `also` mark fires (its
 * line starts), the hand clicks that page's link in the docs sidebar (opening a collapsed folder first;
 * a page that is a tab on the same URL: its evidence's `clickTab`), its first evidence text is
 * drag-selected and held for the line. Ends with an unvoiced `also-end` mark. Never after the demo.
 */
export const ALSO_MARK = 'also';
export const ALSO_END_MARK = 'also-end';

const SELECTED_MIN_MS = 1200; // the highlight stays at least this long
const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

const pathOf = (url: string): string => new URL(url).pathname.replace(/\/+$/, '');

/** Never throws. `docNavMs`: the goto timeout of the fallback. */
export async function showAlsoPages(
  page: Page,
  covered: CoveredPage[],
  docNavMs: number,
  warn: (m: string) => void,
): Promise<void> {
  if (isFast() || !covered.length) return;
  console.log(`\n🔁 Also affects ${covered.length} page(s): ${covered.map((c) => c.label).join(', ')}`);
  for (const c of covered) {
    await voiceGate(ALSO_MARK);
    await page.evaluate(() => window.getSelection()?.removeAllRanges()).catch(() => {});
    mark(ALSO_MARK, `${c.id}: ${c.label}`, { frame: false });
    const t0 = Date.now();
    let selected = false;
    try {
      if (!c.url) throw new Error('no doc URL');
      const item = c.evidence[0];
      let how = 'same page';
      if (pathOf(page.url()) === pathOf(c.url)) {
        if (!item?.clickTab) warn(`also: ${c.id} is on the same doc URL but its evidence has no clickTab, nothing clicked`);
        else how = `tab "${item.clickTab}"`;
      } else if (await clickSidebarLink(page, c.url)) {
        how = 'sidebar click';
      } else {
        how = 'goto (no sidebar link)';
        warn(`also: ${c.id}: no link in the docs sidebar for ${c.url}, opened by URL instead`);
        await carryCursorToNextPage(page);
        await page.goto(c.url, { waitUntil: 'domcontentloaded', timeout: docNavMs });
        await ensureOverlays(page, 'chrome');
      }
      // A failed checkpoint of this label shows in the clip checks (checks.json `checkpoints_failed`).
      void checkpoint('also-nav', `${c.id}: opened with a visible click (${how})`, () => (how.startsWith('goto') ? null : how));
      console.log(`   ⏱️ also ${c.id}: ${how}, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      if (item) selected = await selectDocEvidence(page, item);
      if (!selected) {
        warn(`also: ${c.id}: ${item ? `evidence "${item.text.slice(0, 80)}" not selected` : 'no evidence text'} on ${c.url}, title selected`);
        const h1 = page.locator('h1:visible').first();
        const title = (await h1.innerText({ timeout: 1500 }).catch(() => '')).trim();
        if (title) await dragSelect(page, h1, title).catch(() => false);
      }
      const ok = selected;
      void checkpoint(ALSO_MARK, `${c.id}: doc shows "${item?.text ?? ''}" (selected)`, () => (ok ? item.text : null));
      console.log(`   ⏱️ also ${c.id}: selected ${((Date.now() - t0) / 1000).toFixed(1)}s after its mark`);
    } catch (e) {
      warn(`also: ${c.id} (${c.url}): ${diagnoseError(e, 'doc-page')}`);
    }
    keyframe(ALSO_MARK, 300);
    const until = Date.now() + Math.max(SELECTED_MIN_MS, voiceHoldMs(ALSO_MARK));
    if (isLookB()) await holdWithMotion(page, until);
    else
      while (Date.now() < until) {
        await sleep(Math.min(700 + rand() * 400, Math.max(0, until - Date.now())));
        if (until - Date.now() > 500) await idleNudge(page);
      }
  }
  mark(ALSO_END_MARK, undefined, { frame: false });
}

interface SideRow { x: number; y: number; w: number; h: number; top: number; bottom: number }

/**
 * A row of the docs sidebar: the link to `href` (pathname), or a closed folder named `folder`, or (with
 * `folder` = '' ) the closed link-folder nearest above `href`. Null when it isn't on the page or is hidden.
 */
async function sideRow(page: Page, href: string, folder?: string): Promise<SideRow | null> {
  return page
    .evaluate(
      ({ href, folder }) => {
        // Plain loops only: tsx's `__name` helper does not exist inside the page.
        const root = document.querySelector('#nd-sidebar') ?? document.querySelector('aside');
        if (!root) return null;
        let hit: Element | null = null;
        let best = 0;
        for (const el of Array.from(root.querySelectorAll('a[href], button'))) {
          const r = el.getBoundingClientRect();
          if (r.width < 4 || r.height < 4) continue;
          const p = el instanceof HTMLAnchorElement ? el.pathname.replace(/\/+$/, '') : '';
          if (folder === undefined) {
            if (p === href) { hit = el; break; }
            continue;
          }
          const chev = el.querySelector('svg.lucide-chevron-down');
          if (!chev || !/(^|\s)-rotate-90/.test(chev.getAttribute('class') ?? '')) continue; // not a closed folder
          if (folder ? (el.textContent ?? '').trim() === folder : p && href.startsWith(p + '/') && p.length > best) {
            hit = el;
            best = p.length;
          }
        }
        if (!hit) return null;
        let top = 0;
        let bottom = window.innerHeight;
        for (let e = hit.parentElement; e; e = e.parentElement) {
          const oy = getComputedStyle(e).overflowY;
          if ((oy === 'auto' || oy === 'scroll') && e.scrollHeight > e.clientHeight + 4) {
            const b = e.getBoundingClientRect();
            top = b.top;
            bottom = b.bottom;
            break;
          }
        }
        const r = hit.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height, top, bottom };
      },
      { href, folder },
    )
    .catch(() => null);
}

/** Wheels the sidebar until the row is in view and has stopped moving (a folder opening), with the hand over it. */
async function rowInView(page: Page, href: string, folder?: string): Promise<SideRow | null> {
  const vh = page.viewportSize()?.height ?? 1080;
  let last = NaN;
  for (let i = 0; i < 30; i++) {
    const r = await sideRow(page, href, folder);
    if (!r) return null;
    const lo = Math.max(r.top, frameInset()) + 40;
    const hi = Math.min(r.bottom, vh - 48) - 40;
    const cy = r.y + r.h / 2;
    if (cy >= lo && cy <= hi) {
      if (Math.abs(cy - last) < 1) return r;
      last = cy;
      await sleep(90);
      continue;
    }
    last = NaN;
    const mid = (lo + hi) / 2;
    const cur = getGlobalCursorPos();
    if (cur.x < r.x || cur.x > r.x + r.w || cur.y < lo || cur.y > hi) await humanGlide(page, r.x + r.w * (0.4 + rand() * 0.3), mid + (rand() - 0.5) * 160);
    const want = cy - mid;
    await smoothWheelBurst(Math.round(Math.sign(want) * Math.min(Math.abs(want), 700)), (d) => page.mouse.wheel(0, d), 60);
    await sleep(160 + rand() * 120);
  }
  return null;
}

/** Glides to a sidebar row and clicks it; `chevron`: on its right-hand arrow (opens a folder without leaving the page). */
async function clickRow(page: Page, r: SideRow, chevron: boolean): Promise<void> {
  const x = chevron ? r.x + r.w - 17 : r.x + Math.min(r.w * 0.5, 34 + rand() * 36);
  // `deadline`: the move follows the clock, so a slow-painting CI browser never stretches it.
  await humanGlide(page, x, r.y + r.h * (0.42 + rand() * 0.16), undefined, { deadline: Date.now() + 4000, slow: 1.3 });
  await humanClick(page, { hoverMs: [160, 320] });
}

/** The sidebar folders above a page, outermost first (doc-snapshot/sidebar-order.json). */
function foldersOf(href: string): string[] {
  try {
    const d = JSON.parse(readFileSync(path.join(REPO_ROOT, 'doc-snapshot', 'sidebar-order.json'), 'utf8'));
    const p = (d.pages ?? []).find((q: any) => href === q.url || href.endsWith(String(q.url)));
    return Array.isArray(p?.group) ? p.group : [];
  } catch {
    return [];
  }
}

/** Opens `url` by clicking its link in the docs sidebar, as a reader does. False: no link found, or it didn't navigate. */
async function clickSidebarLink(page: Page, url: string): Promise<boolean> {
  const href = pathOf(url);
  if (!(await sideRow(page, href))) {
    // Behind closed folders: open them by name, then the nearest link-folder above the page.
    for (const name of [...foldersOf(href), '']) {
      const f = await rowInView(page, href, name);
      if (!f) continue;
      console.log(`   📂 also: opening the sidebar folder ${name ? `"${name}"` : 'above the page'}`);
      await clickRow(page, f, true);
      for (let i = 0; i < 8 && !(await sideRow(page, href)); i++) await sleep(100);
      if (await sideRow(page, href)) break;
    }
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await rowInView(page, href);
    if (!row) return false;
    const h1 = await page.locator('h1').first().innerText({ timeout: 1000 }).catch(() => '');
    await carryCursorToNextPage(page); // client-side navigation; a full load keeps the hand too
    await clickRow(page, row, false);
    const there = await page.waitForURL((u) => pathOf(u.href) === href, { waitUntil: 'commit', timeout: 8000 }).then(() => true).catch(() => false);
    if (!there) continue;
    await page
      .waitForFunction((was) => (document.querySelector('h1') as HTMLElement | null)?.innerText !== was, h1, { timeout: 3000, polling: 100 })
      .catch(() => {});
    await ensureOverlays(page, 'chrome');
    return true;
  }
  return false;
}
