import { type Locator, type Page } from 'playwright';
import { isFast } from './fast';
import { getGlobalCursorPos, humanGlide, idleNudge, setLinkPointer, sleep, smoothWheelBurst } from './overlays/cursor';
import { rand } from './overlays/human';
import { checkpoint, keyframe, keyframeNow, mark, probeText } from './timeline';
import { voiceGate, voiceHoldMs, voiceLastPlusMs, voiceLeftMs } from './voice';
import { frameInset, isLookB } from './look';
import { DOC_PACE, isBrisk, lookAtTitle, lookDownTo, lookGlide, pace, pick, readArticle, setBrisk } from './doc-pace';
import { holdWithMotion } from './overlays/hold-motion';
import { changesPage, leaveEarlyMs, openEvidencePage, preloadEvidencePages } from './evidence-page';

/**
 * Doc evidence in the doc step (error clips: doc → highlight → IDE → demo → Notepad).
 *
 * After the doc skim, the engine wheel-scrolls to each faulty snippet, drag-selects it with the
 * browser's own selection and holds, emitting `mark('evidence', text)` per snippet. Nothing is drawn
 * on the page. Ported from the repos' actions/doc-evidence.ts.
 *
 * Contract: a page's evidence is `PageDefinition.findingEvidence` if set, else what the repo
 * registered with `registerDocEvidence(FINDING_EVIDENCE, { skip: KNOWN_ISSUE })` (call it once at
 * module load of the actions file). No evidence → no-op (✅ clips unchanged). Never throws.
 */
export interface DocEvidenceItem {
  /** Text on the rendered doc page (matched against pre/code/p/li/h2/h3). */
  text: string;
  /** Recorder-log note only, never on screen. */
  caption?: string;
  /** Doc tab label to click first when the snippet sits behind a tab. */
  clickTab?: string;
  /**
   * Opt-in, with `clickTab` (from the Angular repos' actions/doc-evidence.ts): match the tab label
   * exactly, skip the click when that tab is already selected, and look for `text` inside the open
   * tab panel first, so a copy of the line in another tab or further down is not picked instead.
   * Off by default: the tab is matched loosely and `text` anywhere on the page.
   */
  tabStrict?: boolean;
  /**
   * v2, opt-in: `text` is only the context; exactly this part of it (first occurrence) is drag-selected, and
   * the hand gets there BEFORE the mark, so the spot is on screen when its line starts.
   */
  select?: string;
  /** v2, opt-in: nothing new is selected; the hand moves to the empty space under `text` and rests there. */
  pointBelow?: boolean;
  /**
   * v2, opt-in, with `select`: halfway through its line, one quick scroll over the whole page (~3 s: down to the
   * end, up to the top, back to the highlighted text), to show that something is nowhere on it (a name, an agent, a step).
   */
  quickScroll?: boolean;
  /** `'demo'` on a look-B page with `docsAfterDemo`: shown after the demo (the "why"), not in the doc step. */
  after?: 'demo';
  /**
   * v2, opt-in: `text` is on another docs page (in assignment.json a docPath like the page's own, or a full URL;
   * a full URL here). The hand opens it with a visible click and its line starts when the page is up
   * (core/evidence-page.ts). An item without `page` is on the page under test: the hand goes back for it.
   */
  page?: string;
  /**
   * v2, opt-in, for the last item: where the hand goes under the closing line (its last `+` line), on the page
   * that is open. `text` alone: it rests beside that text. `select`: that part is drag-selected. `pointBelow`: it
   * rests in the empty space under it (where the missing piece belongs).
   */
  endAt?: { text: string; select?: string; pointBelow?: boolean };
}

// The repo's map is kept by reference and read when a page records: entries added to it after
// registerDocEvidence (e.g. later Object.assign blocks in an actions file) still count
// (LangGraph React lost three pages' evidence that way, review 2026-11-16).
const sources: { map: Record<string, DocEvidenceItem[] | undefined>; skip: Set<string> }[] = [];

/** Register finding evidence per page id. Ids in `skip` (e.g. KNOWN_ISSUE, level 2) get none. */
export function registerDocEvidence(
  map: Record<string, DocEvidenceItem[] | undefined>,
  opts: { skip?: Iterable<string> } = {},
): void {
  sources.push({ map, skip: new Set(opts.skip ?? []) });
}

export function docEvidenceFor(id: string, own?: DocEvidenceItem[]): DocEvidenceItem[] {
  if (own) return own;
  for (let i = sources.length - 1; i >= 0; i--) {
    const { map, skip } = sources[i];
    if (skip.has(id)) return [];
    const items = map[id];
    if (items?.length) return items;
  }
  return [];
}

/** Highlight each item on the doc page as it is now (no navigation). Non-fatal. */
export async function highlightDocEvidence(page: Page, items: DocEvidenceItem[]): Promise<void> {
  if (!items.length || isFast()) return;
  console.log(`   🔎 Highlighting the faulty doc text (${items.length} spot(s))...`);
  for (const item of items) {
    try {
      // A selection left from the doc tour or the previous spot must not show under this line.
      await page.evaluate(() => window.getSelection()?.removeAllRanges()).catch(() => {});
      const strict = !!(item.clickTab && item.tabStrict);
      if (item.clickTab) await clickDocTab(page, item.clickTab, strict);
      let target = (strict && (await findEvidence(page, item.text, true))) || (await findEvidence(page, item.text));
      // Only where it would be skipped otherwise: the text is in a tab panel that isn't open.
      if (!target && (await revealHiddenMatch(page, item.text))) target = await findEvidence(page, item.text);
      void checkpoint('evidence', `doc shows "${item.text}"`, () => (target ? probeText(target) : null));
      if (!target) {
        await voiceGate('evidence');
        mark('evidence', item.text);
        console.warn(`   ⚠️ Evidence not found on the doc page ${page.url()}: "${item.text}"`);
        continue;
      }
      if (item.caption) console.log(`   👉 ${item.caption}`);
      await wheelIntoView(page, target, item.text);
      // Mark when the faulty text is on screen, so the evidence line starts with the highlight.
      await voiceGate('evidence');
      mark('evidence', item.text);
      if (!(await selectEvidence(page, target, item.text))) failHighlight(item.text, '', 'after selecting');
      // Hold on the selection ~2-3 s: two short looks, then a random beat.
      for (let i = 0; i < 2; i++) {
        await sleep(900);
        await idleNudge(page);
      }
      await sleep(200 + rand() * 1000);
      await checkHeld(page, target, item.text);
    } catch (e) {
      console.warn(`   ⚠️ Doc evidence step failed for "${item.text}": ${String(e).slice(0, 120)}`);
    }
  }
}

/**
 * v2 finding flow (AUTORECORDER §2c, core/finding-flow.ts): no doc skim before this. Per spot, in order:
 * the voice gate, then the `evidence` mark (so its line starts), THEN the hand travels there (a quick,
 * slightly uneven wheel, or the "On this page" link for a far spot), drag-selects it and holds it
 * until the line (and its `+` lines) has ended. Never throws.
 */
