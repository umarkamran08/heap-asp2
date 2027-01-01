import { type Page } from 'playwright';
import { FRAME_HEIGHT, isLookB } from '../look';
import { logEvent, timelineMarks } from '../timeline';
import { getGlobalCursorPos, glideDurationMs, humanGlide, sleep } from './cursor';
import { idleRand } from './human';

/**
 * Look B (core/look.ts): what the hand does while a selection is held for its voice line (doc
 * `evidence`, IDE `added` / `versions`): at most one slow pass (1-1.5 s) under the selected text, then it
 * rests beside it with a rare small drift. Draws only from the idle stream (human.ts idleRand), so the
 * seeded pacing of the take's real actions does not depend on how long a hold lasts; every move is planned
 * to end before `until`. Never moves the selection (no button is pressed).
 */

type Rect = { left: number; right: number; top: number; bottom: number };

/* ------------------------------------------------------------------------------------------------
 * Hover safety (look B, run 2 2026-12-10: a hover opened a message's tool menu and an announcement
 * card). Every hold/wait move lands only on plain text or empty space: a target point is rejected
 * when it, or any point within ~24 px of it, sits on or inside a button, link, [role=button],
 * menu item, svg icon, input, textarea, select, [title], [data-tooltip], focusable control, a custom
 * widget (the inspector), anything with cursor:pointer, or inside a small block (a message row, a
 * card) that holds such controls (they may appear on hover). The straight path to it is sampled too.
 * A rejected point is nudged (below / above / beside); with no safe point the move is skipped.
 * ---------------------------------------------------------------------------------------------- */

const SAFE_JS = `(function (pts, from) {
  var SEL = 'button, a, [role="button"], [role="menuitem"], [role="link"], [role="tab"], input, textarea, select, svg, [title], [data-tooltip], [tabindex]:not([tabindex="-1"]), [contenteditable=""], [contenteditable="true"], summary, label, iframe';
  var ours = function (el) { return !!(el.closest && el.closest('#win11-taskbar-overlay, #ar-browser-frame, #playwright-virtual-mouse')); };
  var bad = function (el) {
    for (var e = el, d = 0; e && e !== document.body && e !== document.documentElement && d < 40; e = e.parentElement, d++) {
      var tag = (e.tagName || '').toLowerCase();
      if (tag.indexOf('-') > 0 && /inspector|cpk|copilot.*(dev|inspect)/.test(tag)) return true;
      if (e.matches && e.matches(SEL) && !e.matches('article [role="region"], article [role="tabpanel"]')) return true; // docs code blocks and tab panels take the focus, nothing more
      var cs = getComputedStyle(e);
      if (cs.cursor === 'pointer') return true;
    }
    // A small block (message row, card) that holds controls: they may show up on hover.
    for (var b = el, k = 0; b && b !== document.body && k < 12; b = b.parentElement, k++) {
      var r = b.getBoundingClientRect();
      if (r.height > 320 || r.width > 1000) break;
      if (b.matches && b.matches('article pre, article [role="region"]')) break; // a docs code block: its copy button opens nothing
      if (b.querySelector && b.querySelector(SEL)) return true;
    }
    return false;
  };
  var clear = function (x, y) {
    var offs = [[0, 0], [24, 0], [-24, 0], [0, 24], [0, -24], [17, 17], [-17, 17], [17, -17], [-17, -17]];
    for (var i = 0; i < offs.length; i++) {
      var px = x + offs[i][0], py = y + offs[i][1];
      if (px < 2 || py < 2 || px > innerWidth - 2 || py > innerHeight - 2) continue;
      var el = document.elementFromPoint(px, py);
      if (!el || ours(el)) continue;
      if (bad(el)) return false;
    }
    return true;
  };
  for (var c = 0; c < pts.length; c++) {
    var p = pts[c];
    if (!clear(p[0], p[1])) continue;
    var ok = true;
    if (from) for (var s = 1; s <= 4 && ok; s++) {
      var t = s / 5;
      ok = clear(from[0] + (p[0] - from[0]) * t, from[1] + (p[1] - from[1]) * t);
    }
    if (ok) return { x: p[0], y: p[1] };
  }
  return null;
})`;

