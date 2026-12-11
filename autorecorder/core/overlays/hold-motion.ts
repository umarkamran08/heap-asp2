import { type Page } from 'playwright';
import { FRAME_HEIGHT, isLookB } from '../look';
import { getGlobalCursorPos, humanGlide, sleep } from './cursor';
import { idleRand } from './human';

/**
 * Look B (core/look.ts): what the hand does while a selection is held for its voice line (doc
 * `evidence`, IDE `added` / `versions`). Instead of the default tiny +-15 px nudges: now and then a
 * slow sweep ~10 px under the selected text, or a small 30-60 px loop near it, as a person points at
 * what they are talking about. Draws only from the idle stream (human.ts idleRand), so the seeded
 * pacing of the take's real actions does not depend on how long a hold lasts; every gesture is
 * planned to end before `until`. Never moves the selection (no button is pressed).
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

/** One slow sweep under the selection, left to right or back (~1-1.8 s). */
async function sweep(page: Page, r: Rect, budgetMs: number, deadline: number): Promise<void> {
  const y = clampY(r.bottom + 8 + idleRand() * 5);
  const w = Math.max(40, r.right - r.left);
  const a = r.left + w * (0.02 + idleRand() * 0.15);
  const b = r.right - w * (idleRand() * 0.15);
  const [x0, x1] = idleRand() < 0.7 ? [a, b] : [b, a];
  const slow = Math.min(4, Math.max(1.6, budgetMs / 700));
  if (!(await safeGlide(page, clampX(x0), y, { idle: true, deadline }))) return;
  if (Date.now() >= deadline) return;
  await sleep(Math.min(120 + idleRand() * 200, Math.max(0, deadline - Date.now())));
  await safeGlide(page, clampX(x1), y + (idleRand() - 0.5) * 4, { idle: true, slow, deadline });
}

/** A small loop (30-60 px across) near the end of the selection. */
async function loop(page: Page, r: Rect, deadline: number): Promise<void> {
  const rad = 15 + idleRand() * 15;
  const cx = clampX(r.right - Math.min(80, (r.right - r.left) / 3) + (idleRand() - 0.5) * 30);
  const cy = clampY(r.bottom + rad + 4);
  const dir = idleRand() < 0.5 ? 1 : -1;
  const a0 = idleRand() * Math.PI * 2;
  for (let k = 0; k <= 6; k++) {
    if (Date.now() >= deadline) return;
    const a = a0 + dir * (k / 6) * Math.PI * 2;
    await safeGlide(page, clampX(cx + Math.cos(a) * rad), clampY(cy + Math.sin(a) * rad * 0.8), { idle: true, slow: 1.3, deadline });
  }
}

/**
 * Hold until `until` (Date.now() ms), with look-B hand gestures near the selection. Outside look B it
 * only sleeps (callers keep their own default path). Never throws.
 */
export async function holdWithMotion(page: Page, until: number): Promise<void> {
  try {
    while (Date.now() < until) {
      const left = until - Date.now();
      const rest = Math.min(left, 350 + idleRand() * 650);
      await sleep(rest);
      const budget = until - Date.now();
      if (!isLookB() || budget < 1500) continue;
      const r = await selectionRect(page);
      if (!r) continue;
      // Every gesture stops ~250 ms before the hold ends, whatever the machine's painting speed.
      const deadline = until - 250;
      if (idleRand() < 0.62) await sweep(page, r, Math.min(budget - 400, 1800), deadline);
      else if (budget > 2200) await loop(page, r, deadline);
    }
  } catch {
    /* a gesture failing never breaks the hold */
  }
}

/* ------------------------------------------------------------------------------------------------
 * Look B in the demo: what the hand does while the `result` line, its `+` lines and the closing line
 * play over the answer (and, in single moves, during the agent wait). Always about the thing the voice
 * talks about: beside / under the newest reply (or blank chat space), beside the user's prompt, the page's own
 * target region (demo.render / expectUi selectors, set per take), else the chat column. Now and then
 * a small wheel turn of the chat when it scrolls, and back to where it was. Never a click, never a
 * selection, never a key. Idle stream only; every move is clock-bound and ends before the hold does.
 * ---------------------------------------------------------------------------------------------- */

