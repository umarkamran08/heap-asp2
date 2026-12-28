import { type Frame, type Locator, type Page, type Request } from 'playwright';
import { bringToMiddle } from './doc-evidence';
import { isFast } from './fast';
import { humanClick, humanGlide, idleDrift } from './overlays/cursor';
import { humanType, sleep } from './overlays/human';
import { logEvent, logMoment, noteDocsDemo } from './timeline';

/**
 * The live demo embedded near the top of many doc pages (an iframe to the docs' own hosted app), used
 * once before the doc is read on (AUTORECORDER §2d): scrolled into view, one of its suggestion buttons
 * clicked (else a short prompt typed), held until the reply has rendered.
 *
 * It is the docs' app, not the app under test: no mark, no checkpoint, no `step` / `click` / `ui`
 * event, nothing that can fail or warn a take. It logs `docs-demo` events only, and the console, page
 * error and network events that come from it are tagged `docsDemo: true` (timeline.ts). An error it
 * shows stays on screen. A page without such a demo: no wait, no draw from the take's random stream.
 */

/** From the send to the end of the wait for the reply. */
const REPLY_MS = 15_000;
/** A demo with no chat input: how long it is looked at. */
const LOOK_MS = 3000;
/** The demo may still be loading when it comes into view (the iframe is lazy). */
const LOAD_MS = 6000;
/** ... but once it shows something, its input is there within this time or it has none. */
const INPUT_MS = 2000;
/** The reply counts as rendered once no run is in flight and the demo stayed still this long. */
const STILL_MS = 1200;
/** Nothing rendered this long after the run ended: the demo did not answer. */
const EMPTY_MS = 3000;
/** Last resort over the whole step (a wedged frame); the parts above end well before it. */
const STEP_MS = 40_000;
const PROMPT = 'hi what can you do';