/**
 * Look B hold/wait move: humanGlide to (x, y) or the nearest safe point next to it (see above).
 * Returns false (no move) when nothing near is safe. Outside look B: a plain glide.
 */
async function safeGlide(page: Page, x: number, y: number, opts: { idle: true; slow?: number; deadline?: number }): Promise<boolean> {
  if (!isLookB()) {
    await humanGlide(page, x, y, undefined, opts);
    return true;
  }
  const cands: [number, number][] = [];
  for (const [dx, dy] of [[0, 0], [0, 30], [0, -30], [-50, 0], [50, 0], [0, 60], [0, -60], [-110, 0], [110, 0]]) {
    cands.push([clampX(x + dx), clampY(y + dy)]);
  }
  const { x: fx, y: fy } = getGlobalCursorPos();
  const pt = (await page.evaluate(`${SAFE_JS}(${JSON.stringify(cands)}, ${JSON.stringify([fx, fy])})`).catch(() => null)) as
    | { x: number; y: number }
    | null;
  if (!pt) return false;
  await humanGlide(page, pt.x, pt.y, undefined, opts);
  return true;
}

/** The held selection on screen: the doc's text selection, else the IDE's highlighted lines. */
async function selectionRect(page: Page): Promise<Rect | null> {
  return page
    .evaluate(() => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount && sel.toString().trim()) {
        const r = sel.getRangeAt(0).getBoundingClientRect();
        if (r.width > 4 && r.height > 4) return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      }
      const views = Array.from(document.querySelectorAll('.editor-body-view')) as HTMLElement[];
      const view = views.find((v) => v.style.display !== 'none');
      if (!view) return null;
      const spans = Array.from(view.querySelectorAll('.line-content.highlighted > span')) as HTMLElement[];
      let box: { left: number; right: number; top: number; bottom: number } | null = null;
      const vp = view.querySelector('.code-viewport')?.getBoundingClientRect();
      for (const s of spans) {
        const r = s.getBoundingClientRect();
        if (r.width < 2 || (vp && (r.bottom < vp.top || r.top > vp.bottom))) continue;
        box = box
          ? { left: Math.min(box.left, r.left), right: Math.max(box.right, r.right), top: Math.min(box.top, r.top), bottom: Math.max(box.bottom, r.bottom) }
          : { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      }
      if (box) box.right = Math.min(box.right, box.left + 800); // one very long line: the hand stays by the block
      return box;
    })
    .catch(() => null);
}

const clampX = (x: number): number => Math.min(1880, Math.max(30, x));
const clampY = (y: number): number => Math.min(1010, Math.max(FRAME_HEIGHT + 20, y));

/** A refused move goes to the take's log: a hand that stays where it was is otherwise unexplained. */
function logRefused(what: string, why: string): void {
  console.log(`   🖐️ hand: no safe point for ${what} (${why}), it stays where it is`);
  logEvent('hand', { step: 'refused', target: what, why });
}

/** One slow move of 1-1.5 s, whatever the distance. Returns false when nothing near (x, y) is safe. */
export async function slowPass(page: Page, x: number, y: number, deadline: number): Promise<boolean> {
  const from = getGlobalCursorPos();
  // glideDurationMs varies by +-20% around its middle: 1250 ms gives 1.0-1.5 s. (0.7: look B's hand speed.)
  const usual = glideDurationMs(Math.hypot(x - from.x, y - from.y), () => 0.5) * (isLookB() ? 0.7 : 1);
  return safeGlide(page, x, y, { idle: true, slow: 1250 / usual, deadline });
}

/** The hand at rest until `until`: a drift of a few px every 4-7 s, nothing else. */
async function restHand(page: Page, until: number): Promise<void> {
  while (Date.now() < until) {
    await sleep(Math.min(4000 + idleRand() * 3000, Math.max(0, until - Date.now())));
    if (!isLookB() || until - Date.now() < 900) continue;
    const { x, y } = getGlobalCursorPos();
    await humanGlide(page, clampX(x + (idleRand() - 0.5) * 12), clampY(y + (idleRand() - 0.5) * 8), undefined, { idle: true, slow: 2, deadline: until - 250 });
  }
  if (Date.now() < until) await sleep(until - Date.now());
}

