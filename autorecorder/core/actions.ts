import { type Page } from 'playwright';
import { SELECTORS } from '../config/selectors.config';
import { consoleMark, fatalConsoleError } from './console-capture';
import { dismissAlertOverlay, installAlertOverlay } from './overlays/alert-dialog';
import { beat, humanClick, humanGlide, idleDrift, sleep } from './overlays/cursor';
import { chance, humanType, pause, planTypo } from './overlays/human';
import { typedPrompt } from './prompt-style';
import { TIMEOUTS } from './timeouts';
import { checkExpectUi, logStep } from './ui-log';
import { RUN_ERROR_QUIET_MS, RUN_QUIET_MS, endedSince, startRunWatch } from './run-watch';
import { SURFACE_SELECTOR, checkpoint, logAction, mark, probeText } from './timeline';
import { voiceGate, voiceHoldMs } from './voice';
import { isFlowV2, v2WaitingTick } from './finding-flow';
import { isLookB } from './look';
import { demoFocusLeads, demoHoldMotion } from './overlays/hold-motion';
import {
  type ActionContext,
  type DemoCheck,
  type DemoGlideTarget,
  type PageActionHandler,
  type PageRecordConfig,
} from './types';


/**
 * The agent never answered.
 *
 * Its own error type so a caller can tell silence apart from every other
 * demo-step failure (a 404, a chat surface that never renders). One page's
 * silence is a break; on a page whose documented defect *is* the silence it is
 * the whole finding, and a handler may want to catch exactly this and nothing
 * else.
 */
export class AgentSilentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgentSilentError';
  }
}

/**
 * How long a reply may sit unchanged while the chat still says it is running before it counts as
 * finished anyway (a run flag that never clears). Always inside the stream cap (replyStreamMs).
 * A page's runQuietMs, when larger, raises it (waitForReply).
 */
const BUSY_GRACE_MS = 20_000;

/** How long the chat may sit idle after its run flag cleared, with nothing rendered, before the run counts as ended empty. */
const RUN_ENDED_EMPTY_MS = 10_000;

/** What `waitForAgentResponseCompletion` observed, for handlers that check. */
export interface ReplyObservation {
  /** Milliseconds from the call until the first reply text appeared. */
  startedAfterMs: number;
  /** Length of the reply text when it was last read. */
  chars: number;
  /**
   * The stream cap expired while text was still changing.
   *
   * The reply on screen may be incomplete, and the "stable for 1.6s" rule was
   * never satisfied. A handler should surface this rather than treat the
   * reply as finished.
   */
  streamTimedOut: boolean;
}

export interface ReplyWaitOptions {
  /**
   * How long to wait for a reply to *start*. The default suits a plain chat
   * turn and is deliberately tight, because a page that never answers is the
   * failure this suite exists to catch. Raise it for an agent that is
   * legitimately slow rather than broken.
   */
  startTimeoutMs?: number;
  /** How long to allow the reply to stream once it has started. */
  streamTimeoutMs?: number;
  /** After the agent run ended (run-watch.ts): how long the screen may stay still before giving up. */
  quietMs?: number;
}

/**
 * Assistant messages as CopilotKit's own prebuilt components render them.
 *
 * Pages that replace the message view via a slot render none of these classes,
 * so they must pass their own selector -- see the `slots` level-3 handler.
 */
export const DEFAULT_ASSISTANT_MESSAGE_SELECTOR = SELECTORS.assistantMessage;

/**
 * Returns the current count of assistant message elements in the DOM
 */
export async function getAssistantMessageCount(
  page: Page,
  messageSelector: string = DEFAULT_ASSISTANT_MESSAGE_SELECTOR,
): Promise<number> {
  return page
    .evaluate((sel) => document.querySelectorAll(sel).length, messageSelector)
    .catch(() => 0);
}

/**
 * VOICE §4: the reply has been judged (finished, given up on, or never came), so the clip's `result`
 * line attaches here. `hold` keeps the demo on screen until that line (and its `+` lines) ended, for
 * the exits where the take goes straight on to the failure terminal.
 */