const IFRAME = 'iframe[src*="/demos/"], iframe[title*="live demo" i]';
/** The demo's "open in a new tab" link is in the served page, before the iframe is drawn. */
const DEMO_LINK = 'a[target="_blank"][href*="/demos/"]:not([href*="github.com"])';
const INPUT = 'textarea:visible, input[type="text"]:visible, input:not([type]):visible, [contenteditable="true"]:visible';
const SUGGESTION = '[data-testid="copilot-suggestion"]:visible';
const RUN = /\/agent\/[^/?#]+\/run(\b|$)/;
const RUN_BODY = /"method"\s*:\s*"agent\/run"|generateCopilotResponse/;

type Outcome = 'replied' | 'still-replying' | 'no-reply' | 'error' | 'not-sent' | 'no-input' | 'not-loaded';

/** `p`, or `fallback` when it fails or takes too long (a call into a wedged frame never settles). */
const within = <T>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([p.catch(() => fallback), sleep(ms).then(() => fallback)]);

/** Never throws. Returns whether the page has a live demo. */
export async function showDocsDemo(page: Page): Promise<boolean> {
  if (isFast()) return false;
  const stop = { now: false };
  try {
    const box = page.locator(IFRAME).filter({ visible: true }).first();
    if (!(await within(box.count(), 2000, 0))) {
      if (!(await within(page.locator(DEMO_LINK).count(), 2000, 0))) return false;
      await box.waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
      if (!(await within(box.count(), 2000, 0))) return false;
    }
    const src = (await within(box.getAttribute('src'), 2000, null)) ?? '';
    // Another embed (a video) is not a demo; neither is a small or hidden frame.
    const size = await within(box.boundingBox(), 2000, null);
    if (!/^https?:/.test(src) || !size || size.width < 300 || size.height < 200) return false;
    noteDocsDemo(new URL(src).origin);
    const started = Date.now();
    console.log(`   🧪 The doc page has a live demo (${src}): using it once...`);
    logEvent('docs-demo', { step: 'start', url: src });
    const outcome = await Promise.race([
      useDemo(page, box, stop),
      sleep(STEP_MS).then((): Outcome => 'not-loaded'),
    ]);
    logMoment('docs-demo', { step: 'end', outcome, seconds: Math.round((Date.now() - started) / 100) / 10 });
    console.log(`   🧪 Docs live demo: ${outcome}, ${((Date.now() - started) / 1000).toFixed(1)}s (not our app, never part of the verdict).`);
    return true;
  } catch (e) {
    const error = String(e).split('\n')[0].slice(0, 160);
    logEvent('docs-demo', { step: 'end', outcome: 'step-failed', error });
    console.log(`   🧪 Docs live demo step skipped: ${error}`);
    return true;
  } finally {
    stop.now = true;
  }
}

async function useDemo(page: Page, box: Locator, stop: { now: boolean }): Promise<Outcome> {
  await bringToMiddle(page, box);
  const frame = await within((async () => (await (await box.elementHandle({ timeout: 3000 }))?.contentFrame()) ?? null)(), 4000, null);
  const input = frame?.locator(INPUT).first();
  let ready = false;
  let shownAt = 0;
  for (const t0 = Date.now(); frame && input && !stop.now && Date.now() - t0 < LOAD_MS; await sleep(150)) {
    ready = await within(input.isVisible(), 1000, false);
    if (ready) break;
    // (Chrome's own error page is not the demo.)
    if (!shownAt && /^https?:/.test(frame.url()) && (await look(frame)).text > 0) shownAt = Date.now();
    if (shownAt && Date.now() - shownAt > INPUT_MS) break;
  }
  if (!frame || !input || !ready) {
    await hold(page, shownAt ? LOOK_MS - (Date.now() - shownAt) : 1500, stop);
    return shownAt ? 'no-input' : 'not-loaded';
  }

  // The demo's agent runs, from the network: only requests its own frame makes.
  const runs = { started: 0, ended: 0, error: '' };
  const mine = new Set<Request>();
  const onRequest = (r: Request): void => {
    try {
      if (r.method() !== 'POST' || r.frame() !== frame || !(RUN.test(r.url()) || RUN_BODY.test(r.postData() ?? ''))) return;
      mine.add(r);
      runs.started++;
    } catch {}
  };
  const onEnd = (r: Request): void => {
    if (!mine.delete(r)) return;
    runs.ended++;
    if (r.failure()) runs.error = r.failure()!.errorText;
  };
  const onResponse = (res: { request: () => Request; status: () => number }): void => {
    if (mine.has(res.request()) && res.status() >= 400) runs.error = `HTTP ${res.status()}`;
  };
  page.on('request', onRequest);
  page.on('requestfinished', onEnd);
  page.on('requestfailed', onEnd);
  page.on('response', onResponse);
  try {
    const before = await look(frame);
    let sent = '';
    // Suggestions come in a beat after the input.
    const chip = frame.locator(SUGGESTION).first();
    await chip.waitFor({ state: 'visible', timeout: 1500 }).catch(() => {});
    const chipAt = await pointIn(box, chip);
    if (chipAt) {
      const label = (await within(chip.innerText(), 1500, '')).trim();
      await humanGlide(page, chipAt.x, chipAt.y);
      await humanClick(page, { log: false, hoverMs: [250, 500] });
      if (await wentOut(frame, before, runs, 2500)) sent = label || '(suggestion)';
    }
    if (!sent && !chipAt && !stop.now) {
      const own = await ownSuggestion(frame);
      const at = own ? await pointIn(box, own.button) : null;
      if (own && at) {
        await humanGlide(page, at.x, at.y);
        await humanClick(page, { log: false, hoverMs: [250, 500] });
        // Only a run counts here: the button could be something else.
        for (const until = Date.now() + 2500; !runs.started && Date.now() < until; ) await sleep(150);
        if (runs.started) sent = own.label;
      }
    }
    if (!sent && !stop.now) {
      const at = await pointIn(box, input);
      if (at) {
        await humanGlide(page, at.x, at.y);
        await humanClick(page, { log: false });
        // The keys go where the focus is: never type unless the demo's input has it.
        if (await within(input.evaluate((el) => el === document.activeElement), 1500, false)) {
          await humanType(page, PROMPT, { charDelayMs: 75 });
          await sleep(300);
          await page.keyboard.press('Enter');
          if (await wentOut(frame, before, runs, 3000)) sent = PROMPT;
        }
      }
    }
    if (!sent) {
      await hold(page, LOOK_MS, stop);
      return 'not-sent';
    }
    logMoment('docs-demo', { step: 'sent', text: sent }, 'sent', 600);
    const outcome = await waitReply(page, frame, before, runs, sent, stop);
    logMoment('docs-demo', { step: 'reply', outcome, ...(runs.error ? { error: runs.error } : {}) }, 'reply');
    if (!stop.now) await hold(page, 1000, stop); // a beat on the reply (or on the error it shows)
    return outcome;
  } finally {
    page.off('request', onRequest);
    page.off('requestfinished', onEnd);
    page.off('requestfailed', onEnd);
    page.off('response', onResponse);
  }
}

/** A demo with its own chat UI has unmarked suggestion buttons: the first of two or more phrases on plain buttons. */
async function ownSuggestion(frame: Frame): Promise<{ button: Locator; label: string } | null> {
  const all = frame.locator('button:visible');
  const texts = await within(all.allInnerTexts(), 2000, [] as string[]);
  const phrases = texts
    .map((t, i) => ({ i, t: t.replace(/\s+/g, ' ').trim() }))
    .filter(({ t }) => t.split(' ').length >= 3 && t.length <= 90 && !/audio|reset|attach|send|clear|copy|close|record|sign|log ?in/i.test(t));
  return phrases.length >= 2 ? { button: all.nth(phrases[0].i), label: phrases[0].t } : null;
}

interface Runs { started: number; ended: number; error: string }
/** What the demo shows: all its text's length, its assistant replies' (null: it has no such marker), drawn UI pieces. */
interface Seen { text: number; reply: number | null; ui: number }

async function look(frame: Frame): Promise<Seen> {
  return within(
    frame.evaluate(() => {
      const msgs = Array.from(document.querySelectorAll('[data-testid="copilot-assistant-message"]')) as HTMLElement[];
      const hasTestIds = !!document.querySelector('[data-testid^="copilot-"]');
      return {
        text: (document.body?.innerText ?? '').length,
        reply: hasTestIds ? msgs.reduce((n, m) => n + (m.innerText ?? '').trim().length, 0) : null,
        ui: document.querySelectorAll('body *').length,
      };
    }),
    2000,
    { text: -1, reply: null, ui: -1 },
  );
}

/** The prompt left: a run started, or the demo's text changed. */
async function wentOut(frame: Frame, before: Seen, runs: Runs, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (runs.started) return true;
    await sleep(150);
  }
  const now = await look(frame);
  return now.text >= 0 && now.text !== before.text && now.ui !== before.ui;
}