/** Px from the hand to the nearest edge of `r` (0 inside it). */
function handAway(r: Rect): number {
  const { x, y } = getGlobalCursorPos();
  return Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
}

/** The selection that already had its pass: a hold in two halves (around its keyframe) makes one. */
let passedFor = '';
/** The hand further than this from the held selection goes back to it once. */
const NEAR_PX = 140;

/**
 * Hold until `until` (Date.now() ms) with the hand at the selection: one slow pass per selection, then
 * rest. `pass: false`: no pass (another move of the same line has it). Outside look B it only sleeps
 * (callers keep their own default path). Never throws.
 */
export async function holdWithMotion(page: Page, until: number, o: { pass?: boolean } = {}): Promise<void> {
  try {
    if (isLookB()) {
      await sleep(Math.min(Math.max(0, until - Date.now()), 350 + idleRand() * 650));
      const r = until - Date.now() > 1500 ? await selectionRect(page) : null;
      if (r) {
        const key = [r.right - r.left, r.bottom - r.top].map(Math.round).join('x') + (await heldText(page));
        const due = o.pass !== false && key !== passedFor;
        // Gestures stop ~250 ms before the hold ends, whatever the machine's painting speed.
        const deadline = until - 250;
        const y = clampY(r.bottom + 8 + idleRand() * 5);
        const hand = getGlobalCursorPos().x;
        // From where the hand is towards the far end of the text, 420 px at most.
        const toLeft = hand > (r.left + r.right) / 2;
        const end = toLeft ? r.left + (r.right - r.left) * (0.05 + idleRand() * 0.15) : r.right - (r.right - r.left) * (0.05 + idleRand() * 0.15);
        const x = clampX(handAway(r) > NEAR_PX ? end : toLeft ? Math.max(end, hand - 420) : Math.min(end, hand + 420));
        if (due || handAway(r) > NEAR_PX) {
          if (due) passedFor = key;
          if (!(await slowPass(page, x, y, deadline))) logRefused('the selected text', 'controls around it');
        }
      }
      await restHand(page, until);
    }
    if (Date.now() < until) await sleep(until - Date.now());
  } catch {
    /* a gesture failing never breaks the hold */
  }
}

async function heldText(page: Page): Promise<string> {
  return page.evaluate(() => (window.getSelection()?.toString() ?? '').slice(0, 200)).catch(() => '');
}

/* ------------------------------------------------------------------------------------------------
 * Look B in the demo: what the hand does while the `result` line, its `+` lines and the closing line
 * play over the answer. It goes once to the spot the line is about (the page's `demoFocus` area, its other
 * target selectors, else the newest reply, else the chat; on the Android emulator window a point in the phone's
 * screen) and rests there. It points at what is on screen or at the place itself, never clicks, selects,
 * scrolls or types. Idle stream only; every move is clock-bound and ends before the hold does.
 * ---------------------------------------------------------------------------------------------- */

const ASSISTANT = '.copilotKitAssistantMessage, [data-message-role="assistant"], [data-role="assistant"]';
const USER = '.copilotKitUserMessage, [data-message-role="user"], [data-role="user"]';
let focusSelectors: string[] = [];
let focusLeads = false;
let focusAt: { x: number; y: number } | undefined;

/**
 * Engine: the page's own target region(s) for this take (demoFocus, demo.render, expectUi selectors).
 * `leads` (the page sets `demoFocus`): the hand also points there under the `demo` line. `at`: the exact
 * spot in the area (or in the phone's screen), as fractions of its width and height.
 */
export function setDemoFocus(sels: string[], leads = false, at?: { x: number; y: number }): void {
  focusSelectors = sels.filter(Boolean);
  focusLeads = leads;
  focusAt = at;
}

/** Look B: whether this take's page has a `demoFocus` area the hand goes to first. */
export function demoFocusLeads(): boolean {
  return isLookB() && focusLeads;
}

/** Look B, page with `demoFocus`: the hand goes to that area once and rests there until `until`. Never throws. */
export async function pointAtDemoFocus(page: Page, until: number): Promise<void> {
  if (!demoFocusLeads() || until - Date.now() < 700) return;
  try {
    const r = (await demoAreas(page))?.focus;
    if (!r) return;
    await goTo(page, r, 'demoFocus', until - 250);
    await restHand(page, until);
  } catch {
    /* only a hand movement */
  }
}