async function markResult(page: Page, hold: boolean): Promise<void> {
  await voiceGate('result');
  mark('result');
  const ms = hold ? voiceHoldMs('result') : 0;
  // Look B: the hand stays on the answer (or where it should be) while the line plays.
  if (ms > 0 && isLookB()) await demoHoldMotion(page, Date.now() + ms);
  else if (ms > 0) await sleep(ms);
}

/**
 * Actively waits until:
 * 1. An assistant response message appears with text content.
 * 2. Streaming finishes (text content stops changing for 1.6+ seconds).
 * 3. Glides the mouse over the response and waits postWaitMs (default 4000ms) for reading.
 * Emits one `result` mark per call, also when it throws AgentSilentError.
 */
export async function waitForAgentResponseCompletion(
  page: Page,
  postWaitMs = 4000,
  initialMessageCount?: number,
  messageSelector: string = DEFAULT_ASSISTANT_MESSAGE_SELECTOR,
  opts: ReplyWaitOptions = {},
): Promise<ReplyObservation> {
  try {
    return await waitForReply(page, postWaitMs, initialMessageCount, messageSelector, opts);
  } catch (e) {
    if (e instanceof AgentSilentError) await markResult(page, true);
    throw e;
  }
}

async function waitForReply(
  page: Page,
  postWaitMs: number,
  initialMessageCount: number | undefined,
  messageSelector: string,
  opts: ReplyWaitOptions,
): Promise<ReplyObservation> {
  const startTimeoutMs = opts.startTimeoutMs ?? TIMEOUTS.replyStartMs;
  const streamTimeoutMs = opts.streamTimeoutMs ?? TIMEOUTS.replyStreamMs;
  const quietMs = opts.quietMs ?? TIMEOUTS.runQuietMs ?? RUN_QUIET_MS;
  void startRunWatch(page);
  console.log(`   ⏳ Actively detecting AI agent response start & streaming progress...`);

  // Step 1: Wait until a new assistant message starts receiving content
  let hasStarted = false;
  const startTime = Date.now();
  // Only this turn's errors count: an earlier cancelled fetch or failed turn
  // would otherwise end the wait before it starts.
  const consoleSince = consoleMark(page);
  const baseCount = initialMessageCount ?? 0;
  const observed: ReplyObservation = { startedAfterMs: 0, chars: 0, streamTimedOut: false };
  // A reply can be only a generative-UI card or frame, with no assistant text (AG2/Antigravity
  // generative-UI pages, 2026-11-16): waiting for text alone sat out the whole start window on a
  // card that was already on screen. Surfaces/frames present before the prompt don't count.
  const uiBase = await page
    .evaluate((surfaceSel) => document.querySelectorAll(surfaceSel).length + document.querySelectorAll('iframe').length, SURFACE_SELECTOR)
    .catch(() => 0);

  let sawBusy = false;
  let idleSince = 0;
  // Run watcher: the prompt was sent just before this call, so its run may have started a moment
  // earlier. A run that has ended while the screen stays still means no reply is coming.
  const runSince = startTime - 5000;
  let startSig = '';
  let startSigAt = Date.now();
  while (Date.now() - startTime < startTimeoutMs) {
    const status = await page
      .evaluate(({ bCount, sel, surfaceSel, uiBase }) => {
        // Inline only: a named helper here becomes __name(...) under tsx and throws in the page.
        const ui = Array.from(document.querySelectorAll(`${surfaceSel}, iframe`)).filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 40 && r.height > 20 && getComputedStyle(el).visibility !== 'hidden';
        });
        if (ui.length > uiBase) return { started: true, len: 0 };
        const busy =
          !!document.querySelector('[data-copilot-running="true"]') ||
          Array.from(
            document.querySelectorAll('[data-testid="copilot-loading-cursor"], [aria-busy="true"], [role="progressbar"]'),
          ).some((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
          });
        const msgs = document.querySelectorAll(sel);
        const sig = `${(document.body?.innerText || '').length}/${document.querySelectorAll(surfaceSel).length}/${document.querySelectorAll('iframe').length}`;
        if (msgs.length === 0) return { started: false, len: 0, busy, sig };
        // If initialMessageCount was given, ensure we are looking at a new message
        if (bCount > 0 && msgs.length <= bCount) {
          return { started: false, len: 0, busy, sig };
        }
        // Scan back for the newest message that actually has text. Some pages
        // render an empty trailing node after the real reply -- reading the last
        // match blindly then sees "" forever and reports that the agent never
        // answered while the answer is on screen.
        let txt = '';
        for (let i = msgs.length - 1; i >= 0; i--) {
          const t = (msgs[i].textContent || '').trim();
          if (t) { txt = t; break; }
        }
        return { started: txt.length > 2, len: txt.length, busy, sig };
      }, { bCount: baseCount, sel: messageSelector, surfaceSel: SURFACE_SELECTOR, uiBase })
      .catch(() => ({ started: false, len: 0, busy: false, sig: '' }));

    if (status.started) {
      hasStarted = true;
      observed.startedAfterMs = Date.now() - startTime;
      observed.chars = status.len;
      logStep('reply-started', { afterMs: observed.startedAfterMs });
      break;
    }

    // The run has already told us the reply is not coming: the CopilotKit
    // client logged that the agent run failed, or the request itself did.
    // Sitting out the rest of the start window (30-90s per page, three to
    // seven pages in a row on a bad morning) only delays the same verdict.
    const fatal = fatalConsoleError(page, consoleSince);
    if (fatal) {
      throw new AgentSilentError(
        `Agent run failed before any reply text appeared (${Math.round((Date.now() - startTime) / 1000)}s in): ${fatal}`,
      );
    }
    // The network says the run is over (RUN_FINISHED / RUN_ERROR / the stream closed) and the
    // screen has not changed for quietMs: nothing is coming. An interrupt or a late card changes
    // the screen inside that window and keeps the wait going.
    const sig = (status as { sig?: string }).sig ?? '';
    if (sig !== startSig) { startSig = sig; startSigAt = Date.now(); }
    const ended = endedSince(page, runSince);
    if (ended) {
      const q = ended.kind === 'error' ? Math.min(quietMs, RUN_ERROR_QUIET_MS) : quietMs;
      if (Date.now() - Math.max(startSigAt, ended.at) >= q) {
        const secs = Math.round((Date.now() - startTime) / 1000);
        if (ended.kind === 'error') {
          logStep(`run-error: ${(ended.message ?? 'run failed').slice(0, 160)}`);
          throw new AgentSilentError(`The agent run failed with no reply on screen (${secs}s in): ${ended.message ?? 'RUN_ERROR'}`);
        }
        logStep('run-finished-nothing-rendered');
        throw new AgentSilentError(
          `The agent run finished with nothing rendered (${secs}s in): no assistant message or UI appeared within ${Math.round(q / 1000)}s of the run ending.`,
        );
      }
    }
    // The chat said it was running and has stopped, with nothing on screen: the run ended empty.
    // Waiting out the rest of the start window only froze the clip (Antigravity Surfaces/Theming,
    // 108-118 s of still screen, review 2026-11-16). Pages without a run flag keep the full window.
    if (status.busy) { sawBusy = true; idleSince = 0; }
    else if (sawBusy) {
      if (!idleSince) idleSince = Date.now();
      else if (Date.now() - idleSince >= RUN_ENDED_EMPTY_MS) {
        throw new AgentSilentError(
          `The run ended with no reply (${Math.round((Date.now() - startTime) / 1000)}s in): the chat stopped running and no assistant message or UI appeared.`,
        );
      }
    }
    // v2 (AUTORECORDER §2c): one `waiting` line while no reply is on screen ~7 s after the send. A long
    // voice gate here means the `sent` line covered the wait already: then no `waiting` mark.
    if (await v2WaitingTick(startTime)) continue; // `waiting` ~7 s after the send, optional `waiting#2` ~30 s later
    // Waiting for the first token: the hand is not frozen either.
    await idleDrift(page);
    await sleep(300);
  }

  // Step 2: Stream completion detection — poll until text length stabilizes
  if (hasStarted) {
    console.log(`   🌊 AI agent is streaming response tokens...`);
    let previousText = '';
    let previousSignature = '';
    let stableCount = 0;
    let stableSince = Date.now();
    let settled = false;
    let polls = 0;
    const streamStart = Date.now();
    let runGaveUp = false;

    while (Date.now() - streamStart < streamTimeoutMs) {
      // A reader's hand is not still for twenty seconds. Every second or so,
      // a small drift — biased downward, following the text as it arrives.
      // Idle stream, so a long or short wait never shifts the take's other moves.
      ++polls;
      await idleDrift(page, 4);
      // v2: a long stream (a tool building its UI, 60-75 s on OGUI pages) gets its waiting lines too.
      if (Date.now() - streamStart > 15000) await v2WaitingTick(startTime);
      // The compared value is the reply text plus what else the turn renders: the number of
      // assistant messages, generative-UI surfaces and frames, and how much they show. A reply
      // whose text sat still while a tool built its UI ("Building quicksort visualiser...",
      // LANGGRAPH-react-36-OpenGenerativeUI, 2026-11-09) used to count as finished and the clip
      // ended on the spinner. `busy` is the chat saying the run is still going.
      const snap = await page
        .evaluate(({ sel, surfaceSel }) => {
          const msgs = document.querySelectorAll(sel);
          let text = '';
          for (let i = msgs.length - 1; i >= 0; i--) {
            const t = (msgs[i].textContent || '').trim();
            if (t) { text = `${msgs.length}:${t}`; break; }
          }
          const surfaces = Array.from(document.querySelectorAll(surfaceSel));
          const surfaceText = surfaces.reduce((n, el) => n + ((el as HTMLElement).innerText || '').length, 0);
          const frames = document.querySelectorAll('iframe').length;
          // Inline callbacks only: a named helper here becomes __name(...) under tsx and throws in the page.
          const busy =
            !!document.querySelector('[data-copilot-running="true"]') ||
            Array.from(
              document.querySelectorAll('[data-testid="copilot-loading-cursor"], [aria-busy="true"], [role="progressbar"]'),
            ).some((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
            });
          return { text, ui: `${surfaces.length}/${surfaceText}/${frames}`, busy };
        }, { sel: messageSelector, surfaceSel: SURFACE_SELECTOR })
        .catch(() => ({ text: '', ui: '', busy: false }));
      const currentText = snap.text;
      const signature = `${snap.ui}|${currentText}`;

      // The count is part of the compared value, so a new message arriving
      // restarts the stability window instead of looking like "no change".
      // A card-only reply has no text; its surface/frame signature is what must hold still.
      const hasContent = currentText.length > 0 || /^[1-9]|\/[1-9]/.test(snap.ui);
      if (hasContent && signature === previousSignature) {
        stableCount++;
        // Stable for 4 consecutive checks (1.6s) and the chat no longer running: finished. A run
        // flag that never clears (seen on broken agents) is not waited out forever: after
        // BUSY_GRACE_MS of nothing changing the reply counts as finished anyway.
        // A page that raised runQuietMs (a slow tool-calling agent whose tool rows don't change
        // the text, ANTIGRAVITY-react-01-Quickstart 2026-12-14: cut at 20 s still busy) gets that grace too.
        if (stableCount >= 4 && (!snap.busy || Date.now() - stableSince >= Math.max(BUSY_GRACE_MS, quietMs))) {
          observed.chars = currentText.length;
          settled = true;
          logStep('reply-finished', { chars: currentText.length });
          await checkExpectUi(page, 'reply');
          console.log(
            `   ✅ AI agent response completed (${currentText.length} characters${snap.busy ? ', run flag still set' : ''}).`,
          );
          break;
        }
      } else {
        stableCount = 0;
        stableSince = Date.now();
        previousSignature = signature;
        previousText = currentText;
      }
      // The run is over and the screen has not changed for quietMs (a busy flag that never clears,
      // a text-less turn): stop waiting. Not marked settled: the reply checkpoint judges what shows.
      const ended = endedSince(page, startTime - 5000);
      if (ended && Date.now() - Math.max(stableSince, ended.at) >= quietMs) {
        logStep(ended.kind === 'error' ? `run-error: ${(ended.message ?? 'run failed').slice(0, 160)}` : 'run-finished-nothing-rendered');
        observed.chars = currentText.length;
        runGaveUp = true;
        break;
      }
      await sleep(400);
    }

    // The cap ran out with text still changing. That used to fall through
    // silently and count as complete; now the caller is told.
    if (!settled && runGaveUp) {
      console.warn(`   ⚠️ The agent run ended and the screen stayed still for ${Math.round(quietMs / 1000)}s; the take continues.`);
    } else if (!settled) {
      logStep('reply-still-streaming');
      observed.streamTimedOut = true;
      observed.chars = previousText.length;
      console.warn(
        `   ⚠️ Reply was still streaming after ${Math.round(streamTimeoutMs / 1000)}s; the take continues with it possibly unfinished.`,
      );
    }
  } else {
    // An agent that never answers is the failure this suite exists to catch.
    // Warning here and continuing is what let broken pages report [PASS].
    throw new AgentSilentError(
      `Agent never produced a response within ${Math.round(startTimeoutMs / 1000)}s -- no assistant message ever ` +
        'received content. Check the backend and the browser console output above.',
    );
  }

  await markResult(page, false);

  // Step 3: Glide cursor smoothly to the finished response message
  const assistantLocator = page.locator(messageSelector).last();

  if (demoFocusLeads()) {
    // Look B, page with `demoFocus`: the result hold below starts on that area, then goes to the reply.
  } else if (await assistantLocator.isVisible({ timeout: 3000 }).catch(() => false)) {
    const abBox = await assistantLocator.boundingBox();
    if (abBox) {
      console.log(
        `   🎯 Focusing cursor on response at (${Math.round(abBox.x)}, ${Math.round(abBox.y)})`,
      );
      await humanGlide(
        page,
        abBox.x + Math.min(abBox.width / 2, 220),
        abBox.y + Math.min(abBox.height / 2, 60),
        20,
      );
    }
  } else {
    await humanGlide(page, 960, 500, 20);
  }

  // Step 4: Reading pause after response completes
  // v2: no fixed reading pause, only the `result` line's hold (the next segment's gate covers the rest).
  const readMs = isFlowV2() ? Math.max(800, voiceHoldMs('result')) : postWaitMs;
  console.log(`   📖 Reading completed response (pausing ${readMs / 1000}s)...`);
  if (isLookB()) await demoHoldMotion(page, Date.now() + readMs); // look B: reading along the reply, not a still hand
  else await pause(readMs, 0.2);
  return observed;
}

