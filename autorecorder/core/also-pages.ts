import { readFileSync } from 'node:fs';
import path from 'node:path';
import { type Page } from 'playwright';
import { diagnoseError } from './diagnostics';
import { dragSelect, highlightDocEvidenceV2, selectDocEvidence, type DocEvidenceItem } from './doc-evidence';
import { DOC_PACE, driftSidebar, linkGlide, lookAtTitle, pace, searchSidebar, setBrisk } from './doc-pace';
import { isFast } from './fast';
import type { CoveredPage } from './findings';
import { frameInset, isLookB } from './look';
import { getGlobalCursorPos, humanClick, humanGlide, idleNudge, sleep, smoothWheelBurst } from './overlays/cursor';
import { holdWithMotion } from './overlays/hold-motion';
import { rand } from './overlays/human';
import { clickFrameTab, frameShown } from './overlays/look-b';
import { carryCursorToNextPage, clickTaskbarApp, ensureOverlays } from './overlays/taskbar';
import { checkpoint, keyframe, mark } from './timeline';
import { voiceGate, voiceHoldMs } from './voice';

/**
 * AUTORECORDER §2a: the `also` segment of a combined failure video (owner, 2026-12-10). It runs in the doc
 * step, right after the main page's own evidence, or after the demo on a look-B page with `docsAfterDemo`
 * (owner, 2026-12-11; showDocsAfterDemo below): per covered (`sameAs`) page the `also` mark fires (its
 * line starts), the hand clicks that page's link in the docs sidebar (opening a collapsed folder first;
 * a page that is a tab on the same URL: its evidence's `clickTab`), its first evidence text is
 * drag-selected and held for the line. Ends with an unvoiced `also-end` mark. Look B takes it at a person's
 * pace (core/doc-pace.ts).
 */
export const ALSO_MARK = 'also';
export const ALSO_END_MARK = 'also-end';

const SELECTED_MIN_MS = 1200; // the highlight stays at least this long
const LEAVE_MIN_MS = 400; // look B: before the hand sets off (the highlight stays up until the next page opens)
const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

export const pathOf = (url: string): string => new URL(url).pathname.replace(/\/+$/, '');

/** Never throws. `docNavMs`: the goto timeout of the fallback. */
export async function showAlsoPages(
  page: Page,
  covered: CoveredPage[],
  docNavMs: number,
  warn: (m: string) => void,
  /** Runs once, right after the first page's mark (after the demo: the hand going back to the docs tab). */
  approach?: () => Promise<void>,
): Promise<void> {
  if (isFast() || !covered.length) return;
  console.log(`\n🔁 Also affects ${covered.length} page(s): ${covered.map((c) => c.label).join(', ')}`);
  await preloadDocs(page, covered);
  for (const c of covered) {
    const first = c === covered[0];
    // Look B (owner, 2026-12-11): the hand goes for the next page under the end of the line before it, and the
    // page's own line starts when the page opens. Other looks: the line starts, then the hand goes.
    const markNow = async (): Promise<void> => {
      await voiceGate(ALSO_MARK);
      mark(ALSO_MARK, `${c.id}: ${c.label}`, { frame: false });
      t0 = Date.now();
      marked = true;
    };
    let t0 = Date.now();
    let marked = false;
    const tGo = Date.now();
    if (!isLookB() || approach) {
      await page.evaluate(() => window.getSelection()?.removeAllRanges()).catch(() => {});
      await markNow();
    }
    setBrisk(!first);
    let selected = false;
    try {
      if (first) await approach?.();
      if (first && isLookB() && !approach) await driftToPages(page, covered, Date.now() + voiceHoldMs('evidence') - DOC_PACE.firstClickMs);
      if (!c.url) throw new Error('no doc URL');
      const item = c.evidence.find((e) => !e.page); // its own page's text, not one on a further page
      let how = 'same page';
      if (pathOf(page.url()) === pathOf(c.url)) {
        if (!item?.clickTab) warn(`also: ${c.id} is on the same doc URL but its evidence has no clickTab, nothing clicked`);
        else how = `tab "${item.clickTab}"`;
      } else {
        const link = await clickSidebarLink(page, c.url, !!approach);
        how = link === 'opened' ? 'sidebar click' : link === 'stuck' ? 'sidebar click, then loaded by URL' : 'goto (no sidebar link)';
        if (link !== 'opened') {
          warn(link === 'stuck'
            ? `also: ${c.id}: its sidebar link was clicked but did not open the page in time, loaded by URL`
            : `also: ${c.id}: no link in the docs sidebar for ${c.url}, opened by URL instead`);
          await carryCursorToNextPage(page);
          await page.goto(c.url, { waitUntil: isLookB() ? 'commit' : 'domcontentloaded', timeout: docNavMs });
          if (isLookB()) await page.waitForSelector('h1', { state: 'visible', timeout: docNavMs }).catch(() => {});
          await ensureOverlays(page, 'chrome');
        }
      }
      const tOpen = Date.now();
      await preloadDocs(page, covered); // nothing to do unless the page came by URL
      if (first) await lookAtTitle(page); // look B
      if (!marked) await markNow();
      // A failed checkpoint of this label shows in the clip checks (checks.json `checkpoints_failed`).
      void checkpoint('also-nav', `${c.id}: opened with a visible click (${how})`, () => (how.startsWith('goto') ? null : how));
      console.log(`   ⏱️ also ${c.id}: ${how}, ${((tOpen - tGo) / 1000).toFixed(1)}s`);
      if (item) selected = await selectDocEvidence(page, item);
      if (!selected) {
        warn(`also: ${c.id}: ${item ? `evidence "${item.text.slice(0, 80)}" not selected` : 'no evidence text'} on ${c.url}, title selected`);
        const h1 = page.locator('h1:visible').first();
        const title = (await h1.innerText({ timeout: 1500 }).catch(() => '')).trim();
        if (title) await dragSelect(page, h1, title).catch(() => false);
      }
      const ok = selected;
      void checkpoint(ALSO_MARK, `${c.id}: doc shows "${item?.text ?? ''}" (selected)`, () => (ok ? item!.text : null));
      console.log(`   ⏱️ also ${c.id}: selected ${((Date.now() - t0) / 1000).toFixed(1)}s after its mark, ${((Date.now() - tOpen) / 1000).toFixed(1)}s after the page opened`);
    } catch (e) {
      warn(`also: ${c.id} (${c.url}): ${diagnoseError(e, 'doc-page')}`);
    }
    if (!marked) await markNow(); // the page never opened: its line still plays
    keyframe(ALSO_MARK, 300);
    // Look B: off to the next page a little before this line ends; the selection stays up until it opens.
    const early = isLookB() && !approach && c !== covered[covered.length - 1];
    const until = Date.now() + (early
      ? Math.max(LEAVE_MIN_MS, voiceHoldMs(ALSO_MARK) - DOC_PACE.sideLeaveMs)
      : Math.max(SELECTED_MIN_MS, voiceHoldMs(ALSO_MARK)));
    if (isLookB()) await holdWithMotion(page, until);
    else
      while (Date.now() < until) {
        await sleep(Math.min(700 + rand() * 400, Math.max(0, until - Date.now())));
        if (until - Date.now() > 500) await idleNudge(page);
      }
  }
  setBrisk(false);
  mark(ALSO_END_MARK, undefined, { frame: false });
}