interface Areas {
  reply: Rect | null;
  prompt: Rect | null;
  focus: Rect | null;
  chat: Rect | null;
  /** The device screen in the emulator window (overlays/emulator-window.ts), when it is open. */
  phone: Rect | null;
}

async function demoAreas(page: Page): Promise<Areas | null> {
  // A string, not a function: tsx would wrap named page-side helpers in a `__name` the page lacks.
  const js = `(function (A, U, F, INPUT) {
    var top = ${FRAME_HEIGHT + 20}, bottom = window.innerHeight - 60;
    var vis = function (el) {
      if (!el) return null;
      var r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 6 || r.bottom < top || r.top > bottom) return null;
      return { left: Math.max(4, r.left), right: Math.min(window.innerWidth - 4, r.right), top: Math.max(top, r.top), bottom: Math.min(bottom, r.bottom) };
    };
    // The page's own target also counts while it is empty (a list with no rows yet): the place is on screen.
    var place = function (el) {
      var v = vis(el);
      if (v || !el) return v;
      var r = el.getBoundingClientRect(), y = r.top + r.height / 2;
      if (r.width < 40 || getComputedStyle(el).visibility === 'hidden' || y < top || y > bottom - 24) return null;
      return { left: Math.max(4, r.left), right: Math.min(window.innerWidth - 4, r.right), top: r.top, bottom: r.top + 24 };
    };
    var last = function (sel) { var all = document.querySelectorAll(sel); return all.length ? all[all.length - 1] : null; };
    var reply = last(A);
    var focus = null;
    for (var i = 0; i < F.length && !focus; i++) { try { var el = document.querySelector(F[i]); if (el && place(el)) focus = el; } catch (e) {} }
    var box = document.querySelector(INPUT), chat = null;
    for (var e = box ? box.parentElement : null; e && e !== document.body; e = e.parentElement) {
      if (e.getBoundingClientRect().height > window.innerHeight * 0.45) { chat = e; break; }
    }
    var phone = document.querySelector('#__autorecord_emulator.open #screen');
    return { reply: vis(reply), prompt: vis(last(U)), focus: place(focus), chat: vis(chat), phone: vis(phone) };
  })(${JSON.stringify(ASSISTANT)}, ${JSON.stringify(USER)}, ${JSON.stringify(focusSelectors)}, ${JSON.stringify('textarea, input[type="text"], [contenteditable="true"]')})`;
  return (await page.evaluate(js).catch(() => null)) as Areas | null;
}

/* The check for one deliberate move to a spot it then rests on: narrower than SAFE_JS, which also refuses
 * everything beside a visible copy button. Refused: a point on (or within 10 px of) a control, a block whose
 * controls only show on hover, and a path over anything that opens on hover. Returns {x, y, via?} or {why}. */