/** Default chat input across the CopilotKit prebuilt surfaces. */
const DEFAULT_INPUT_SELECTOR = SELECTORS.chatInput;

/** Default submit control; falls back to the Enter key when absent. */
const DEFAULT_SUBMIT_SELECTOR = SELECTORS.chatSubmit;

export interface SendPromptOptions {
  /** Override when a page hand-rolls its own input (headless UI, programmatic control). */
  inputSelector?: string;
  /** Override when submitting means clicking something other than a send button. */
  submitSelector?: string;
  /** Select-all + delete before typing, for inputs that arrive pre-populated. */
  clearFirst?: boolean;
  /** How long to wait for the input to appear. */
  timeoutMs?: number;
  /** Override when the page renders messages through a custom slot. */
  messageSelector?: string;
  /** Whether submitting is expected to clear the input field (defaults to true). */
  expectInputToEmpty?: boolean;
}

/**
 * Types a prompt into a demo page's chat input and submits it, the way a person
 * would -- glide, click, key-by-key typing, then the send button.
 *
 * Extracted because twelve action handlers had carried their own near-identical
 * copy of this, and only one of them had the swallowed-submit retry. Everything
 * routed through here now gets it.
 *
 * @returns The assistant message count observed *before* submitting. Pass it to
 *   waitForAgentResponseCompletion so multi-turn pages do not mistake the
 *   previous turn's reply for this one's.
 */