/**
 * Look B: the docs site's own router loads the covered pages ahead, so a sidebar click opens at once. Without it
 * every click waits for a page the docs server renders on request (~0.4 s, now and then over 3 s: a click that
 * seemed to do nothing). No-op on a site without that router. Never throws.
 */
export async function preloadDocs(page: Page, covered: { url: string | null }[]): Promise<void> {
  if (!isLookB()) return;
  const paths = covered.filter((c) => c.url).map((c) => pathOf(c.url!));
  await page
    .evaluate((list) => {
      const r = (window as any).next?.router;
      if (r?.prefetch) for (const u of list) r.prefetch(u, { kind: 'full' });
    }, paths)
    .catch(() => {});
}

/** Look B: the hand drifting down the sidebar over the pages about to be shown, under the line that introduces them. */
async function driftToPages(page: Page, covered: CoveredPage[], until: number): Promise<void> {
  const vh = page.viewportSize()?.height ?? 1080;
  const rows: SideRow[] = [];
  for (const c of covered) {
    const r = c.url ? await sideRow(page, pathOf(c.url)) : null;
    if (r && r.y > Math.max(r.top, frameInset()) + 4 && r.y + r.h < Math.min(r.bottom, vh - 48) - 4) rows.push(r);
  }
  await driftSidebar(page, rows, until);
}

/**
 * Look B, opt-in per page (`docsAfterDemo`; owner, 2026-12-11): once the demo has shown the problem, the hand
 * clicks the docs tab, the main page's `after: 'demo'` evidence is found and selected (why it breaks), then the
 * covered pages follow. The docs work exactly as in the doc step. Never throws.
 */