async function waitReply(page: Page, frame: Frame, before: Seen, runs: Runs, sent: string, stop: { now: boolean }): Promise<Outcome> {
  const until = Date.now() + REPLY_MS;
  let last = '';
  let stillSince = Date.now();
  let answered = false;
  while (Date.now() < until && !stop.now) {
    const now = await look(frame);
    const key = JSON.stringify(now);
    if (key !== last) {
      last = key;
      stillSince = Date.now();
    }
    // A reply is more than the prompt's own bubble.
    answered = now.reply != null ? now.reply > (before.reply ?? 0) : now.text > before.text + sent.length + 20;
    const still = Date.now() - stillSince;
    const busy = runs.started > runs.ended;
    if (!busy && runs.error && still >= STILL_MS) return 'error';
    if (!busy && answered && still >= STILL_MS) return 'replied';
    // Once the run is over, a card with no text of its own counts by its elements.
    if (!busy && runs.started && still >= EMPTY_MS) return now.ui > before.ui + 25 ? 'replied' : 'no-reply';
    await idleDrift(page);
    await sleep(200);
  }
  return answered ? 'still-replying' : 'no-reply';
}

/** The hand rests near the demo, moving a little, for `ms`. */
async function hold(page: Page, ms: number, stop: { now: boolean }): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until && !stop.now) {
    await idleDrift(page);
    await sleep(Math.min(250, Math.max(0, until - Date.now())));
  }
}

/**
 * Where to click `inner` (inside the demo) on the recorded page, null when it is outside the visible part of the
 * frame. Worked out from the frame's own size: right too when the page is drawn scaled (look B).
 */
async function pointIn(box: Locator, inner: Locator): Promise<{ x: number; y: number } | null> {
  const r = await within(
    inner.evaluate((el) => {
      const b = el.getBoundingClientRect();
      return { x: b.left + b.width * 0.4, y: b.top + b.height / 2, w: window.innerWidth, h: window.innerHeight };
    }, undefined, { timeout: 1500 }),
    2000,
    null,
  );
  const o = await within(box.evaluate((el) => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; }), 2000, null);
  if (!r || !o || !r.w || r.x < 2 || r.y < 2 || r.x > r.w - 2 || r.y > r.h - 2) return null;
  return { x: o.x + (r.x * o.w) / r.w, y: o.y + (r.y * o.h) / r.h };
}