export async function sendPrompt(
  page: Page,
  text: string,
  options: SendPromptOptions = {},
): Promise<number> {
  const prompt = typedPrompt(text); // simple, lowercase (core/prompt-style.ts)
  const {
    inputSelector = DEFAULT_INPUT_SELECTOR,
    submitSelector = DEFAULT_SUBMIT_SELECTOR,
    clearFirst = false,
    timeoutMs = 15000,
    messageSelector = DEFAULT_ASSISTANT_MESSAGE_SELECTOR,
    expectInputToEmpty = true,
  } = options;

  const inputLocator = page.locator(inputSelector).first();
  await inputLocator.waitFor({ state: 'visible', timeout: timeoutMs });
  await sleep(300);

  const initialMsgCount = await getAssistantMessageCount(page, messageSelector);

  const inputBox = await inputLocator.boundingBox();
  if (inputBox) {
    await humanGlide(page, inputBox.x + 80, inputBox.y + inputBox.height / 2, 18);
    await humanClick(page, { log: false });
  } else {
    await inputLocator.click();
  }
  await sleep(200);

  if (clearFirst) {
    await inputLocator.fill('').catch(async () => {
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Backspace');
    });
  }

  const submitBtn = page.locator(submitSelector).first();

  // Type, submit, and confirm it actually went -- up to three attempts.
  //
  // In dev the demo route compiles on first request, so the chat can paint and
  // accept keystrokes seconds before React hydrates. Typing into that window
  // fills the textarea natively, hydration then resets it to React's empty
  // state, and the Enter that follows submits nothing. The recording looked
  // perfect and the page failed 30s later with "agent never responded".
  //
  // So: wait for the composer to prove it is live (v2 keeps the send button
  // disabled until its state holds the text), then verify the box emptied.
  let sent = false;
  for (let attempt = 1; attempt <= 3 && !sent; attempt++) {
    if (attempt > 1) {
      console.log(`   ↻ Prompt did not submit -- retyping (attempt ${attempt}/3)...`);
      // fill('') clears the control itself. Ctrl+A / Backspace used to do
      // this, and on a page whose composer had lost focus Ctrl+A selected
      // the whole document -- a white highlight sweeping the sidebar, on
      // camera, in the middle of a take.
      await inputLocator.click();
      await inputLocator.fill('').catch(() => {});
    }

    // A person's rhythm on the first attempt. A retry is the recorder
    // recovering from a swallowed submit, and is typed quickly rather than
    // performed a second time.
    if (attempt === 1) {
      // Sometimes one slip, corrected at once (planTypo: ~1 in 3 prompts, seeded).
      const typo = planTypo(prompt);
      await humanType(page, prompt, {
        // slower, like a person (owner, 2026-11-09); v2: human pace but not slow (owner, 2026-12-07)
        charDelayMs: isFlowV2() ? 75 : 95,
        typo,
        onTypo: () => typo && logAction('typo', inputSelector, 'ok', { at: typo.index, wrong: typo.wrong, right: prompt[typo.index] }),
      });
    } else {
      await page.keyboard.type(prompt, { delay: 12 });
    }
    logAction('type', inputSelector, 'ok', { text: prompt, attempt });
    await pause(300);

    // What is sent must be the prompt exactly. If the correction went wrong
    // (or anything else changed the text), clear it and type it again plainly.
    {
      const val = await inputLocator.inputValue().catch(() => null);
      if (val !== null && val.trim() && val !== prompt) {
        console.warn(`   ⚠️ Composer holds "${val.slice(0, 60)}", not the prompt: retyping without slips.`);
        await inputLocator.fill('').catch(() => {});
        await page.keyboard.type(prompt, { delay: 12 });
        await sleep(200);
      }
    }

    // React owns the value once hydrated; if it wiped what we typed, put it back.
    const typedVal = await inputLocator.inputValue().catch(() => prompt);
    if (!typedVal.trim() && prompt) {
      await inputLocator.fill(prompt);
      await sleep(250);
    }

    // A send button that is still disabled means React has not caught up.
    const enabled = await submitBtn
      .isEnabled({ timeout: 4000 })
      .catch(() => false);
    if (!enabled) {
      const stillVisible = await submitBtn.isVisible().catch(() => false);
      if (stillVisible) {
        await page
          .waitForFunction(
            (sel) => {
              try {
                const b = document.querySelector(sel) as HTMLButtonElement | null;
                return !!b && !b.disabled;
              } catch {
                return true;
              }
            },
            submitSelector,
            { timeout: 5000 },
          )
          .catch(() => {});
      }
    }

    if (await submitBtn.isEnabled({ timeout: 1500 }).catch(() => false)) {
      const btnBox = await submitBtn.boundingBox();
      if (btnBox) {
        await humanGlide(page, btnBox.x + btnBox.width / 2, btnBox.y + btnBox.height / 2, 16);
        await humanClick(page, { log: false });
      } else {
        await submitBtn.click();
      }
    } else {
      await page.keyboard.press('Enter');
    }

    if (!expectInputToEmpty) {
      sent = true;
      break;
    }

    // Submitting clears the composer. Anything left in it was swallowed.
    const composerEmptied = () =>
      page
        .waitForFunction(
          (sel) => {
            try {
              const el = document.querySelector(sel) as
                | (HTMLElement & { value?: string })
                | null;
              if (!el) return true;
              const v = el.value ?? el.textContent ?? '';
              return v.trim().length === 0;
            } catch {
              return true;
            }
          },
          inputSelector,
          { timeout: 3500 },
        )
        .then(() => true)
        .catch(() => false);

    sent = await composerEmptied();

    // One keyboard fallback before giving up on this attempt -- a click that
    // landed a pixel off is far likelier than a genuinely dead composer.
    if (!sent) {
      await page.keyboard.press('Enter');
      sent = await composerEmptied();
    }
  }

  logAction('submit', submitSelector, sent ? 'ok' : 'composer still holds the text after three attempts');
  if (sent) {
    logStep('prompt-sent', { text: prompt.slice(0, 120) });
    await voiceGate('sent');
    mark('sent');
  }
  if (!sent) {
    throw new Error(
      'Prompt never submitted -- the composer still holds the text after three ' +
        'attempts. Check selectors.config.ts (chatInput / chatSubmit) against this page.',
    );
  }

  return initialMsgCount;
}