const ASSISTANT = '.copilotKitAssistantMessage, [data-message-role="assistant"], [data-role="assistant"]';
const USER = '.copilotKitUserMessage, [data-message-role="user"], [data-role="user"]';
let focusSelectors: string[] = [];
let focusLeads = false;

/**
 * Engine: the page's own target region(s) for this take (demoFocus, demo.render, expectUi selectors).
 * `leads` (the page sets `demoFocus`): a hold starts there, and only then goes to the reply.
 */
export function setDemoFocus(sels: string[], leads = false): void {
  focusSelectors = sels.filter(Boolean);
  focusLeads = leads;
}

/** Look B: whether this take's page has a `demoFocus` area the hand goes to first. */
export function demoFocusLeads(): boolean {
  return isLookB() && focusLeads;
}

/** Look B, page with `demoFocus`: the hand goes to that area and points along it until `until`. Never throws. */
export async function pointAtDemoFocus(page: Page, until: number): Promise<void> {
  if (!demoFocusLeads()) return;
  try {
    while (until - Date.now() > 700) {
      const r = (await demoAreas(page))?.focus;
      if (!r) return;
      await readAlong(page, r, until);
      await sleep(Math.min(400 + idleRand() * 500, Math.max(0, until - Date.now())));
    }
  } catch {
    /* only a hand movement */
  }
}