const SPOT_JS = `(function (pts, from) {
  var CTRL = 'button, a, [role="button"], [role="menuitem"], [role="link"], [role="tab"], input, textarea, select, [title], [contenteditable=""], [contenteditable="true"], summary, iframe';
  var OPENS = '[aria-haspopup], [data-tooltip], [role="menuitem"], [aria-describedby][data-state]';
  var ours = function (el) { return !!(el.closest && el.closest('#win11-taskbar-overlay, #ar-browser-frame, #playwright-virtual-mouse')); };
  var hiddenIn = function (el, root) {
    for (var e = el; e; e = e.parentElement) {
      var cs = getComputedStyle(e);
      if (cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.1) return true;
      if (cs.display === 'none') return /hover/.test(String(e.getAttribute('class') || ''));
      if (e === root) break;
    }
    return false;
  };
  var opens = function (el) {
    for (var e = el, d = 0; e && e !== document.body && d < 40; e = e.parentElement, d++) {
      var tag = (e.tagName || '').toLowerCase();
      if (tag.indexOf('-') > 0 && /inspector|cpk|copilot.*(dev|inspect)/.test(tag)) return 'the inspector';
      if (e.matches && e.matches(OPENS)) return 'something that opens on hover';
    }
    for (var b = el, k = 0; b && b !== document.body && k < 12; b = b.parentElement, k++) {
      var r = b.getBoundingClientRect();
      if (r.height > 320 || r.width > 1000) break;
      var all = b.querySelectorAll ? b.querySelectorAll(CTRL) : [];
      for (var i = 0; i < all.length && i < 40; i++) if (hiddenIn(all[i], b)) return 'controls that show on hover';
    }
    return '';
  };
  var at = function (x, y) {
    if (x < 2 || y < 2 || x > innerWidth - 2 || y > innerHeight - 2) return null;
    var el = document.elementFromPoint(x, y);
    return !el || ours(el) ? null : el;
  };
  var spot = function (x, y) {
    var offs = [[0, 0], [10, 0], [-10, 0], [0, 10], [0, -10]];
    for (var i = 0; i < offs.length; i++) {
      var el = at(x + offs[i][0], y + offs[i][1]);
      if (!el) continue;
      if (el.closest(CTRL)) return 'a control';
      if (getComputedStyle(el).cursor === 'pointer') return 'something clickable';
      var o = opens(el);
      if (o) return o;
    }
    return '';
  };
  // The first steps are skipped: the hand is already there.
  var path = function (a, b, skip) {
    for (var s = skip; s <= 24; s++) {
      var el = at(a[0] + (b[0] - a[0]) * s / 24, a[1] + (b[1] - a[1]) * s / 24);
      var o = el ? opens(el) : '';
      if (o) return 'the way crosses ' + o;
    }
    return '';
  };
  var why = [];
  for (var c = 0; c < pts.length; c++) {
    var p = pts[c], w = spot(p[0], p[1]);
    if (!w) {
      w = path(from, p, 3);
      if (!w) return { x: p[0], y: p[1] };
      var vias = [[p[0], from[1]], [from[0], p[1]]];
      for (var v = 0; v < vias.length; v++) if (!path(from, vias[v], 3) && !path(vias[v], p, 0)) return { x: p[0], y: p[1], via: vias[v] };
    }
    if (why.indexOf(w) < 0) why.push(w);
  }
  return { why: why.join(', ') };
})`;

/** Open menus, tooltips and dialogs: more of them after a move means that the move opened one. */
const openCount = (page: Page): Promise<number> =>
  page
    .evaluate(() => document.querySelectorAll('[role="menu"], [role="tooltip"], [role="dialog"], [data-radix-popper-content-wrapper]').length)
    .catch(() => 0);

/** One move to a point in or right beside `r`. Returns whether the hand is there. Refused moves are logged. */
async function goTo(page: Page, r: Rect, what: string, deadline: number): Promise<boolean> {
  const w = r.right - r.left;
  const h = r.bottom - r.top;
  const j = (): number => (idleRand() - 0.5) * 12;
  const inside: [number, number][] = [[r.left + w * 0.7, r.bottom - Math.min(24, h * 0.2)], [r.right - Math.min(40, w * 0.12), r.top + h * 0.5], [r.left + w * 0.5, r.top + h * 0.5]];
  const beside: [number, number][] = [
    [r.left + Math.min(w * 0.4, 260), r.bottom + 14],
    [r.right + 22, r.top + h * 0.5],
    [r.left - 24, r.top + h * 0.5],
    [r.left + Math.min(w * 0.4, 260), r.bottom + 34],
  ];
  const own: [number, number][] = focusAt && what !== 'reply' && what !== 'chat' ? [[r.left + w * focusAt.x, r.top + h * focusAt.y]] : [];
  // Short blocks (a line of text) are pointed at from beside; own points come first, without jitter.
  const rest = h >= 70 ? [...inside, ...beside] : [...beside, ...inside];
  const pts = [...own, ...rest.map(([x, y]): [number, number] => [x + j(), y + j() * 0.4])].map(([x, y]): [number, number] => [clampX(x), clampY(y)]);
  const from = getGlobalCursorPos();
  const pt = (await page.evaluate(`${SPOT_JS}(${JSON.stringify(pts)}, ${JSON.stringify([from.x, from.y])})`).catch(() => null)) as
    | { x: number; y: number; via?: [number, number]; why?: string }
    | null;
  if (!pt || pt.why !== undefined) {
    logRefused(what, pt?.why || 'the page did not answer');
    return false;
  }
  const open = await openCount(page);
  if (pt.via) await humanGlide(page, pt.via[0], pt.via[1], undefined, { idle: true, slow: 1.4, deadline, bow: 10 });
  await humanGlide(page, pt.x, pt.y, undefined, { idle: true, slow: 1.6, deadline, bow: 10 });
  await sleep(Math.min(300, Math.max(0, deadline - Date.now())));
  if ((await openCount(page)) > open) {
    await humanGlide(page, from.x, from.y, undefined, { idle: true, slow: 1.2, deadline: Date.now() + 1500, bow: 10 });
    logRefused(what, 'a menu or tooltip opened there');
    return false;
  }
  logEvent('hand', { step: 'moved', target: what, x: Math.round(pt.x), y: Math.round(pt.y) });
  return true;
}