/**
 * Prompts declared for a page, in order. Falls back to the single `prompt`
 * field for pages that only send one.
 */
export function promptsFor(config: PageRecordConfig): string[] {
  return config.prompts?.length ? config.prompts : [config.prompt];
}

/**
 * Rests the cursor on an element the page rendered: centre of its box, with a
 * beat after. Returns false, without moving, when nothing matches -- the
 * caller decides whether that is a finding.
 */
export async function glideToElement(
  page: Page,
  selector: string,
  opts: { timeoutMs?: number; beatMs?: number; offset?: { x: number; y: number }; last?: boolean; label?: string } = {},
): Promise<boolean> {
  const all = page.locator(selector);
  const el = opts.last ? all.last() : all.first();
  if (!(await el.isVisible({ timeout: opts.timeoutMs ?? 4000 }).catch(() => false))) return false;
  const box = await el.boundingBox();
  if (!box) return false;
  const x = opts.offset ? box.x + opts.offset.x : box.x + Math.min(box.width / 2, 250);
  const y = opts.offset ? box.y + opts.offset.y : box.y + box.height / 2;
  if (opts.label) console.log(`   🎯 ${opts.label} at (${Math.round(box.x)}, ${Math.round(box.y)})`);
  await humanGlide(page, x, y, 22);
  await beat(opts.beatMs ?? 1500);
  return true;
}