export async function highlightDocEvidenceV2(
  page: Page,
  items: DocEvidenceItem[],
  /** Runs once, right after the first line's mark (after the demo: the hand going back to the docs tab). */
  approach?: () => Promise<void>,
  /** The last spot is held for its own line only: the covered pages follow under its `+` line (look B). */
  lastOwnLine = false,
): Promise<void> {
  if (!items.length || isFast()) return;
  console.log(`   🔎 v2: line first, then a quick travel to each faulty doc text (${items.length} spot(s))...`);
  await preloadEvidencePages(page, items);
  let home: string | undefined; // the page under test, once an item has left it
  for (const [i, given] of items.entries()) {
    // The closing line belongs to the covered pages then, not to this spot.
    const item = given.endAt && lastOwnLine && i === items.length - 1 ? { ...given, endAt: undefined } : given;
    // The next spot is on another page: the hand leaves a little before this line ends.
    const early = changesPage(item, items[i + 1]) ? leaveEarlyMs() : 0;
    try {
      if (changesPage(i ? items[i - 1] : { text: '' }, item)) {
        if (i === 0) {
          await approach?.();
          if (approach) await preloadEvidencePages(page, items);
        }
        home ??= page.url();
        await openEvidencePage(page, item.page ?? home);
        // A person going to a page for one sentence knows where to look: the brisk pace, so the highlight lands inside its line.
        setBrisk(true);
        try {
          await preciseEvidence(page, { ...item, select: item.pointBelow ? undefined : item.select ?? item.text }, { opened: true, early });
        } finally {
          setBrisk(false);
        }
        continue;
      }
      if (item.select || item.pointBelow) {
        if (i === 0) await approach?.();
        await preciseEvidence(page, item, { first: i === 0, early });
        continue;
      }
      await page.evaluate(() => window.getSelection()?.removeAllRanges()).catch(() => {});
      await voiceGate('evidence');
      // v2: the evidence keyframe is taken at the end of the highlight hold, not before the travel.
      mark('evidence', item.text, { frame: false });
      const t0 = Date.now();
      if (i === 0) await approach?.();
      const strict = !!(item.clickTab && item.tabStrict);
      if (item.clickTab) await clickDocTab(page, item.clickTab, strict, true);
      let target = (strict && (await findEvidence(page, item.text, true))) || (await findEvidence(page, item.text));
      if (!target && (await revealHiddenMatch(page, item.text))) target = await findEvidence(page, item.text);
      // v2: the text sits in a collapsed callout (<details>): travel to it and click it open, as a reader does.
      if (!target && (await openDetailsFor(page, item.text))) target = await findEvidence(page, item.text);
      void checkpoint('evidence', `doc shows "${item.text}"`, () => (target ? probeText(target) : null));
      if (!target) {
        console.warn(`   ⚠️ Evidence not found on the doc page ${page.url()}: "${item.text}"`);
        await sleep(Math.max(800, voiceHoldMs('evidence')));
        keyframe('evidence');
        continue;
      }
      if (item.caption) console.log(`   👉 ${item.caption}`);
      if (isLookB()) await lookForText(page, target, item.text);
      else await travelTo(page, target, item.text);
      let ok = await selectEvidence(page, target, item.text);
      if (!ok) {
        // The page moved under the travel (late layout): one more short approach, then the drag.
        await wheelIntoView(page, target, item.text, true);
        ok = await selectEvidence(page, target, item.text);
      }
      if (!ok) failHighlight(item.text, '', 'after selecting');
      console.log(`   ⏱️ evidence travel + select: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      // Hold the selection for the line: short looks with small cursor nudges, never a frozen hand.
      const until = Date.now() + Math.max(1500, voiceHoldMs('evidence', lastOwnLine && i === items.length - 1) - early);
      if (item.endAt) {
        const held = target;
        await holdThenEndAt(page, item.endAt, until, (t) => holdWithMotion(page, t), () => (ok ? checkHeld(page, held, item.text) : Promise.resolve()));
        continue;
      }
      // The keyframe is taken inside the hold (~1 s before it ends) and awaited, with a selection on screen:
      // fire-and-forget after the hold landed once the next spot had cleared it (heap-ntg2, 2026-12-08).
      const shotAt = until - 1000;
      let shot = false;
      if (isLookB()) {
        // Look B (core/look.ts): slow sweeps under the text / small loops near it instead of nudges.
        await holdWithMotion(page, shotAt);
        if (ok && !(await selectionText(page))) {
          console.warn('   ⚠️ v2: evidence selection gone before the keyframe, selecting again');
          await selectEvidence(page, target, item.text).catch(() => false);
        }
        await keyframeNow('evidence');
        await holdWithMotion(page, until);
        if (ok) await checkHeld(page, target, item.text);
        continue;
      }
      while (Date.now() < until) {
        if (!shot && Date.now() >= shotAt) {
          shot = true;
          if (ok && !(await selectionText(page))) {
            console.warn('   ⚠️ v2: evidence selection gone before the keyframe, selecting again');
            await selectEvidence(page, target, item.text).catch(() => false);
          }
          await keyframeNow('evidence');
          continue;
        }
        const left = (shot ? until : shotAt) - Date.now();
        await sleep(Math.min(700 + rand() * 500, Math.max(0, left)));
        if (until - Date.now() > 400 && (shot || shotAt - Date.now() > 400)) await idleNudge(page);
      }
      if (!shot) await keyframeNow('evidence'); // a hold shorter than 1 s: the selection is still up
      if (ok) await checkHeld(page, target, item.text);
    } catch (e) {
      console.warn(`   ⚠️ Doc evidence step failed for "${item.text}": ${String(e).slice(0, 120)}`);
    }
  }
  setLinkPointer(false);
}

/** End of a hold: the highlight must still be the evidence text (or whole lines of it). */
async function checkHeld(page: Page, target: Locator, text: string): Promise<void> {
  const got = await selectionText(page);
  if (!selectionIs(got, text, (await lineSpan(target, text))?.line ?? text)) failHighlight(text, got, 'at the end of the hold');
}

/** v2, `select` / `pointBelow` items: travel first, then the mark, then the exact drag (or the rest below). */
async function preciseEvidence(
  page: Page,
  item: DocEvidenceItem,
  /** `opened`: its page was just opened (`page`): the line starts now and covers the way to the spot. `early`: leave this long before the line ends. */
  o: { first?: boolean; opened?: boolean; early?: number } = {},
): Promise<void> {
  // The previous line ends on its own highlight; the doc line may still be running out under the first travel.
  if (!o.first) await voiceGate('evidence');
  if (o.opened) {
    mark('evidence', item.select ?? item.text, { frame: false });
    if (item.page) await lookAtTitle(page);
  }
  if (!item.pointBelow) await page.evaluate(() => window.getSelection()?.removeAllRanges()).catch(() => {});
  const strict = !!(item.clickTab && item.tabStrict);
  if (item.clickTab) await clickDocTab(page, item.clickTab, strict, true);
  let target = (strict && (await findEvidence(page, item.text, true))) || (await findEvidence(page, item.text));
  for (let k = 0; !target && o.opened && k < 15; k++) {
    await sleep(150); // a page that just opened may still be drawing
    target = (strict && (await findEvidence(page, item.text, true))) || (await findEvidence(page, item.text));
  }
  if (!target && (await revealHiddenMatch(page, item.text))) target = await findEvidence(page, item.text);
  if (!target && (await openDetailsFor(page, item.text))) target = await findEvidence(page, item.text);
  if (target && !item.pointBelow) {
    // Already comfortably on screen: no scrolling.
    const y = await textCentreY(target, item.text);
    const vh = page.viewportSize()?.height ?? 900;
    // Near the top of an unscrolled page (the subtitle): there is nothing left to scroll up.
    const atTop = y != null && y > 60 + frameInset() && y < 300 + frameInset() && (await target.evaluate((n) => {
      for (let e = n as HTMLElement | null; e; e = e.parentElement) if (e.scrollTop > 0) return false;
      return window.scrollY === 0;
    }).catch(() => false));
    if (!atTop && (y == null || y < 150 + frameInset() || y > vh - 260)) await travelTo(page, target, item.text);
  }
  if (!o.opened) {
    await voiceGate('evidence');
    mark('evidence', item.select ?? item.text, { frame: false });
  }
  const scrollAt = Date.now() + voiceHoldMs('evidence', true) / 2;
  void checkpoint('evidence', `doc shows "${item.text}"`, () => (target ? probeText(target) : null));
  if (!target) {
    console.warn(`   ⚠️ Evidence not found on the doc page ${page.url()}: "${item.text}"`);
    await sleep(Math.max(800, voiceHoldMs('evidence')));
    keyframe('evidence');
    return;
  }
  let selected = false;
  if (item.pointBelow) {
    const pt = await spaceBelow(target, item.text);
    if (pt) await humanGlide(page, pt.x, pt.y);
  } else {
    selected = await selectExact(page, target, item.text, item.select!);
  }
  // The highlight as it is now against the text; one that was already wrong has failed its checkpoint.
  const check = async (when: string): Promise<void> => {
    if (!selected) return;
    const got = await selectionText(page);
    if (selectionIs(got, item.select!)) return console.log(`   ✔ highlight ${when}: "${got.slice(0, 200)}"`);
    selected = false;
    failHighlight(item.select!, got, when);
  };
  let until = Date.now() + Math.max(1500, voiceHoldMs('evidence') - (o.early ?? 0));
  const hold = async (t: number): Promise<void> => {
    if (item.pointBelow) await sleep(Math.max(0, t - Date.now())); // a resting hand
    else await holdWithMotion(page, t);
  };
  if (item.quickScroll && !item.pointBelow) {
    await hold(Math.max(scrollAt, Date.now() + 1000));
    await quickScroll(page, target);
    until = Math.max(until, Date.now() + 1500);
  }
  if (item.endAt) return holdThenEndAt(page, item.endAt, until, hold, () => check('at the end of the hold'));
  await hold(until - 1000);
  await check('at its keyframe');
  await keyframeNow('evidence');
  await hold(until);
  await check('at the end of the hold');
}

/**
 * `endAt`: holds the highlight until the closing line starts (its keyframe is taken there), then the hand goes
 * where the closing line points and stays until it ends. Never throws.
 */
async function holdThenEndAt(
  page: Page,
  spot: NonNullable<DocEvidenceItem['endAt']>,
  until: number,
  hold: (until: number) => Promise<void>,
  /** The highlight check, before the hand leaves it. */
  check: () => Promise<void>,
): Promise<void> {
  const plus = voiceLastPlusMs('evidence');
  await hold(plus == null ? until - 1000 : Math.max(Date.now() + 1200, Date.now() + plus));
  await keyframeNow('evidence');
  await check();
  try {
    const target = await findEvidence(page, spot.text);
    if (!target) {
      console.warn(`   ⚠️ endAt text not on ${page.url()}: "${spot.text}"`);
      return await hold(until);
    }
    const vh = page.viewportSize()?.height ?? 900;
    const y = await textCentreY(target, spot.text);
    if (y == null || y < 70 + frameInset() || y > vh - 120) await travelTo(page, target, spot.text);
    if (spot.select) {
      await page.evaluate(() => window.getSelection()?.removeAllRanges()).catch(() => {});
      const ok = await selectExact(page, target, spot.text, spot.select);
      await holdWithMotion(page, Math.max(until, Date.now() + 1200));
      const got = await selectionText(page);
      if (ok && !selectionIs(got, spot.select)) failHighlight(spot.select, got, 'at the end of the closing line');
      return;
    }
    const at = spot.pointBelow ? await spaceBelow(target, spot.text) : await locateText(target, spot.text);
    if (at) await lookGlide(page, 'ex' in at ? at.ex - 6 : at.x, 'ey' in at ? at.ey + 12 : at.y);
    await sleep(Math.max(1000, until - Date.now()));
  } catch (e) {
    console.warn(`   ⚠️ endAt "${spot.text}" failed: ${String(e).slice(0, 120)}`);
  }
}

/**
 * The link to `href` in the article nearest to `nearY`, wheeled into view when it is off screen. For
 * core/evidence-page.ts. Null when the article has none.
 */
export async function articleLinkInView(page: Page, href: string, nearY: number): Promise<{ x: number; y: number; w: number; h: number } | null> {
  const links = page.locator('article a[href]');
  const n = await links.evaluateAll((as, [want, y]) => {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < as.length; i++) {
      const a = as[i] as HTMLAnchorElement;
      const r = a.getBoundingClientRect();
      if (a.origin !== location.origin || a.pathname.replace(/\/+$/, '') !== want || r.width < 4 || r.height < 4) continue;
      const d = Math.abs(r.top + r.height / 2 - (y as number));
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }, [href, nearY] as [string, number]).catch(() => -1);
  if (n < 0) return null;
  const link = links.nth(n);
  const vh = page.viewportSize()?.height ?? 900;
  // The first line box of the link: one that wraps has an empty middle.
  const box = (): Promise<{ x: number; y: number; w: number; h: number } | null> =>
    link.evaluate((a) => { const r = a.getClientRects()[0]; return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; }).catch(() => null);
  let b = await box();
  if (b && (b.y < 70 + frameInset() || b.y + b.h > vh - 70)) {
    await travelTo(page, link);
    b = await box();
  }
  return b;
}

const QUICK_SCROLL_MS = 2800;

/**
 * `quickScroll`: wheel the whole page in ~3 s and end where it started. Each wheel event covers the distance
 * due by the clock, so a slow (CI) browser sends fewer, larger ones instead of taking longer. Never throws.
 */
async function quickScroll(page: Page, target: Locator): Promise<void> {
  try {
    const pt = (await pageWheelPoint(page)) ?? (await articlePoint(page));
    await humanGlide(page, pt.x, pt.y);
    const pos = (): Promise<{ top: number; max: number } | null> =>
      page
        .evaluate((p) => {
          const art = document.querySelector('article') ?? document.querySelector('main');
          for (let e = (art ?? document.elementFromPoint(p.x, p.y)) as HTMLElement | null; e; e = e.parentElement) {
            if (/auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 4 && e.getBoundingClientRect().height >= innerHeight * 0.7) {
              return { top: e.scrollTop, max: e.scrollHeight - e.clientHeight };
            }
          }
          const d = document.scrollingElement;
          return d ? { top: d.scrollTop, max: d.scrollHeight - d.clientHeight } : null;
        }, pt)
        .catch(() => null);
    const from = await pos();
    if (!from || from.max < 200) return console.warn('   ⚠️ quick scroll: the page does not scroll, skipped');
    const t0 = Date.now();
    const down = from.max - from.top;
    let at = from.top;
    for (let f = 0; f < 1; ) {
      await sleep(16);
      f = Math.min(1, (Date.now() - t0) / QUICK_SCROLL_MS);
      const s = 2 * from.max * f * f * (3 - 2 * f); // px travelled so far, easing in and out
      const due = Math.round(f >= 1 ? from.top : s <= down ? from.top + s : s <= down + from.max ? from.max - (s - down) : s - down - from.max);
      if (due !== at) await page.mouse.wheel(0, due - at);
      at = due;
    }
    // Let it come to rest, then bring it back to exactly where the highlight was.
    for (let i = 0; i < 5; i++) {
      await settled(target);
      const now = await pos();
      if (!now || Math.abs(now.top - from.top) < 4) break;
      await page.mouse.wheel(0, from.top - now.top);
      await sleep(150);
    }
    console.log(`   ⏱️ quick scroll: ${Math.round(from.max)} px page, ${((Date.now() - t0) / 1000).toFixed(1)}s, back to ${Math.round((await pos())?.top ?? -1)}/${Math.round(from.top)}`);
  } catch (e) {
    console.warn(`   ⚠️ quick scroll failed: ${String(e).slice(0, 120)}`);
  }
}

/** A plain drag over exactly `part` inside `text`: no overshoot, no widening to the line. False: the text is gone. */
async function dragExact(page: Page, target: Locator, text: string, part: string): Promise<boolean> {
  await dragRoom(page, target, text, part);
  if (isLookB()) await showWholeCode(page, target, text, part);
  const pts = await locateText(target, text, part);
  if (!pts) return false;
  await humanGlide(page, pts.sx, pts.sy);
  await sleep(200 + rand() * 200);
  await page.mouse.down();
  await humanGlide(page, pts.ex, pts.ey, undefined, { drag: true });
  await sleep(120);
  await page.mouse.up();
  return true;
}

/** Whitespace aside: a selection over several elements comes back with line breaks of its own. */
const squash = (s: string): string => s.replace(/\s+/g, '');
const RETRIES = 2;

async function selectionText(page: Page): Promise<string> {
  return page.evaluate(() => (window.getSelection()?.toString() ?? '').trim()).catch(() => '');
}

/** The selection is `want`; with `line`, it may also cover more of the visual lines `want` sits on. */
function selectionIs(got: string, want: string, line?: string): boolean {
  const g = squash(got);
  const w = squash(want);
  return line === undefined ? g === w : g.includes(w) && squash(line).includes(g);
}

/** A highlight that is not the evidence text fails the take's `evidence` checkpoint. */
function failHighlight(want: string, got: string, when: string): void {
  console.warn(`   ❌ v2: selection ${when} is "${got.slice(0, 200)}", wanted "${want}"`);
  void checkpoint('evidence', `highlight ${when} is "${want}"`, () => got.slice(0, 300) || null, { ok: () => false });
}

/** dragExact, checked: anything else than `part` is cleared and selected again. False: still wrong, nothing left selected. */
async function selectExact(page: Page, target: Locator, text: string, part: string): Promise<boolean> {
  let got = '';
  for (let k = 0; k <= RETRIES; k++) {
    if (k) await sleep(200);
    await uncover(page, target, text, part);
    await dragExact(page, target, text, part);
    got = await selectionText(page);
    if (selectionIs(got, part)) return true;
    console.warn(`   ⚠️ v2: selected "${got.slice(0, 160)}" instead of "${part}"${k < RETRIES ? ', selecting again' : ''}`);
    await clearSelection(page);
  }
  failHighlight(part, got, 'after selecting');
  return false;
}

/**
 * dragSelect, checked: only the text, or whole visual lines of it, may be selected. A wrong selection is cleared
 * and made again with exact ends. False: not on screen, or still wrong (nothing left selected).
 */
async function selectEvidence(page: Page, target: Locator, text: string, quick = false): Promise<boolean> {
  await uncover(page, target, text);
  if (!(await dragSelect(page, target, text, quick))) return false;
  const line = (await lineSpan(target, text))?.line ?? text;
  for (let k = 0; ; k++) {
    const got = await selectionText(page);
    if (selectionIs(got, text, line)) return true;
    console.warn(`   ⚠️ v2: selected "${got.slice(0, 160)}" instead of "${text}"${k < RETRIES ? ', selecting again' : ''}`);
    await clearSelection(page);
    if (k >= RETRIES) return false;
    await sleep(200);
    await uncover(page, target, text);
    await dragExact(page, target, text, text);
  }
}

/** The text is under the page's header, the window frame or the taskbar (or off screen): wheeled to mid-screen again. */
async function uncover(page: Page, target: Locator, text: string, part?: string): Promise<void> {
  const at = await locateText(target, text, part);
  if (!at) return;
  const free = await target
    .evaluate((el, pts) => {
      for (const p of pts) {
        const hit = document.elementFromPoint(p[0], p[1]);
        if (!hit || !(el.contains(hit) || hit.contains(el))) return false;
      }
      return true;
    }, [[at.sx, at.sy], [at.sx, at.ey]])
    .catch(() => true);
  if (!free) await wheelIntoView(page, target, part ?? text, true);
}

async function clearSelection(page: Page): Promise<void> {
  await page.evaluate(() => window.getSelection()?.removeAllRanges()).catch(() => {});
}

/** Closer than this to the edge of a box that can still scroll, the browser scrolls it under a held drag (~22 px). */
const DRAG_EDGE_PX = 36;

/**
 * Scrolls the boxes around the text (its code block, the page) until it is clear of their top and bottom edges:
 * a drag along a line at the edge of a scrolling box makes the browser scroll it, and the selection runs on over
 * the lines that come by. Nothing to do for a box that is already at its end.
 */
async function dragRoom(page: Page, target: Locator, text: string, part?: string): Promise<void> {
  for (let k = 0; k < 5; k++) {
    const at = await locateText(target, text, part);
    if (!at) return;
    const move = await target
      .evaluate((el, [lo, hi, edge]) => {
        for (let e: HTMLElement | null = el as HTMLElement; e && e !== document.body; e = e.parentElement) {
          if (!/auto|scroll/.test(getComputedStyle(e).overflowY) || e.scrollHeight <= e.clientHeight + 1) continue;
          const z = (e as any).currentCSSZoom || 1;
          const r = e.getBoundingClientRect();
          const top = r.top + e.clientTop * z;
          const bottom = top + e.clientHeight * z;
          if (hi < top || lo > bottom) continue;
          const below = (e.scrollHeight - e.clientHeight - e.scrollTop) * z;
          const above = e.scrollTop * z;
          let by = 0;
          if (hi > bottom - edge) by = Math.min(hi - bottom + edge, below, Math.max(0, lo - top - edge));
          else if (lo < top + edge) by = -Math.min(top + edge - lo, above, Math.max(0, bottom - edge - hi));
          if (Math.abs(by) >= 2) return { by, page: r.height >= window.innerHeight * 0.7 };
        }
        return null;
      }, [Math.min(at.sy, at.ey), Math.max(at.sy, at.ey), DRAG_EDGE_PX])
      .catch(() => null);
    if (!move) return;
    const pt = move.page ? (await pageWheelPoint(page)) ?? (await articlePoint(page)) : { x: at.sx + 20, y: at.sy };
    const { x, y } = getGlobalCursorPos();
    if (Math.hypot(x - pt.x, y - pt.y) > 30) await humanGlide(page, pt.x, pt.y);
    // A little further than needed, so one turn of the wheel is enough.
    await smoothWheelBurst(Math.round(move.by * 1.15 + Math.sign(move.by) * 6), (n) => page.mouse.wheel(0, n), 24);
    await sleep(180);
    await settled(target);
  }
}

/** The middle of the gap between the block holding `text` and what follows it, about under the line's end. */
async function spaceBelow(target: Locator, text: string): Promise<{ x: number; y: number } | null> {
  const pts = await locateText(target, text);
  const gap = await target
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      const next = el.nextElementSibling?.getBoundingClientRect();
      return { left: r.left, y: next && next.top > r.bottom ? (r.bottom + next.top) / 2 : r.bottom + 10 };
    })
    .catch(() => null);
  return pts && gap ? { x: gap.left + (pts.ex - gap.left) * 0.6, y: gap.y } : null;
}

/** v2: open the closed <details> callout that holds `text` (travel to its summary, click). True if opened. */
async function openDetailsFor(page: Page, text: string): Promise<boolean> {
  const want = text.replace(/\s+/g, ' ').trim();
  const n = await page
    .evaluate((needle) => {
      const all = Array.from(document.querySelectorAll('details:not([open])'));
      for (let i = 0; i < all.length; i++) {
        if ((all[i].textContent ?? '').replace(/\s+/g, ' ').includes(needle)) {
          document.querySelectorAll('[data-autorecord-details]').forEach((e) => e.removeAttribute('data-autorecord-details'));
          all[i].setAttribute('data-autorecord-details', '');
          return 1;
        }
      }
      return 0;
    }, want)
    .catch(() => 0);
  if (!n) return false;
  const summary = page.locator('[data-autorecord-details] > summary').first();
  if (!(await summary.count())) return false;
  console.log(`   📂 v2: evidence is in a collapsed callout: opening "${(await summary.innerText().catch(() => '')).trim().slice(0, 60)}"`);
  await travelTo(page, summary);
  const box = await summary.boundingBox().catch(() => null);
  if (!box) return false;
  const x = box.x + Math.min(box.width * 0.35, 140) + rand() * 40;
  await humanGlide(page, x, box.y + box.height / 2);
  await sleep(150 + rand() * 150);
  await page.mouse.click(x, box.y + box.height / 2);
  await sleep(500 + rand() * 200);
  console.log(`   ⏱️ v2 callout opened`);
  return true;
}

/** Beyond this distance (px) the "On this page" link is used first: wheeling it would take > ~3 s. */
const TOC_JUMP_PX = 2000;

/**
 * v2: get `target` (or its `text`) to mid-screen fast, the way a reader who knows where it is does:
 * a far spot via the "On this page" heading nearest to it (a click; the site scrolls), then quick,
 * slightly uneven wheel bursts with now and then a small overshoot and settle. Never throws.
 */
export async function travelTo(page: Page, target: Locator, text?: string): Promise<void> {
  try {
    const vh = page.viewportSize()?.height ?? 900;
    const box = await target.boundingBox().catch(() => null);
    const ty = (text ? await textCentreY(target, text) : null) ?? (box ? box.y + Math.min(box.height, 120) / 2 : null);
    const t0 = Date.now();
    if (ty != null && Math.abs(ty - vh * 0.5) > (isLookB() ? DOC_PACE.tocJumpPx : TOC_JUMP_PX)) await jumpViaToc(page, target, ty - vh * 0.5);
    const t1 = Date.now();
    await wheelIntoView(page, target, text, true);
    console.log(`   ⏱️ v2 travel: ${Math.round(ty == null ? 0 : ty - vh * 0.5)} px, "On this page" ${((t1 - t0) / 1000).toFixed(1)}s, wheel ${((Date.now() - t1) / 1000).toFixed(1)}s (notch ${Math.round(fastNotch)} px)`);
  } catch (e) {
    console.warn(`   ⚠️ v2 travel failed: ${String(e).slice(0, 120)}`);
  }
}

/**
 * Look B: finds `text` as a reader does (core/doc-pace.ts): only as much scrolling as it needs, then the
 * hand comes down to it and rests beside it. Never throws.
 */
async function lookForText(page: Page, target: Locator, text: string): Promise<void> {
  try {
    const vh = page.viewportSize()?.height ?? 900;
    const onScreen = (y: number | null): y is number => y != null && y > 150 + frameInset() && y < vh - 200;
    const y = await textCentreY(target, text);
    if (!onScreen(y)) {
      await travelTo(page, target, text);
    } else if (isBrisk() || Math.abs(getGlobalCursorPos().y - y) > 300) await lookDownTo(page, y);
    const at = await locateText(target, text);
    if (at) await lookGlide(page, at.sx - 14 - rand() * 40, at.sy + 14 + rand() * 22);
    await showWholeCode(page, target, text);
    await sleep(pick(pace().nearRestMs));
  } catch (e) {
    console.warn(`   ⚠️ look B: looking for the text failed: ${String(e).slice(0, 120)}`);
  }
}

/** The box that cuts a too-long code line off (a code block that scrolls sideways), null when nothing does. */
async function sideBox(target: Locator): Promise<{ left: number; right: number } | null> {
  return target
    .evaluate((el) => {
      for (let e = el as HTMLElement | null; e && e !== document.body; e = e.parentElement) {
        const inner = e.querySelector('pre, code') as HTMLElement | null;
        for (const b of e === el && inner ? [e, inner] : [e]) {
          const ox = getComputedStyle(b).overflowX;
          if ((ox === 'auto' || ox === 'scroll') && b.scrollWidth > b.clientWidth + 4) {
            const r = b.getBoundingClientRect();
            return { left: r.left, right: r.right };
          }
        }
      }
      return null;
    })
    .catch(() => null);
}

/** Look B: code cut off at the edge of its block is scrolled sideways, as a reader does, before it is selected. */
async function showWholeCode(page: Page, target: Locator, text: string, part?: string): Promise<void> {
  const box = await sideBox(target);
  const at = box && (await locateText(target, text, part));
  if (!box || !at) return;
  const by = Math.min(Math.max(at.sx, at.ex) - (box.right - 24), Math.min(at.sx, at.ex) - (box.left + 24));
  if (by < 4) return;
  const { x, y } = getGlobalCursorPos();
  if (x < box.left + 10 || x > box.right - 10 || Math.abs(y - at.sy) > 8) await lookGlide(page, Math.max(at.sx - 20, box.left + 20), at.sy + 4);
  for (let k = 0; k < 3; k++) {
    await page.mouse.wheel(by / 3, 0);
    await sleep(70 + rand() * 60);
  }
  await sleep(250);
}

/** Click the "On this page" link of the heading closest to the target, if that saves real distance. */
async function jumpViaToc(page: Page, target: Locator, dist: number): Promise<void> {
  const hit = await target
    .evaluate((el, [d, saves]) => {
      const ty = el.getBoundingClientRect().top;
      const hs = Array.from(document.querySelectorAll('article h2[id], article h3[id], main h2[id], main h3[id]')) as HTMLElement[];
      let best: HTMLElement | null = null;
      let bestD = Infinity;
      for (const h of hs) {
        const dd = Math.abs(h.getBoundingClientRect().top - ty);
        if (dd < bestD) { bestD = dd; best = h; }
      }
      if (!best || bestD > Math.abs(d) - saves) return null;
      const id = best.id;
      const links = (Array.from(document.querySelectorAll('a[href="#' + CSS.escape(id) + '"]')) as HTMLElement[]).filter((a) => {
        const r = a.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.top > 70 + ((window as any).__arTopInset || 0) && r.bottom < window.innerHeight - 50 && !best!.contains(a);
      });
      links.sort((a, b) => b.getBoundingClientRect().left - a.getBoundingClientRect().left); // the right-hand TOC
      const a = links[0];
      if (!a) return null;
      const r = a.getBoundingClientRect();
      return { x: r.left + Math.min(r.width / 2, 50 + Math.random() * 30), y: r.top + r.height / 2, id, label: (a.textContent || '').trim().slice(0, 60) };
    }, [dist, isLookB() ? DOC_PACE.tocSavesPx : 1200] as [number, number])
    .catch(() => null);
  if (!hit) {
    console.log('   ↪️ v2: no "On this page" link near the spot, wheeling all the way');
    return;
  }
  console.log(`   🧭 v2: "On this page" -> ${hit.label}`);
  if (isLookB()) {
    // Down the list first, then the right entry.
    const up = 60 + rand() * 60;
    const isEntry = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('a[href^="#"]'), [hit.x, hit.y - up]).catch(() => false);
    if (isEntry) {
      await lookGlide(page, hit.x + rand() * 30, hit.y - up);
      await sleep(pick(pace().sideRestMs));
    }
    await lookGlide(page, hit.x, hit.y);
    await sleep(pick(pace().linkHoverMs));
  } else {
    await humanGlide(page, hit.x, hit.y);
    await sleep(120 + rand() * 160);
  }
  await page.mouse.click(hit.x, hit.y);
  // The site scrolls smoothly to the heading: let it land.
  await sleep(150);
  await settled(target);
}

/** `strict` (item.tabStrict): exact label, and no click when the tab is already selected. */
async function clickDocTab(page: Page, label: string, strict = false, fast = false): Promise<void> {
  // "Code > delegation-log.tsx": tabs inside tabs (the embedded demo's Code tab, then its file), in order.
  if (label.includes(' > ')) {
    for (const part of label.split(' > ')) await clickDocTab(page, part.trim(), strict, fast);
    return;
  }
  let tab = page.getByRole('tab', strict ? { name: label, exact: true } : { name: label }).first();
  // An option card ("Custom graph / Prebuilt agent") is a radio in a <label>, not a tab.
  if (!(await tab.count())) tab = page.locator('[role="radiogroup"] label').filter({ hasText: label }).first();
  let box = (await tab.count()) ? await tab.boundingBox().catch(() => null) : null;
  if (!box) {
    console.warn(`   ⚠️ Doc tab not found: "${label}"`);
    return;
  }
  if (strict && (await tab.getAttribute('aria-selected').catch(() => null)) === 'true') return;
  // Tab scrolled off screen: wheel it into view first (a click there would land on nothing).
  const vh = page.viewportSize()?.height ?? 900;
  if (box.y < 60 + frameInset() || box.y + box.height > vh - (isLookB() ? 60 : 30)) {
    await wheelIntoView(page, tab, undefined, fast);
    box = (await tab.boundingBox().catch(() => null)) ?? box;
  }
  await humanGlide(page, box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(strict ? 1500 : 700);
}

/**
 * Look B: the page title drag-selected under the `doc` line, as a person names the page they are on,
 * then held until that line ends. Nothing is selected when there is no visible title. Never throws.
 */
export async function selectDocTitle(page: Page, first?: DocEvidenceItem): Promise<void> {
  if (isFast()) return;
  try {
    const h1 = page.locator('h1:visible').first();
    const text = ((await h1.innerText({ timeout: 2000 })) ?? '').trim();
    if (!text || text.split(/\s/).length > 12) return;
    await sleep(400 + rand() * 400);
    await dragSelect(page, h1, text);
    // A `select` page leaves before the line ends, so the travel to its first spot runs under the voice: longer for a far one.
    let leaveEarlyMs = 0;
    if (first?.select && !first.page) {
      const el = await findEvidence(page, first.text).catch(() => null);
      const y = el ? await textCentreY(el, first.text).catch(() => null) : null;
      leaveEarlyMs = y == null || Math.abs(y - (page.viewportSize()?.height ?? 900) / 2) > TOC_JUMP_PX ? 5500 : 2500;
    }
    const left = Math.max(800, voiceLeftMs('doc') - leaveEarlyMs);
    const until = Date.now() + left;
    // A long doc line that goes on to say what the page is about: half of it on the title, the rest reading on.
    const readOn = !first?.select && left > 6000;
    await holdWithMotion(page, readOn ? Date.now() + left * 0.45 : Date.now() + Math.min(9000, left), { pass: !readOn }); // reading on makes the line's one pass
    await page.evaluate(() => window.getSelection()?.removeAllRanges()).catch(() => {});
    if (readOn) await readArticle(page, until);
  } catch (e) {
    console.warn(`   ⚠️ Doc title not selected: ${String(e).slice(0, 120)}`);
  }
}

/** `inTab`: look only inside the open tab panel (item.tabStrict). */
async function findEvidence(page: Page, text: string, inTab = false) {
  const root = inTab ? page.locator('[role="tabpanel"][data-state="active"], [role="tabpanel"]:not([hidden])') : page;
  for (const sel of ['pre', 'code', 'p', 'li', 'h2', 'h3']) {
    const all = root.locator(sel, { hasText: text });
    const n = await all.count();
    for (let i = 0; i < n; i++) {
      if (await all.nth(i).isVisible().catch(() => false)) return all.nth(i);
    }
  }
  const any = root.getByText(text, { exact: false }).first();
  if ((await any.count()) > 0 && (await any.isVisible().catch(() => false))) return any;
  return null;
}

/**
 * Fallback when no visible match exists (from the OpenAI Agents React actions): a match that is in
 * the DOM but hidden usually sits in an inactive tab panel (React/Angular, Python/TypeScript). Click
 * the tab that controls that panel, the way a reader would, so the highlight isn't silently skipped.
 * Returns true if a tab was clicked. Runs only on the not-found path, so found evidence is unchanged.
 */
async function revealHiddenMatch(page: Page, text: string): Promise<boolean> {
  const tabIndex = await page
    .evaluate((needle) => {
      const want = needle.replace(/\s+/g, ' ').trim();
      const panels = Array.from(document.querySelectorAll('[role="tabpanel"]'));
      for (const panel of panels) {
        if (!(panel.textContent ?? '').replace(/\s+/g, ' ').includes(want)) continue;
        const r = (panel as HTMLElement).getBoundingClientRect();
        if (r.width > 0 && r.height > 0) continue; // already visible
        const id = panel.getAttribute('id');
        const labelled = panel.getAttribute('aria-labelledby');
        const tab =
          (id && document.querySelector(`[role="tab"][aria-controls="${CSS.escape(id)}"]`)) ||
          (labelled && document.getElementById(labelled));
        if (tab) return Array.from(document.querySelectorAll('[role="tab"]')).indexOf(tab);
      }
      return -1;
    }, text)
    .catch(() => -1);
  if (tabIndex < 0) return false;
  const tab = page.locator('[role="tab"]').nth(tabIndex);
  if (!(await tab.isVisible().catch(() => false))) return false;
  console.log(`   🗂️ Evidence is behind a tab: clicking "${(await tab.innerText().catch(() => '')).trim()}"`);
  await wheelIntoView(page, tab);
  const box = await tab.boundingBox().catch(() => null);
  if (!box) return false;
  await humanGlide(page, box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(1200);
  return true;
}
/**
 * Where the wheel scrolls the doc page itself. docs.copilotkit.ai scrolls a full-height <div>, not
 * the window; code boxes (max-h 600px) and the sidebars have their own scrollbars and would eat the
 * wheel, and the sticky header scrolls nothing. Probe a few points over the article and keep the
 * first whose nearest scrolling ancestor is the page scroller (on-screen height >= 70% of the window, whatever the page's zoom, and
 * containing the article: the sidebar is tall too).
 * `prefer` is tried first.
 */
async function pageWheelPoint(page: Page, prefer?: { x: number; y: number }): Promise<{ x: number; y: number } | null> {
  return page
    .evaluate((pref) => {
      const art = document.querySelector('article') ?? document.querySelector('main');
      const r = art ? art.getBoundingClientRect() : { left: 300, right: window.innerWidth - 300 };
      const xs = [r.left + 6, r.left + 18, r.right - 8, (r.left + r.right) / 2];
      const h = window.innerHeight;
      const ys = [h * 0.5, h * 0.4, h * 0.62, h * 0.3, h * 0.72];
      const pts: { x: number; y: number }[] = [];
      if (pref) pts.push(pref);
      for (const y of ys) for (const x of xs) pts.push({ x, y });
      for (const p of pts) {
        let el = document.elementFromPoint(p.x, p.y) as HTMLElement | null;
        for (; el && el !== document.body; el = el.parentElement) {
          const oy = getComputedStyle(el).overflowY;
          if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 4) break;
        }
        if (el && el !== document.body && el.getBoundingClientRect().height >= h * 0.7 && (!art || el.contains(art))) return p;
      }
      return null;
    }, prefer ?? null)
    .catch(() => null);
}

/** The text's centre Y, and the rect of its own (non-page) scroll box if it sits in one. */
async function scrollInfo(target: Locator, text?: string): Promise<{ textY: number | null; inner: { top: number; bottom: number; left: number; right: number } | null }> {
  const textY = text ? await textCentreY(target, text) : null;
  const inner = await target
    .evaluate((el) => {
      const h = window.innerHeight;
      for (let e: HTMLElement | null = el as HTMLElement; e && e !== document.body; e = e.parentElement) {
        const oy = getComputedStyle(e).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && e.scrollHeight > e.clientHeight + 4) {
          if (e.getBoundingClientRect().height >= h * 0.7) return null; // the page scroller
          const r = e.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
        }
      }
      return null;
    })
    .catch(() => null);
  return { textY, inner };
}

/**
 * v2 notch size (px). Starts at ~54 px; when one wheel event costs a lot (CI's software-rendered
 * browser: ~150 ms per event, so a 1.2k px burst of 54 px notches took seconds and the travel 14 s),
 * the notch grows so a burst still takes ~0.45 s. Same bursts and rests, fewer, larger notches.
 */
let fastNotch = 54;
const FAST_BURST_MS = 450;

async function wheelBurst(page: Page, delta: number, fast = false): Promise<void> {
  if (!fast) {
    await smoothWheelBurst(Math.round(delta), (d) => page.mouse.wheel(0, d), 18);
    await sleep(250 + Math.random() * 400);
    return;
  }
  // v2 (fast): bigger notches (a little uneven) and shorter rests between turns of the wheel.
  const t0 = Date.now();
  await smoothWheelBurst(Math.round(delta), (d) => page.mouse.wheel(0, d), fastNotch * (0.85 + Math.random() * 0.3));
  const dt = Date.now() - t0;
  if (Math.abs(delta) > 300 && dt > FAST_BURST_MS * 1.2) fastNotch = Math.min(240, fastNotch * (dt / FAST_BURST_MS));
  await sleep(120 + Math.random() * 130);
}

/**
 * Scroll the way a person does (mouse-wheel bursts, no programmatic jump): wheel the page from a
 * point that scrolls the page until the text is mid-screen; if the text sits in a code box with its
 * own scrollbar, wheel over that box until the line is inside it. Stops when the page can't move
 * further (target near the top/bottom), instead of looping on the spot.
 */
async function wheelIntoView(page: Page, target: Locator, text?: string, fast = false): Promise<void> {
  const vh = page.viewportSize()?.height ?? 900;
  // Look B: the page sits between the window frame and the taskbar; aim at the middle of that band.
  const top = frameInset();
  const low = isLookB() ? 60 : 30;
  const mid = isLookB() ? (top + vh - 48) / 2 : vh * 0.5;
  let lastPageY: number | null = null;
  let lastInnerY: number | null = null;
  let stalls = 0;
  let retried = false;
  for (let i = 0; i < 60; i++) {
    const box = await target.boundingBox().catch(() => null);
    if (!box) break;
    const { textY, inner } = await scrollInfo(target, text);
    const ty = textY ?? box.y + Math.min(box.height, 120) / 2;
    // 1. The box is on screen but the line is scrolled away inside it: wheel over the box.
    // Look B: a line at the very top (or bottom) of its box can't move further in: stop wheeling over it.
    const innerStuck: boolean = isLookB() && lastInnerY !== null && Math.abs(ty - lastInnerY) < 2;
    if (!innerStuck && inner && inner.top > 60 + top && inner.bottom < vh - low && (ty < inner.top + 24 || ty > inner.bottom - 24)) {
      const cx = inner.left + Math.min(220, (inner.right - inner.left) / 2);
      const cy = (inner.top + inner.bottom) / 2;
      const { x, y } = getGlobalCursorPos();
      if (Math.abs(x - cx) > 40 || Math.abs(y - cy) > 40) await humanGlide(page, cx, cy);
      lastInnerY = ty;
      const want = ty - cy;
      await wheelBurst(page, Math.sign(want) * Math.min(Math.abs(want), 420), fast);
      continue;
    }
    // 2. Otherwise move the page so the line (or the box) sits mid-screen.
    const anchor = inner && (ty < inner.top || ty > inner.bottom) ? (inner.top + inner.bottom) / 2 : ty;
    const off = anchor - mid;
    if (Math.abs(off) < 140) break;
    // Page already at its top or bottom: the line can't get closer to the middle, stop wheeling.
    if (lastPageY !== null && Math.abs(anchor - lastPageY) < 4 && anchor > 70 + top && anchor < vh - low) break;
    // v2 (fast): two bursts in a row that moved nothing: the wheel point scrolls nothing, stop (never loop).
    stalls = lastPageY !== null && Math.abs(anchor - lastPageY) < 4 ? stalls + 1 : 0;
    if (fast && stalls >= 2) {
      // v2: the hand sat over something that scrolls nothing (the left docs sidebar, heap-asp4 2026-12-07):
      // move back over the article body and try once more before giving up.
      if (!retried) {
        retried = true;
        stalls = 0;
        lastPageY = null;
        const ap = await articlePoint(page);
        console.warn('   ⚠️ v2: the wheel is not moving the page, back to the article and once more');
        await humanGlide(page, ap.x, ap.y);
        continue;
      }
      console.warn('   ⚠️ v2: the wheel is not moving the page, travel stopped');
      break;
    }
    lastPageY = anchor;
    // Antigravity: wheel from the page margin just left of the snippet (a code box with its own
    // scrollbar eats the wheel), as long as that point scrolls the page and not the sidebar.
    // (Tried 2026-12-07, take 3: wheeling from wherever the hand is. Over the "On this page" column the
    // wheel moved nothing and the loop sat 40 s on a still page. The article margin is the wheel point.)
    // v2: never fall back to a fixed left point (that is the docs sidebar): the article margin instead.
    const pt = (await pageWheelPoint(page, { x: Math.max(box.x - 28, 8), y: Math.min(Math.max(mid, 160), vh - 60) })) ??
      (fast ? await articlePoint(page) : { x: 40, y: mid });
    const { x, y } = getGlobalCursorPos();
    if (Math.abs(x - pt.x) > 60 || Math.abs(y - pt.y) > 60) await humanGlide(page, pt.x, pt.y);
    if (!fast) {
      await wheelBurst(page, Math.sign(off) * Math.min(Math.abs(off), 300 + Math.random() * 200));
      continue;
    }
    // Look B: reading-sized turns with a pause after each, now and then a little too far and back (core/doc-pace.ts).
    if (isLookB()) {
      const far = Math.abs(off) > DOC_PACE.farPx;
      const step = Math.min(Math.abs(off), pick(far ? pace().farStepPx : pace().stepPx));
      const past = step === Math.abs(off) && rand() < pace().pastChance ? pick(pace().pastPx) : 0;
      await wheelBurst(page, Math.sign(off) * (step + past), true);
      await sleep(pick(pace().stepPauseMs));
      if (past) await wheelBurst(page, -Math.sign(off) * past, true);
      continue;
    }
    // v2: bursts up to ~0.9-1.2k px; on the last approach now and then a little too far, then back.
    const cap = 900 + Math.random() * 300;
    const last = Math.abs(off) <= cap;
    const over = last && Math.abs(off) > 450 && Math.random() < 0.4 ? 50 + Math.random() * 80 : 0;
    await wheelBurst(page, Math.sign(off) * (Math.min(Math.abs(off), cap) + over), true);
    if (over) {
      await sleep(80 + Math.random() * 120);
      await wheelBurst(page, -Math.sign(off) * over * (0.8 + Math.random() * 0.25), true);
    }
  }
  if (!fast) {
    await sleep(600);
    return;
  }
  // v2: the wheel's own smooth scroll can still be easing: let the text come to rest before anyone
  // measures it for the drag (a drag on moving text selected the wrong words in a local test).
  await settled(target);
  await sleep(120 + Math.random() * 120);
}

/**
 * core/docs-demo.ts: a tall box (the docs' live demo) wheeled until its middle is mid-screen. The wheel turns
 * beside it, never over it. Stops when the page can't move further.
 */
export async function bringToMiddle(page: Page, target: Locator): Promise<void> {
  const vh = page.viewportSize()?.height ?? 900;
  const mid = ((isLookB() ? frameInset() : 64) + vh - 48) / 2;
  let last: number | null = null;
  for (let i = 0; i < 12; i++) {
    const box = await target.boundingBox({ timeout: 2000 }).catch(() => null);
    if (!box) return;
    const off = box.y + box.height / 2 - mid;
    if (Math.abs(off) < 40 || (last !== null && Math.abs(off - last) < 4)) return;
    last = off;
    const pt = (await pageWheelPoint(page, { x: Math.max(box.x - 28, 8), y: mid })) ?? (await articlePoint(page));
    const { x, y } = getGlobalCursorPos();
    if (Math.abs(x - pt.x) > 20 || Math.abs(y - pt.y) > 60) await humanGlide(page, pt.x, pt.y);
    await wheelBurst(page, Math.sign(off) * Math.min(Math.abs(off), 420));
    await settled(target);
  }
}

/** v2: a point over the article's left margin (never the docs sidebar or the "On this page" column). */
async function articlePoint(page: Page): Promise<{ x: number; y: number }> {
  const vh = page.viewportSize()?.height ?? 900;
  const vw = page.viewportSize()?.width ?? 1600;
  const r = await page
    .evaluate(() => {
      const a = document.querySelector('article') ?? document.querySelector('main');
      if (!a) return null;
      const b = a.getBoundingClientRect();
      return { left: b.left, right: b.right };
    })
    .catch(() => null);
  const x = r ? Math.min(r.left + 18, (r.left + r.right) / 2) : vw / 2;
  return { x: Math.round(x), y: Math.round(vh * 0.5) };
}

/** Wait (<= ~1.2 s) until the target stops moving on screen. */
async function settled(target: Locator): Promise<void> {
  let last = NaN;
  for (let i = 0; i < 15; i++) {
    const y = await target.evaluate((el) => el.getBoundingClientRect().top).catch(() => NaN);
    if (Number.isNaN(y) || Math.abs(y - last) < 1) return;
    last = y;
    await sleep(80);
  }
}

/** `lim`: the right edge of the block the text ends in; a drag let go past it runs on into the rest of the page. */
interface TextSpan { sx: number; sy: number; ex: number; ey: number; lim?: number }

async function locateText(target: Locator, text: string, part?: string): Promise<TextSpan | null> {
  // Plain loops only: tsx's `__name` helper does not exist inside the page.
  return target
    .evaluate((el, [needle, partOf]) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      let full = '';
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        nodes.push(n as Text);
        full += (n as Text).data;
      }
      // Match with whitespace collapsed, like Playwright's getByText: the docs source now wraps
      // prose lines, so a text node can hold "It\nrenders" (2026-11-24). `map` maps each char of
      // the collapsed text back to its index in `full`.
      let flat = '';
      const map: number[] = [];
      for (let i = 0; i < full.length; i++) {
        const ws = /\s/.test(full[i]);
        if (ws && flat.endsWith(' ')) continue;
        flat += ws ? ' ' : full[i];
        map.push(i);
      }
      const want = needle!.replace(/\s+/g, ' ').trim();
      const at = partOf ? want.indexOf(partOf) : 0;
      if (at < 0) return null;
      const len = partOf ? partOf.length : want.length;
      for (let fat = flat.indexOf(want); fat >= 0; fat = flat.indexOf(want, fat + 1)) {
        const rects: DOMRect[] = [];
        let lim: number | undefined;
        for (const pos of [map[fat + at], map[fat + at + len - 1]]) {
          let acc = 0;
          for (const node of nodes) {
            if (pos < acc + node.data.length) {
              const r = document.createRange();
              r.setStart(node, pos - acc);
              r.setEnd(node, Math.min(pos - acc + 1, node.data.length));
              const b = r.getBoundingClientRect();
              if (b.width > 0 && b.height > 0) rects.push(b);
              let block = node.parentElement;
              while (block && /^(inline|contents)$/.test(getComputedStyle(block).display)) block = block.parentElement;
              lim = block?.getBoundingClientRect().right;
              break;
            }
            acc += node.data.length;
          }
        }
        if (rects.length === 2) {
          const [s, e] = rects;
          // Inside the first and last glyph, past the middle of each (a full stop is ~4 px wide).
          return { sx: s.left + Math.min(1, s.width / 4), sy: s.top + s.height / 2, ex: e.right - Math.min(1, e.width / 4), ey: e.top + e.height / 2, lim };
        }
      }
      return null;
    }, [text, part] as [string, string | undefined])
    .catch((err) => {
      console.warn(`   ⚠️ locateText failed: ${String(err).slice(0, 160)}`);
      return null;
    });
}

async function textCentreY(target: Locator, text: string): Promise<number | null> {
  return (await locateText(target, text))?.sy ?? null;
}

/**
 * Real mouse drag over `text` inside `target`; the browser's selection grows under the cursor.
 * Returns false (and drags nothing) when the text isn't on screen. Also used by engine.ts for the
 * plain doc-code selection on clips without evidence. `quick` (the `also` segment): clock-bound moves,
 * so a slow-painting CI browser never stretches them, and a shorter look before the drag.
 */
export async function dragSelect(page: Page, target: Locator, text: string, quick = false): Promise<boolean> {
  await dragRoom(page, target, text);
  let pts = await locateText(target, text);
  const vh = page.viewportSize()?.height ?? 900;
  // Never drag at a guess: a miss selects whatever is under the cursor (the docs banner, prose).
  // Look B: the window frame covers the top 88 px and the taskbar the bottom 48.
  if (!pts || pts.sy < 70 + frameInset() || pts.ey > vh - (isLookB() ? 60 : 30)) {
    console.warn(`   ⚠️ Text not on screen on ${page.url()}, not selecting: "${text.slice(0, 80)}"`);
    return false;
  }
  // Look B (core/look.ts): now and then the whole lines (a superset of the text, so it is still
  // covered), and ~40% of drags run from the end back to the start.
  if (isLookB()) {
    if (rand() < 0.35) {
      const line = await lineSpan(target, text);
      if (line?.fits) pts = { ...line, lim: pts.lim };
    }
    // Never past the edge of a code block that scrolls sideways: the drag would run on into the page's text.
    const box = await sideBox(target);
    if (box) {
      pts = { ...pts, sx: Math.min(Math.max(pts.sx, box.left + 8), box.right - 12), ex: Math.min(Math.max(pts.ex, box.left + 8), box.right - 12) };
    }
    if (rand() < 0.4) return dragSelectBackward(page, text, pts, quick);
  }
  // A hand lands a few px before the first glyph and lets go a little past the
  // last one; now and then it runs a word too far and pulls back.
  const before = 2 + rand() * 4;
  const after = rand() * 8;
  const past = (px: number): number => Math.min(pts!.ex + px, Math.max(pts!.ex, (pts!.lim ?? Infinity) - 3));
  const clock = () => (quick ? { deadline: Date.now() + 4000 } : {});
  await humanGlide(page, pts.sx - before, pts.sy, undefined, clock());
  await sleep(quick ? 100 + rand() * 120 : 300 + rand() * 300);
  await page.mouse.down();
  if (!quick && rand() < 0.3) {
    await humanGlide(page, past(30 + rand() * 30), pts.ey, undefined, { drag: true });
    await sleep(120 + rand() * 120);
  }
  await humanGlide(page, past(after), pts.ey, undefined, { drag: true, ...clock() });
  await sleep(120);
  await page.mouse.up();
  // The selection must still cover the whole evidence text; if the loose
  // endpoints missed a glyph, select it again from the exact ends.
  const covered = await page
    .evaluate((want) => {
      const got = (window.getSelection()?.toString() ?? '').replace(/\s+/g, ' ');
      return got.includes(want.replace(/\s+/g, ' ').trim());
    }, text)
    .catch(() => true);
  if (!covered) {
    await humanGlide(page, pts.sx - 1, pts.sy);
    await page.mouse.down();
    await humanGlide(page, pts.ex, pts.ey, undefined, { drag: true });
    await sleep(120);
    await page.mouse.up();
  }
  return true;
}

/** Look B: the same drag, from just past the last glyph back to just before the first. */
async function dragSelectBackward(page: Page, text: string, pts: TextSpan, quick = false): Promise<boolean> {
  const after = 1 + rand() * 6;
  const before = 2 + rand() * 4;
  const clock = () => (quick ? { deadline: Date.now() + 4000 } : {});
  await humanGlide(page, Math.min(pts.ex + after, Math.max(pts.ex, (pts.lim ?? Infinity) - 3)), pts.ey, undefined, clock());
  await sleep(quick ? 100 + rand() * 120 : 300 + rand() * 300);
  await page.mouse.down();
  await humanGlide(page, pts.sx - before, pts.sy, undefined, { drag: true, ...clock() });
  await sleep(120);
  await page.mouse.up();
  const covered = await page
    .evaluate((want) => {
      const got = (window.getSelection()?.toString() ?? '').replace(/\s+/g, ' ');
      return got.includes(want.replace(/\s+/g, ' ').trim());
    }, text)
    .catch(() => true);
  if (!covered) {
    await humanGlide(page, pts.ex, pts.ey);
    await page.mouse.down();
    await humanGlide(page, pts.sx - 1, pts.sy, undefined, { drag: true });
    await sleep(120);
    await page.mouse.up();
  }
  return true;
}

/**
 * Look B: the evidence text widened to the first glyph of its first visual line and the last glyph
 * of its last (leading/trailing spaces skipped), as a hand selecting whole lines does. Always a
 * superset of the text. `line`: the text of those lines; `fits`: a drag over them stays inside their code box.
 * Null when the text is not found.
 */
async function lineSpan(target: Locator, text: string): Promise<(TextSpan & { line: string; fits: boolean }) | null> {
  // Plain loops only: tsx's `__name` helper does not exist inside the page.
  return target
    .evaluate((el, needle) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      let full = '';
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        nodes.push(n as Text);
        full += (n as Text).data;
      }
      let flat = '';
      const map: number[] = [];
      for (let i = 0; i < full.length; i++) {
        const ws = /\s/.test(full[i]);
        if (ws && flat.endsWith(' ')) continue;
        flat += ws ? ' ' : full[i];
        map.push(i);
      }
      const want = needle.replace(/\s+/g, ' ').trim();
      const fat = flat.indexOf(want);
      if (fat < 0) return null;
      // Char index -> (node, offset), so each glyph's box is one Range.
      const nodeOf: number[] = [];
      const offOf: number[] = [];
      for (let ni = 0; ni < nodes.length; ni++) for (let o = 0; o < nodes[ni].data.length; o++) { nodeOf.push(ni); offOf.push(o); }
      const range = document.createRange();
      const a0 = map[fat];
      const z0 = map[fat + want.length - 1];
      range.setStart(nodes[nodeOf[a0]], offOf[a0]);
      range.setEnd(nodes[nodeOf[a0]], offOf[a0] + 1);
      const ra = range.getBoundingClientRect();
      range.setStart(nodes[nodeOf[z0]], offOf[z0]);
      range.setEnd(nodes[nodeOf[z0]], offOf[z0] + 1);
      const rz = range.getBoundingClientRect();
      if (!(ra.width > 0 && ra.height > 0 && rz.width > 0 && rz.height > 0)) return null;
      let sBox: DOMRect = ra;
      let eBox: DOMRect = rz;
      let from = a0;
      let to = z0;
      for (let i = a0 - 1, k = 0; i >= 0 && k < 400; i--, k++) {
        if (full[i] === '\n') break;
        range.setStart(nodes[nodeOf[i]], offOf[i]);
        range.setEnd(nodes[nodeOf[i]], offOf[i] + 1);
        const r = range.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) continue;
        if (Math.abs(r.top - ra.top) > 3) break;
        if (!/\s/.test(full[i])) { sBox = r; from = i; }
      }
      for (let i = z0 + 1, k = 0; i < full.length && k < 400; i++, k++) {
        if (full[i] === '\n') break;
        range.setStart(nodes[nodeOf[i]], offOf[i]);
        range.setEnd(nodes[nodeOf[i]], offOf[i] + 1);
        const r = range.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) continue;
        if (Math.abs(r.top - rz.top) > 3) break;
        if (!/\s/.test(full[i])) { eBox = r; to = i; }
      }
      // A line that runs past its code box's own horizontal scroll: a drag let go outside the box selects the
      // rest of the page (heap-ntg4 hitl, 2026-12-11). Keep to the evidence text then.
      let fits = true;
      for (let e: HTMLElement | null = el as HTMLElement; e && e !== document.body; e = e.parentElement) {
        const ox = getComputedStyle(e).overflowX;
        if ((ox !== 'auto' && ox !== 'scroll') || e.scrollWidth <= e.clientWidth + 1) continue;
        const b = e.getBoundingClientRect();
        if (eBox.right > b.right - 12 || sBox.left < b.left) fits = false;
      }
      return { sx: sBox.left + 1, sy: sBox.top + sBox.height / 2, ex: eBox.right - 1, ey: eBox.top + eBox.height / 2, line: full.slice(from, to + 1), fits };
    }, text)
    .catch(() => null);
}

/**
 * Opens (its tab, callout), travels to and drag-selects one evidence text on the doc page that just
 * opened; no mark, no hold. For the `also` segment (core/also-pages.ts). False: not found / not selected.
 */
export async function selectDocEvidence(page: Page, item: DocEvidenceItem, findMs = 3000): Promise<boolean> {
  const strict = !!(item.clickTab && item.tabStrict);
  if (item.clickTab) await clickDocTab(page, item.clickTab, strict, true);
  const find = async () => (strict && (await findEvidence(page, item.text, true))) || (await findEvidence(page, item.text));
  const deadline = Date.now() + findMs;
  let target = await find();
  while (!target && Date.now() < deadline) {
    await sleep(150);
    target = await find();
  }
  if (!target && (await revealHiddenMatch(page, item.text))) target = await find();
  if (!target && (await openDetailsFor(page, item.text))) target = await find();
  if (!target) return false;
  // Already comfortably on screen (most covered pages: near the top): no scrolling.
  const y = await textCentreY(target, item.text);
  const vh = page.viewportSize()?.height ?? 900;
  if (isLookB()) await lookForText(page, target, item.text);
  else if (y == null || y < 150 + frameInset() || y > vh - 260) await travelTo(page, target, item.text);
  if (await selectEvidence(page, target, item.text, true)) return true;
  await wheelIntoView(page, target, item.text, true);
  return selectEvidence(page, target, item.text, true);
}
