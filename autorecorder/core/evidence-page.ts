import { type Page } from 'playwright';
import { clickSidebarLink, pathOf, preloadDocs, sidebarLinkInView } from './also-pages';
import { articleLinkInView, type DocEvidenceItem } from './doc-evidence';
import { DOC_PACE, linkGlide, pick } from './doc-pace';
import { getGlobalCursorPos, humanClick, setLinkPointer } from './overlays/cursor';
import { rand } from './overlays/human';
import { carryCursorToNextPage, ensureOverlays } from './overlays/taskbar';
import { checkpoint } from './timeline';

/**
 * Evidence on another docs page (`page` on an evidence item, AUTORECORDER §2c): the hand clicks the link to that
 * page in the docs sidebar; when that link is out of view (scrolling, a closed folder), the nearest link in the
 * article, and the sidebar with its scrolling only when the article has none. A later item without `page` goes
 * back the same way. (Not the browser's back arrow: after an "On this page" jump the docs site changes the URL on
 * back and keeps showing the other page.) One slow move, a rest on the link with the hand pointer, then the click.
 * Opened by URL only when no click works (failed `evidence-nav` checkpoint).
 */
const DOC_NAV_MS = 20000;

/** Whether the hand has to change page between two items. */
export const changesPage = (a: DocEvidenceItem, b?: DocEvidenceItem): boolean => !!b && (a.page ?? '') !== (b.page ?? '');

/** The site's own router loads the pages of `items` ahead, so a click opens at once. Never throws. */
export async function preloadEvidencePages(page: Page, items: DocEvidenceItem[]): Promise<void> {
  const urls = items.filter((i) => i.page).map((i) => ({ url: i.page! }));
  if (!urls.length) return;
  setLinkPointer(true); // until the doc evidence ends (highlightDocEvidenceV2)
  await preloadDocs(page, urls);
}

/** Opens `url` with a visible click. Never throws. */
export async function openEvidencePage(page: Page, url: string): Promise<void> {
  const href = pathOf(url);
  const t0 = Date.now();
  let how = '';
  try {
    for (const way of (await sidebarLinkInView(page, url)) ? ['sidebar click', 'link on the page'] : ['link on the page', 'sidebar click']) {
      if (way === 'sidebar click' ? (await clickSidebarLink(page, url, false, true)) === 'opened' : await clickArticleLink(page, href)) {
        how = way;
        break;
      }
    }
  } catch (e) {
    console.warn(`   ⚠️ evidence page: the click on ${href} failed: ${String(e).slice(0, 120)}`);
  }
  if (!how) {
    how = 'goto (no link clicked)';
    await carryCursorToNextPage(page);
    await page.goto(url, { waitUntil: 'commit', timeout: DOC_NAV_MS }).catch((e) => console.warn(`   ⚠️ evidence page ${url}: ${String(e).slice(0, 120)}`));
  }
  await page.waitForSelector('h1', { state: 'visible', timeout: 5000 }).catch(() => {});
  await ensureOverlays(page, 'chrome').catch(() => {});
  const ok = !how.startsWith('goto');
  void checkpoint('evidence-nav', `${href}: opened with a visible click (${how})`, () => (ok ? how : null));
  console.log(`   ⏱️ evidence page ${href}: ${how}, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

/** The new page is the one on screen: its URL, and a title other than `was`. */
async function arrived(page: Page, href: string, was: string): Promise<boolean> {
  const there = await page.waitForURL((u) => pathOf(u.href) === href, { waitUntil: 'commit', timeout: DOC_PACE.linkOpenMs }).then(() => true).catch(() => false);
  if (there && was) {
    await page
      .waitForFunction((w) => (document.querySelector('h1') as HTMLElement | null)?.innerText !== w, was, { timeout: 3000, polling: 100 })
      .catch(() => {});
  }
  return there;
}

async function clickArticleLink(page: Page, href: string): Promise<boolean> {
  const box = await articleLinkInView(page, href, getGlobalCursorPos().y);
  if (!box) return false;
  const was = await page.locator('h1').first().innerText({ timeout: 1000 }).catch(() => '');
  const x = box.x + box.w * (0.35 + rand() * 0.3);
  const y = box.y + box.h * (0.4 + rand() * 0.2);
  await linkGlide(page, x, y);
  await carryCursorToNextPage(page); // after the glide: the hand stays on the link when the page changes
  await humanClick(page, { hoverMs: [...DOC_PACE.pageLinkRestMs] });
  return arrived(page, href, was);
}

/** How long before a line ends the hand leaves for the next spot's page. */
export const leaveEarlyMs = (): number => DOC_PACE.pageLinkLeaveMs + pick([0, 200]);