async function glideAlong(page: Page, targets: DemoGlideTarget[]): Promise<void> {
  for (const t of targets) {
    if (typeof t === 'string') {
      await glideToElement(page, t);
    } else if ('selector' in t) {
      await glideToElement(page, t.selector, { beatMs: t.beatMs, offset: t.offset });
    } else {
      await humanGlide(page, t.x, t.y, 22);
      await beat(t.beatMs ?? 1500);
    }
  }
}

async function runCheck(page: Page, check: DemoCheck, ctx: ActionContext): Promise<void> {
  const all = page.locator(check.selector);
  const el = check.last ? all.last() : all.first();
  const timeout = check.timeoutMs ?? 2000;
  const visible = await el.isVisible({ timeout }).catch(() => false);
  let pass: boolean;
  let text = '';
  let found = 0;
  const wanted = check.contains === undefined ? [] : Array.isArray(check.contains) ? check.contains : [check.contains];
  if (check.absent) {
    pass = !visible;
  } else if (check.enabled !== undefined) {
    const enabled = await el.isEnabled({ timeout: 1000 }).catch(() => false);
    pass = enabled === check.enabled;
  } else if (wanted.length > 0) {
    text = (await el.innerText().catch(() => '')).trim();
    const lower = text.toLowerCase();
    found = wanted.filter((w) => lower.includes(w.toLowerCase())).length;
    pass = found === wanted.length;
  } else {
    pass = visible;
  }
  if (pass) {
    if (check.ok) console.log(`   ✅ ${check.ok}`);
    return;
  }
  const message = check.message
    .replace('{found}', String(found))
    .replace('{total}', String(wanted.length))
    .replace('{text}', text ? JSON.stringify(text.slice(0, 80)) : '(empty)');
  if (check.severity === 'fail') ctx.fail(message);
  else ctx.warn(message);
}