interface Areas {
  reply: Rect | null;
  prompt: Rect | null;
  focus: Rect | null;
  chat: Rect | null;
  /** Scrollable chat box (it really scrolls) and where it is now. */
  scroll: (Rect & { room: number; at: number }) | null;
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
    var last = function (sel) { var all = document.querySelectorAll(sel); return all.length ? all[all.length - 1] : null; };
    var reply = last(A);
    var focus = null;
    for (var i = 0; i < F.length && !focus; i++) { try { var el = document.querySelector(F[i]); if (el && vis(el)) focus = el; } catch (e) {} }
    var box = document.querySelector(INPUT), chat = null;
    for (var e = box ? box.parentElement : null; e && e !== document.body; e = e.parentElement) {
      if (e.getBoundingClientRect().height > window.innerHeight * 0.45) { chat = e; break; }
    }
    var scroll = null, start = reply || last(U);
    for (var s = start ? start.parentElement : null; s && s !== document.body; s = s.parentElement) {
      var oy = getComputedStyle(s).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && s.scrollHeight > s.clientHeight + 60) {
        var v = vis(s);
        if (v) { v.room = s.scrollHeight - s.clientHeight; v.at = s.scrollTop; scroll = v; }
        break;
      }
    }
    return { reply: vis(reply), prompt: vis(last(U)), focus: vis(focus), chat: vis(chat), scroll: scroll };
  })(${JSON.stringify(ASSISTANT)}, ${JSON.stringify(USER)}, ${JSON.stringify(focusSelectors)}, ${JSON.stringify('textarea, input[type="text"], [contenteditable="true"]')})`;
  return (await page.evaluate(js).catch(() => null)) as Areas | null;
}

/** A slow pass along a box: across one to three of its text rows, as eyes and hand read it. */
async function readAlong(page: Page, r: Rect, deadline: number): Promise<void> {
  const rows = Math.min(3, Math.max(1, Math.floor((r.bottom - r.top) / 40)));
  for (let k = 0; k < rows && Date.now() < deadline - 300; k++) {
    // Under the text line (between lines / below the block), never on a control: safeGlide checks it.
    const y = clampY(k === rows - 1 ? r.bottom + 12 : r.top + ((k + 1) / rows) * (r.bottom - r.top));
    const w = Math.max(60, r.right - r.left);
    if (!(await safeGlide(page, clampX(r.left + w * (0.03 + idleRand() * 0.1)), y, { idle: true, deadline }))) continue;
    await sleep(Math.min(150 + idleRand() * 250, Math.max(0, deadline - Date.now())));
    await safeGlide(page, clampX(r.right - w * (0.05 + idleRand() * 0.2)), y + (idleRand() - 0.5) * 6, { idle: true, slow: 2.2 + idleRand(), deadline });
  }
}

/** Rest beside a box for a moment (a look at the user's own prompt), in the blank space next to it. */
async function hoverOn(page: Page, r: Rect, deadline: number): Promise<void> {
  const left = idleRand() < 0.7;
  const x = left ? r.left - 30 - idleRand() * 40 : r.left + (r.right - r.left) * (0.3 + idleRand() * 0.4);
  const y = left ? (r.top + r.bottom) / 2 + (idleRand() - 0.5) * 8 : r.bottom + 16 + idleRand() * 8;
  if (!(await safeGlide(page, clampX(x), clampY(y), { idle: true, deadline }))) return;
  await sleep(Math.min(600 + idleRand() * 700, Math.max(0, deadline - Date.now())));
}

/** A small wheel turn of the chat and back to exactly where it was (only when it scrolls). */
async function peekScroll(page: Page, s: NonNullable<Areas['scroll']>, deadline: number): Promise<void> {
  if (deadline - Date.now() < 2600) return;
  const up = s.at > 120 || s.at + 120 > s.room; // at the bottom: look back up; at the top: look a bit further down
  const dist = Math.round(120 + idleRand() * 140) * (up ? -1 : 1);
  if (!(await safeGlide(page, clampX(s.left + (s.right - s.left) * (0.3 + idleRand() * 0.4)), clampY((s.top + s.bottom) / 2), { idle: true, deadline }))) return;
  const notches = 3;
  for (let k = 0; k < notches; k++) {
    await page.mouse.wheel(0, dist / notches).catch(() => {});
    await sleep(60 + idleRand() * 60);
  }
  await sleep(Math.min(700 + idleRand() * 600, Math.max(0, deadline - Date.now() - 700)));
  for (let k = 0; k < notches; k++) {
    await page.mouse.wheel(0, -dist / notches).catch(() => {});
    await sleep(60 + idleRand() * 60);
  }
  // Exactly back where it was (a smooth-scrolling box can stop a few px off).
  await sleep(250);
  await page
    .evaluate(([sel, at]) => {
      const all = Array.from(document.querySelectorAll(sel as string));
      const start = all[all.length - 1];
      for (let e = start?.parentElement ?? null; e && e !== document.body; e = e.parentElement) {
        const oy = getComputedStyle(e).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && e.scrollHeight > e.clientHeight + 60) {
          if (Math.abs(e.scrollTop - (at as number)) > 2) e.scrollTop = at as number;
          return;
        }
      }
    }, [`${ASSISTANT}, ${USER}`, s.at] as [string, number])
    .catch(() => {});
}

/**
 * Look B, demo segment: keep the hand busy about the answer until `until` (Date.now() ms). Outside
 * look B it only sleeps. Never throws.
 */
export async function demoHoldMotion(page: Page, until: number): Promise<void> {
  try {
    if (demoFocusLeads()) await pointAtDemoFocus(page, Date.now() + Math.min(2600, (until - Date.now()) * 0.45));
    while (Date.now() < until) {
      await sleep(Math.min(Math.max(0, until - Date.now()), 250 + idleRand() * 550));
      const deadline = until - 250;
      if (!isLookB() || deadline - Date.now() < 900) continue;
      const a = await demoAreas(page);
      if (!a) continue;
      const roll = idleRand();
      const target = a.reply ?? a.focus ?? a.chat;
      if (roll < 0.14 && a.scroll) await peekScroll(page, a.scroll, deadline);
      else if (roll < 0.3 && a.prompt) await hoverOn(page, a.prompt, deadline);
      else if (roll < 0.5 && a.focus) await readAlong(page, a.focus, deadline);
      else if (target) await readAlong(page, target, deadline);
    }
  } catch {
    /* a gesture failing never breaks the hold */
  }
}

/**
 * Look-B idle hand during an agent wait (called from cursor.ts idleDrift when look B): one move every
 * 0.8-2 s: to the newest reply (or where it will appear), the prompt bubble, the page's target region,
 * or 40-80 px around. No scrolling here (a streaming chat follows its own scroll). Idle stream only.
 */
let nextAt = 0;
export function resetLookBIdle(): void {
  nextAt = 0;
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