export async function showDocsAfterDemo(
  page: Page,
  o: { docUrl: string; evidence: DocEvidenceItem[]; covered: CoveredPage[]; docNavMs: number; warn: (m: string) => void },
): Promise<void> {
  if (isFast() || !isLookB() || (!o.evidence.length && !o.covered.length)) return;
  console.log(`\n📖 After the demo: back to the docs (${o.docUrl})...`);
  const open = async (): Promise<void> => {
    await carryCursorToNextPage(page);
    // `commit`: the tab was already open to a viewer, so the hand moves on as soon as the page shows.
    await page.goto(o.docUrl, { waitUntil: 'commit', timeout: o.docNavMs });
    await page.waitForSelector('h1', { state: 'visible', timeout: o.docNavMs }).catch(() => {});
    await ensureOverlays(page, 'chrome');
  };
  const back = async (): Promise<void> => {
    if (await frameShown(page)) await clickFrameTab(page, 'docs', open);
    else await clickTaskbarApp(page, 'chrome', open);
  };
  try {
    await voiceGate(o.evidence.length ? 'evidence' : ALSO_MARK);
    mark('doc', 'back to the docs', { frame: false }); // the segment: what follows is no longer the demo
    if (o.evidence.length) await highlightDocEvidenceV2(page, o.evidence, back);
    await showAlsoPages(page, o.covered, o.docNavMs, o.warn, o.evidence.length ? undefined : back);
  } catch (e) {
    o.warn(`docs after the demo: ${diagnoseError(e, 'doc-page')}`);
  }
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

/** Whether the sidebar link to `url` can be clicked as the page stands: no scrolling, no folder to open. */
export async function sidebarLinkInView(page: Page, url: string): Promise<boolean> {
  const r = await sideRow(page, pathOf(url));
  if (!r) return false;
  const vh = page.viewportSize()?.height ?? 1080;
  const cy = r.y + r.h / 2;
  return cy >= Math.max(r.top, frameInset()) + 40 && cy <= Math.min(r.bottom, vh - 48) - 40;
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
async function clickRow(page: Page, r: SideRow, chevron: boolean, deliberate = false): Promise<void> {
  const x = chevron ? r.x + r.w - 17 : r.x + Math.min(r.w * 0.5, 34 + rand() * 36);
  const y = r.y + r.h * (0.42 + rand() * 0.16);
  if (deliberate) {
    await linkGlide(page, x, y);
    return humanClick(page, { hoverMs: [...DOC_PACE.pageLinkRestMs] });
  }
  // `deadline`: the move follows the clock, so a slow-painting CI browser never stretches it.
  await humanGlide(page, x, y, undefined, { deadline: Date.now() + 4000, slow: 1.3 });
  await humanClick(page, { hoverMs: isLookB() ? [...pace().linkHoverMs] : [160, 320] });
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

/** The sidebar link under the hand (its pathname), or null. */
async function linkUnderHand(page: Page): Promise<string | null> {
  const { x, y } = getGlobalCursorPos();
  return page
    .evaluate(([px, py]) => {
      const a = document.elementFromPoint(px, py)?.closest('a[href]') as HTMLAnchorElement | null;
      return a ? a.pathname.replace(/\/+$/, '') : null;
    }, [x, y])
    .catch(() => null);
}

/**
 * Opens `url` by clicking its link in the docs sidebar, as a reader does. 'none': no link found. 'stuck': the
 * link was clicked but its page did not open in time (the docs' own client navigation hung: heap-asp1
 * from-a2ui, 2026-12-11, two clicks on the right link and 24 s of nothing); the caller loads it by URL.
 * `deliberate`: one slow move to the link and a rest on it (core/evidence-page.ts).
 */
export async function clickSidebarLink(page: Page, url: string, search = true, deliberate = false): Promise<'opened' | 'stuck' | 'none'> {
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
    let row = await rowInView(page, href);
    if (!row) return 'none';
    if (attempt === 0 && search) {
      const vh = page.viewportSize()?.height ?? 1080;
      await searchSidebar(page, row, Math.max(row.top, frameInset()), Math.min(row.bottom, vh - 48)); // look B
      row = (await sideRow(page, href)) ?? row; // a folder may have opened or closed meanwhile
    }
    const h1 = await page.locator('h1').first().innerText({ timeout: 1000 }).catch(() => '');
    await carryCursorToNextPage(page); // client-side navigation; a full load keeps the hand too
    await clickRow(page, row, false, deliberate);
    const hit = pathOf(page.url()) === href ? href : await linkUnderHand(page);
    const there = await page.waitForURL((u) => pathOf(u.href) === href, { waitUntil: 'commit', timeout: DOC_PACE.linkOpenMs }).then(() => true).catch(() => false);
    if (!there) {
      console.log(`   ⏱️ also: the click on ${href} did not navigate in ${DOC_PACE.linkOpenMs} ms (under the hand: ${hit ?? 'no link'})`);
      if (hit === href) return 'stuck'; // the right link: clicking it again changed nothing
      continue;
    }
    await page
      .waitForFunction((was) => (document.querySelector('h1') as HTMLElement | null)?.innerText !== was, h1, { timeout: 3000, polling: 100 })
      .catch(() => {});
    await ensureOverlays(page, 'chrome');
    return 'opened';
  }
  return 'stuck';
}