/**
 * The take most pages need: prompt, watch the reply, rest the cursor on what
 * rendered, judge it. Everything page-specific comes from `config.demo`; a
 * page with no `demo` block is a plain chat turn.
 */
export const runStandardAction: PageActionHandler = async (
  page: Page,
  config: PageRecordConfig,
  _rootPath,
  ctx,
) => {
  const demo = config.demo ?? {};
  console.log(`   🔍 Detecting demo page & chat component rendering...`);

  if (demo.before?.length) await glideAlong(page, demo.before);
  if (demo.alert) await installAlertOverlay(page);

  const initialMsgCount = await sendPrompt(page, config.prompt, { timeoutMs: demo.sendTimeoutMs ?? 15000 });

  if (demo.alert) {
    const shown = await dismissAlertOverlay(page);
    if (shown) console.log(`   Browser alert captured and dismissed.`);
    else ctx.warn(demo.alert.missing);
  }

  let rendered = true;
  if (demo.render) {
    const all = page.locator(demo.render.selector);
    const el = demo.render.last ? all.last() : all.first();
    rendered = await el
      .waitFor({ state: 'visible', timeout: demo.render.timeoutMs ?? 20000 })
      .then(() => true)
      .catch(() => false);
    void checkpoint('render', `rendered: ${demo.render.selector}`, () => rendered && probeText(el));
    if (rendered) {
      await glideToElement(page, demo.render.selector, { last: demo.render.last, beatMs: demo.render.beatMs ?? 2000, label: 'Rendered' });
    } else if (demo.render.required) {
      ctx.fail(demo.render.required);
    }
  }

  let sinceMsgCount = initialMsgCount;
  if (demo.click && rendered) {
    const btn = page.locator(demo.click.selector).first();
    const box = (await btn.isVisible({ timeout: 4000 }).catch(() => false)) ? await btn.boundingBox() : null;
    if (box) {
      await humanGlide(page, box.x + box.width / 2, box.y + box.height / 2, 20);
      await sleep(600);
      // Counted before the click: a fast reply (Antigravity Vue governed-actions, 2026-12-09, run
      // over 0.7 s after the click) landed inside the beat below, was counted as "before", and the
      // wait then reported nothing rendered with the reply on screen.
      sinceMsgCount = Math.max(sinceMsgCount, await getAssistantMessageCount(page));
      await humanClick(page);
      logAction('click', demo.click.selector);
      console.log(`   ✓ Clicked ${demo.click.selector}`);
      await beat(demo.click.beatMs ?? 800);
    } else {
      ctx.fail(demo.click.missing);
    }
  }

  if (demo.glideTo?.length) await glideAlong(page, demo.glideTo);

  const reply = await waitForAgentResponseCompletion(
    page,
    config.waitAfterPromptMs ?? 4000,
    sinceMsgCount,
    DEFAULT_ASSISTANT_MESSAGE_SELECTOR,
    // Per-page runQuietMs must reach the wait too (it fell back to the project default, 2026-12-14).
    { startTimeoutMs: ctx.timeouts.replyStartMs, streamTimeoutMs: ctx.timeouts.replyStreamMs, quietMs: ctx.timeouts.runQuietMs },
  ).catch((e) => {
    // A page whose render step already failed has its defect; the silence is a consequence, not a second one.
    if (!rendered && demo.render?.required) return { startedAfterMs: 0, chars: 0, streamTimedOut: false };
    throw e;
  });
  void checkpoint('reply', 'agent reply rendered', () => probeText(page.locator(DEFAULT_ASSISTANT_MESSAGE_SELECTOR).last()));
  if (reply.streamTimedOut) {
    ctx.warn(`Reply still streaming after ${Math.round(ctx.timeouts.replyStreamMs / 1000)}s; the clip may end mid-answer.`);
  }

  for (const check of demo.checks ?? []) await runCheck(page, check, ctx);
};