/** What the hand already points at under this `result` mark, so later holds of it (its `+`, the closing line) only rest. */
let pointedFor = '';

/** Look B: one move to the spot the `result` line is about. False: nothing to point at, or refused. */
export async function pointAtResult(page: Page, until: number): Promise<boolean> {
  if (!isLookB() || until - Date.now() < 700) return false;
  const n = timelineMarks().filter((m) => m.label === 'result').length;
  if (pointedFor === `result#${n}`) return true;
  const a = await demoAreas(page);
  if (!a) return false;
  const areas: [string, Rect | null][] = a.phone
    ? [['phone screen', a.phone]]
    : [[focusLeads ? 'demoFocus' : 'target area', a.focus], ['reply', a.reply], ['chat', a.chat]];
  for (const [what, r] of areas) {
    if (!r) continue;
    // The phone's picture has no parts to look at from here: its middle, off the status bar and the input.
    const area = what === 'phone screen' && !focusAt ? { left: r.left, right: r.right, top: r.top + (r.bottom - r.top) * 0.25, bottom: r.top + (r.bottom - r.top) * 0.6 } : r;
    if (await goTo(page, area, what, until - 250)) {
      pointedFor = `result#${n}`;
      return true;
    }
  }
  return false;
}

/**
 * Look B, demo segment: the hand goes once to what the line is about and rests there until `until`
 * (Date.now() ms). Outside look B it only sleeps. Never throws.
 */
export async function demoHoldMotion(page: Page, until: number): Promise<void> {
  try {
    if (isLookB()) {
      await sleep(Math.min(Math.max(0, until - Date.now()), 150 + idleRand() * 300));
      await pointAtResult(page, until);
      await restHand(page, until);
    }
  } catch {
    /* a gesture failing never breaks the hold */
  }
  if (Date.now() < until) await sleep(until - Date.now());
}

/**
 * Look-B idle hand during an agent wait (called from cursor.ts idleDrift when look B): one move every
 * 0.8-2 s: to the newest reply (or where it will appear), the prompt bubble, the page's target region,
 * or 40-80 px around. No scrolling here (a streaming chat follows its own scroll). Idle stream only.
 */
let nextAt = 0;
export function resetLookBIdle(): void {
  nextAt = 0;
  passedFor = '';
  pointedFor = '';
}
export async function lookBIdleDrift(page: Page, driftY = 0): Promise<void> {
  const now = Date.now();
  if (now < nextAt) return;
  nextAt = now + 800 + idleRand() * 1200;
  const { x, y } = getGlobalCursorPos();
  const roll = idleRand();
  if (roll < 0.45) {
    const a = await demoAreas(page);
    const r = roll < 0.2 ? a?.reply ?? a?.chat : roll < 0.32 ? a?.prompt : a?.focus ?? a?.reply;
    if (r) {
      await safeGlide(page, clampX(r.left + (r.right - r.left) * (0.15 + idleRand() * 0.6)), clampY(r.top + Math.min(r.bottom - r.top, 80) * (0.3 + idleRand() * 0.5)), { idle: true, deadline: Date.now() + 1500 });
      return;
    }
  }
  const ang = idleRand() * Math.PI * 2;
  const d = 40 + idleRand() * 40;
  await safeGlide(page, clampX(x + Math.cos(ang) * d), clampY(y + Math.sin(ang) * d * 0.7 + driftY), { idle: true });
}
