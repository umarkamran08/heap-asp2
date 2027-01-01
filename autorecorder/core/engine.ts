import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright';
import * as repoActions from '../actions';
import { spawnSync } from 'node:child_process';
import { checkpoint, endTimeline, keyframe, logEvent, mark, onMark, saveTimeline, setTimelinePage, startTimeline, timelineCheckpoints, timelineEvents, timelineMarks, timelineNow } from './timeline';
import { selectionsFor } from './code-tags';
import { checkExpectUi, setExpectUi, startUiLog } from './ui-log';
import { diagnoseError } from './diagnostics';
import { PROJECT } from '../config/project.config';
import { SELECTORS } from '../config/selectors.config';
import { castDuration, compressCast, writeCast, type Cast } from './cli/cast';
import {
  ServiceStartError,
  startService,
  type RunningService,
} from './cli/service';
import { generateTerminalHtml } from './cli/terminal';
import { breakingErrors, captureConsole, type ConsoleEntry } from './console-capture';
import {
  buildFailureEvidence,
  snapshotLogOffsets,
  writeFailureLog,
  type LogSource,
} from './failure-evidence';
import { gitBashTitle, pickLogs, pickShell, runFailureTerminal } from './failure-terminal';
import { SERVER_ERROR_PATTERN, findServerTerminal, serversForPage, streamServerTerminal, terminalStart } from './server-terminal';
import { encodeClipH264, h264Enabled, trimClipHead, trimClipTail } from './trim-head';
import { generateIdeHtml, type IdeTabConfig } from './ide/generator';
import { closeNotepad, openNotepad, typeInNotepad } from './overlays/notepad';
import { humanizeNote } from './overlays/note-style';
import { loadFindings, type CoveredPage, type Findings } from './findings';
import { loadVoicePlan, voiceEndS, voiceGate, voiceHasLine, voiceHoldMs, voiceTail } from './voice';
import { isFast, setFast } from './fast';
import { runState, startRunWatch } from './run-watch';
import { firstCursorMoveS, getGlobalCursorPos, humanClick, humanGlide, humanScrollDown, resetIdle, restCursorSomewhere, sleep, smoothWheelBurst } from './overlays/cursor';
import { between, jitter, pause, seedTake } from './overlays/human';
import { carryCursorToNextPage, clickTaskbarApp, ensureOverlays, IDE_ROUTE_PATH, installOverlayInitScript, TERMINAL_ROUTE_PATH } from './overlays/taskbar';
import { timeoutsFor } from './timeouts';
import { showDocsDemo } from './docs-demo';
import { docEvidenceFor, dragSelect, highlightDocEvidence, highlightDocEvidenceV2, selectDocTitle, travelTo, type DocEvidenceItem } from './doc-evidence';
import { showAlsoPages, showDocsAfterDemo } from './also-pages';
import { armBeforeNotepad, beforeNotepad, beforeNotepadRan, isFlowV2, setFindingFlow, setV2TailCut, SERVER_ERROR_MARK, v2TailCut, setFindingShape, setV2LoadError, isV2BuildLoadError } from './finding-flow';
import { type ActionContext, type PageRecordConfig, type RecorderTimeouts } from './types';
import { isLookB, setLook } from './look';
import { emulatorDemo, prepareEmulatorWindow, showEmulatorWindow } from './overlays/emulator-window';
import { clickFrameTab, frameShown, installLookB } from './overlays/look-b';
import { demoHoldMotion, holdWithMotion, pointAtDemoFocus, pointAtResult, setDemoFocus } from './overlays/hold-motion';
import { waitForPageReady } from './page-ready';
import { idleDrift } from './overlays/cursor';
import { copilotkitLines, frontendDirFor, frontendLogLines, siblingTabs, treeExtras } from './ide/look-b';
import { type IdeLookB } from './ide/generator';

/** Optional repo hook: readies the demo off camera while the doc and IDE play (React Native: cold-starts the app on the page). */
const prepareDemo = (repoActions as unknown as { prepareDemo?: (config: PageRecordConfig, root: string) => Promise<void> }).prepareDemo;

/**
 * Smoothly and visibly scrolls the simulated VS Code .code-viewport down to the target startLine.
 *
 * `viewIdx` targets one specific tab's viewport by id. A selector list such as
 * `.editor-body-view:not([style*="display: none"]) .code-viewport, .code-viewport`
 * does NOT work here: querySelector resolves a selector list in document order,
 * not list order, so it returns tab 0's (hidden) viewport whenever a later tab
 * is active -- which silently scrolled the wrong pane on every extra tab.
 */
async function humanScrollCodeViewport(
  page: Page,
  startLine: number,
  viewIdx: number,
): Promise<void> {
  if (startLine <= 14) {
    await sleep(150);
    return;
  }

  // Calculate target scrollTop: each line is 22px in height (look B's editor: measured)
  // Center the highlighted range in the editor pane
  const rowPx = isLookB()
    ? ((await page.locator(`#ide-view-${viewIdx} .code-line`).first().boundingBox().catch(() => null))?.height ?? 22)
    : 22;
  const targetScrollTop = Math.max(0, (startLine - 8) * rowPx);

  await page.evaluate(async ({ targetY, idx }) => {
    const viewport = document.querySelector(
      `#ide-view-${idx} .code-viewport`,
    ) as HTMLElement | null;
    if (!viewport) return;

    const startY = viewport.scrollTop;
    const distance = targetY - startY;
    if (Math.abs(distance) < 15) return;

    const steps = 16;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      // Smooth cubic ease-in-out
      const progress =
        t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      viewport.scrollTop = startY + distance * progress;
      await new Promise((r) => setTimeout(r, 20));
    }
  }, { targetY: targetScrollTop, idx: viewIdx });

  await sleep(200);
}

/** Current scroll offset of the doc page's scroller (or the window). */
async function waitForDocSettled(page: Page, timeoutMs: number): Promise<boolean> {
  return page
    .evaluate(async (timeout) => {
      // (No named inner functions here: tsx adds a __name helper the page doesn't have.)
      const sel = 'main, article, #fd-spacious-layout, #nd-docs-layout';
      const started = Date.now();
      let last = -1, stableSince = Date.now();
      while (Date.now() - started < timeout) {
        await new Promise((r) => setTimeout(r, 200));
        let now = document.documentElement.scrollHeight;
        for (const e of Array.from(document.querySelectorAll(sel))) now = Math.max(now, (e as HTMLElement).scrollHeight);
        if (now !== last) { last = now; stableSince = Date.now(); }
        else if (Date.now() - stableSince >= 1000 && document.readyState !== 'loading') return true;
      }
      return false;
    }, timeoutMs)
    .catch(() => false);
}

async function docScrollTop(page: Page): Promise<number> {
  return page
    .evaluate(() => {
      const el = (window as any).__autorecordScroller as HTMLElement | null;
      return el ? el.scrollTop : window.scrollY;
    })
    .catch(() => 0);
}

/**
 * Scrolls the doc page back up so its first real code block sits in the upper
 * half of the viewport, and returns that block's on-screen box. Uses the same
 * scroller `humanScrollDown` resolved, smoothly, so it reads as the reader
 * going back for the code. Null when the page has no code block.
 */
export async function scrollDocCodeBlockIntoView(
  page: Page,
  opts: { scroll?: boolean } = {},
): Promise<{ x: number; y: number; width: number; height: number } | null> {
  const doScroll = opts.scroll !== false;
  const found = await page
    .evaluate(({ sel, doScroll }) => {
      const scroller = ((window as any).__autorecordScroller as HTMLElement | null) ?? null;
      const pres = Array.from(document.querySelectorAll(sel)).filter((el) => {
        const r = el.getBoundingClientRect();
        return r.height > 60 && r.width > 200;
      });
      const pre = pres[0] as HTMLElement | undefined;
      if (!pre) return false;
      const r = pre.getBoundingClientRect();
      const wanted = 160; // where the block's top should land
      if (doScroll && scroller) scroller.scrollTo({ top: scroller.scrollTop + r.top - wanted, behavior: 'smooth' });
      else if (doScroll) window.scrollTo({ top: window.scrollY + r.top - wanted, behavior: 'smooth' });
      (window as any).__autorecordDocCode = pre;
      // The match is often the block's wrapper (title bar, "Copy" button): select inside its <pre>.
      const code = (pre.tagName === 'PRE' ? pre : pre.querySelector('pre')) ?? pre;
      document.querySelectorAll('[data-autorecord-doc-code]').forEach((e) => e.removeAttribute('data-autorecord-doc-code'));
      code.setAttribute('data-autorecord-doc-code', '');
      return true;
    }, { sel: SELECTORS.docCodeBlock, doScroll })
    .catch(() => false);
  if (!found) return null;
  if (doScroll) await sleep(900);
  return page
    .evaluate(() => {
      const pre = (window as any).__autorecordDocCode as HTMLElement | null;
      if (!pre) return null;
      const r = pre.getBoundingClientRect();
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    })
    .catch(() => null);
}

/**
 * Selects a doc-page code block the way a reader does: press just before its
 * first glyph, drag to the end of the last line on screen (at most 12 lines),
 * release. The span is found from the block's own text nodes, not by hit-testing
 * under the cursor -- the block's title bar and "Copy" button sat under the old
 * press point (Agent Spec Catalogs, 2026-12-04) -- and the drag is the same real
 * mouse drag as the evidence highlight (`dragSelect` in doc-evidence.ts), so the
 * browser's selection grows line by line under the cursor. If no span is found
 * the cursor rests on the block for a moment and a warning names the page.
 */
export async function dragSelectDocCode(
  page: Page,
  box: { x: number; y: number; width: number; height: number },
): Promise<void> {
  const target = page.locator('[data-autorecord-doc-code]').first();
  // Plain loops only: tsx's `__name` helper does not exist inside the page.
  const text = await target
    .evaluate((el) => {
      const inset = (window as any).__arTopInset || 0; // look B: the window frame's height, else 0
      const limit = Math.min(window.innerHeight - (inset ? 60 : 40), 1010);
      const box = el.getBoundingClientRect();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      let full = '';
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        nodes.push(n as Text);
        full += (n as Text).data;
      }
      const lines = full.split('\n');
      const picked: string[] = [];
      let pos = 0;
      let kept = 0; // lines in `picked` up to the last one that fits
      for (let li = 0; li < lines.length && kept < 12; li++) {
        const line = lines[li];
        const trimmed = line.replace(/\s+$/, '');
        const lineStart = pos;
        pos += line.length + 1;
        if (!trimmed.trim()) {
          if (picked.length) picked.push(line);
          continue;
        }
        // On-screen box of the line's last glyph.
        const at = lineStart + trimmed.length - 1;
        let acc = 0;
        let rect: DOMRect | null = null;
        for (const node of nodes) {
          if (at < acc + node.data.length) {
            const r = document.createRange();
            r.setStart(node, at - acc);
            r.setEnd(node, at - acc + 1);
            rect = r.getBoundingClientRect();
            break;
          }
          acc += node.data.length;
        }
        if (!rect || rect.height === 0) {
          if (!picked.length) continue;
          break;
        }
        if (rect.top < 70 + inset) {
          if (!picked.length) continue; // under the sticky header: start lower
          break;
        }
        if (rect.bottom > limit || rect.bottom > box.bottom) break;
        picked.push(line);
        // Lines that run past the block's visible width are kept inside the span, never at its end.
        if (rect.right < box.right - 4) kept = picked.length;
      }
      return picked.slice(0, kept).join('\n').trim();
    })
    .catch(() => '');
  if (text && (await dragSelect(page, target, text))) return;
  // Nothing selectable found: a short look at the block, no gesture.
  console.warn(`   ⚠️ No selectable code found in the doc block on ${page.url()}; hovering instead.`);
  await humanGlide(page, box.x + Math.min(box.width * 0.3, 220) + between(-10, 10), box.y + Math.min(box.height / 2, 90) + between(-8, 8));
  await sleep(between(500, 900));
}

/**
 * A short fade as a simulated window comes up.
 *
 * The Notepad already opens with one; the IDE and the terminal appeared in a
 * single frame, which is how a navigation looks and not how an app switch
 * does. 180ms is under a real window animation and over one frame.
 */
function withWindowFade(html: string): string {
  const style =
    '<style>@keyframes __arWinIn{from{opacity:0;transform:scale(.992)}to{opacity:1;transform:none}}' +
    'body{animation:__arWinIn .18s ease-out both}</style>';
  return html.includes('</head>') ? html.replace('</head>', `${style}</head>`) : style + html;
}

/**
 * Virtual path the simulated IDE is served from, on the frontend's own origin.
 * Intercepted by Playwright and fulfilled from memory -- it never reaches Next.js.
 */
// IDE_ROUTE_PATH: imported from overlays/taskbar (the first-frame overlay script reads it too).

/** Same trick for the terminal window: served from memory, never from Next.js. */
// TERMINAL_ROUTE_PATH: imported from overlays/taskbar.

/** One terminal segment of a CLI video. */
export interface CliRecordSegment {
  /** The captured session to replay. Compress it before passing it in. */
  cast: Cast;
  /** Terminal title-bar text. Defaults to the cast's own title. */
  title?: string;
}

/** What `recordCliFlow` needs: captured sessions and where they came from. */
export interface CliRecordRequest {
  /** Flow id, for logs. */
  id: string;
  /** Human title, for logs. */
  name: string;
  /** Video filename stem, without extension. */
  filename: string;
  /**
   * Sessions to replay, in order, in one terminal window.
   *
   * More than one so a single video can carry a whole set — four package
   * managers installing the same project belong in one clip, not four, because
   * the point of the matrix is the comparison between them.
   */
  segments: CliRecordSegment[];
  /** Doc page to open before the terminal, when the flow names one. */
  docUrl?: string;

  /**
   * Folder under `videos/` to write into.
   *
   * CLI clips keep to their own: they are a different kind of artifact from the
   * per-doc-page recordings, and mixing them makes the directory useless for
   * finding either.
   */
  subdir?: string;

  /**
   * Source files shown in the simulated IDE before the terminal.
   *
   * For a finding, this is where "installed versus declared" lives — the
   * resolved versions next to the manifest that declared them, and the line
   * that actually breaks. A terminal error on its own says something failed;
   * these say what it was running against.
   */
  ideTabs?: IdeTabConfig[];

  /** Seconds to dwell on each IDE tab. */
  ideDwellMs?: number;

  /**
   * A written explanation, typed into Notepad at the end of the take.
   *
   * The clip has to survive being watched by someone who was not here. A
   * terminal error explains what happened; this explains why it happened and
   * what it means, in the recording rather than in a separate document that
   * will drift away from it.
   */
  notepad?: { filename: string; body: string; charDelayMs?: number };
}

/**
 * The saved video's real length (ffprobe), so no mark lands past its end; undefined when ffprobe is
 * missing or the container has no duration. Best effort, bounded.
 */
function videoDurationS(file: string): number | undefined {
  try {
    const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], {
      encoding: 'utf-8',
      timeout: 15000,
    });
    const d = Number.parseFloat(String(r.stdout ?? '').trim());
    return Number.isFinite(d) && d > 0 ? d : undefined;
  } catch {
    return undefined;
  }
}

/** Thrown to leave a docOnly take early; not an error. */
class DocOnlyDone extends Error {}

/** Result of one page recording, with hard failures separated from cosmetic notes. */
export interface RecordResult {
  success: boolean;
  filename: string;
  error?: string;
  warnings: string[];
  /** Browser console errors seen during the take, deduplicated. */
  consoleErrors?: string[];
}

/** One checkpoint as the probe reports it. */
export interface ProbeCheck {
  label: string;
  expect: string;
  observed: string | null;
  ok: boolean;
}

/** What a fast (probe) run of one page found; written to videos/probe/<id>/result.json. */
export interface ProbeOutcome {
  id: string;
  ok: boolean;
  secs: number;
  checks: ProbeCheck[];
  reply: string;
  errorsOnScreen: string[];
  consoleErrors: string[];
  failedRequests: string[];
  /** Why the run failed: action fail(), a thrown step, an app error or a failed checkpoint. */
  error?: string;
  warnings: string[];
  /** The run stopped at the first failed checkpoint instead of finishing the action. */
  endedEarly?: boolean;
  /** Agent runs seen on the network (core/run-watch.ts): count, still active, last error. */
  run?: { seen: boolean; active: boolean; lastError?: string };
  /** UI timeline: `ui` events ({t, ui, text}), see core/ui-log.ts. */
  ui?: Record<string, unknown>[];
  /** Steps, missed steps and clicks ({t, kind, label | target}). */
  steps?: Record<string, unknown>[];
}

export interface EngineOptions {
  /** Probe mode: demo step only, no video, no human pacing (see probePage). */
  fast?: boolean;
  /** Fast mode only: show the browser (takes are always headed). */
  headed?: boolean;
  /** Fast mode only: cap on the page action in seconds (default 300). */
  actionCapS?: number;
}

const PROBE_ERROR_TEXT = /error|failed|unable to|not found|exception|cannot|could not|invalid input/i;
const PROBE_NOISE = /analytics|posthog|segment|sentry|favicon/i;

/**
 * One line per distinct console error, for the result and the summary.
 *
 * A React error boundary logs the same failure a dozen times over; twelve
 * copies in the summary read as noise rather than as the finding.
 */
function distinctErrors(entries: ConsoleEntry[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const e of entries) {
    if (e.level !== 'error' || seen.has(e.text)) continue;
    seen.add(e.text);
    out.push(e.source ? `${e.text} (${e.source})` : e.text);
  }
  return out;
}

/**
 * QA-RULES section 1: close Next.js's dev "N Issues" pill with its own close button, the way a
 * person would, when it is already up as the demo loads. Pages without Next (Vite) have no pill:
 * nothing happens. Real crashes still show the error overlay.
 * Before the close, what the pill lists goes to the take's events (`next-issue`, one per issue), so
 * checks and review judge those errors like any other. The collapsed pill holds only its count; the
 * issue texts are the browser errors Next collects (console errors, uncaught errors), read from the
 * take's console capture (`captured`), never by opening the overlay on camera.
 */
async function dismissNextIssues(page: Page, captured?: readonly ConsoleEntry[]): Promise<void> {
  const btn = page.locator('nextjs-portal [data-issues-collapse]').first();
  if (!(await btn.isVisible().catch(() => false))) {
    await sleep(800); // the pill animates in just after hydration
    if (!(await btn.isVisible().catch(() => false))) return;
  }
  const pill = ((await page.locator('nextjs-portal [data-issues-open]').first().textContent({ timeout: 1000 }).catch(() => '')) ?? '')
    .replace(/\s+/g, ' ').trim();
  const seen = new Set<string>();
  for (const e of captured ?? []) {
    if (e.level !== 'error' || e.source === 'network' || seen.has(e.text)) continue;
    seen.add(e.text);
    logEvent('next-issue', { pill, text: e.text, ...(e.source ? { source: e.source } : {}) });
  }
  if (!seen.size) logEvent('next-issue', { pill, text: '(no browser error captured before the pill was closed)' });
  // The pill slides up into place: a box read mid-animation sits ~45 px low, and the click then
  // lands on the taskbar below it. Wait until two reads agree, and re-aim if it moved during the glide.
  const settled = async () => {
    let prev = await btn.boundingBox().catch(() => null);
    for (let i = 0; i < 12 && prev; i++) {
      await sleep(250);
      const cur = await btn.boundingBox().catch(() => null);
      if (cur && Math.abs(cur.x - prev.x) < 1 && Math.abs(cur.y - prev.y) < 1) return cur;
      prev = cur;
    }
    return prev;
  };
  let box = await settled();
  if (!box) return;
  await humanGlide(page, box.x + box.width / 2, box.y + box.height / 2);
  const again = await settled();
  if (!again) return;
  if (Math.abs(again.y - box.y) > 2 || Math.abs(again.x - box.x) > 2) {
    box = again;
    await humanGlide(page, box.x + box.width / 2, box.y + box.height / 2);
  }
  await humanClick(page);
  await sleep(between(250, 500));
}

/**
 * Colour scheme the app under test is filmed in. The stage is dark (`colorScheme: 'dark'`,
 * `--force-dark-mode`) for the docs site and the simulated windows, but a demo app that follows
 * `prefers-color-scheme` then turns its page background near-black: create-next-app's globals.css
 * sets `--background: #0a0a0a` in dark mode while CopilotChat stays light and only as tall as its
 * content. The clip showed a white strip at the top and ~80% black below for the whole demo
 * (LANGGRAPH-react-13-Components, ANTIGRAVITY-react-08/09, LANGGRAPH-react-29, 2026-11-09). It
 * looked like a partial paint but was the app's own dark-mode page under a light chat.
 * A reader opening the app with default OS settings sees it light, and `probe` (no colorScheme)
 * already sees it light, so the demo origin is filmed light. `QA_DEMO_COLOR_SCHEME=dark|light|keep`
 * overrides (keep = leave the stage scheme alone).
 */
const DEMO_COLOR_SCHEME = ((): 'light' | 'dark' | 'keep' => {
  const v = (process.env.QA_DEMO_COLOR_SCHEME ?? 'light').toLowerCase();
  return v === 'dark' || v === 'keep' ? v : 'light';
})();

/**
 * Switches the emulated colour scheme as the main frame navigates: the demo origin gets
 * DEMO_COLOR_SCHEME, everything else (docs site, the simulated IDE / terminal routes served on the
 * demo origin) gets the stage's dark. Set on the navigation *request*, before the new document
 * paints, so no frame is drawn in the wrong scheme.
 */
function followDemoColorScheme(page: Page, demoUrl: string): void {
  if (DEMO_COLOR_SCHEME === 'keep') return;
  let origin = '';
  try {
    origin = new URL(demoUrl).origin;
  } catch {
    return;
  }
  let current: 'light' | 'dark' = 'dark';
  const schemeFor = (url: string): 'light' | 'dark' | null => {
    try {
      const u = new URL(url);
      if (u.protocol === 'about:' || u.protocol === 'data:') return null;
      return u.origin === origin && !u.pathname.startsWith('/__autorecord') ? (DEMO_COLOR_SCHEME as 'light' | 'dark') : 'dark';
    } catch {
      return null;
    }
  };
  const apply = async (url: string): Promise<void> => {
    const want = schemeFor(url);
    if (!want || want === current || page.isClosed()) return;
    current = want;
    await page.emulateMedia({ colorScheme: want }).catch(() => {});
  };
  page.on('request', (req) => {
    if (!req.isNavigationRequest() || req.frame() !== page.mainFrame()) return;
    void apply(req.url());
  });
}

export class RecordingEngine {
  private readonly videosDir: string;
  private readonly rootDir: string;
  private readonly tempVideoDir: string;
  /**
   * One Chromium for the whole run. Every take used to launch and tear down
   * its own browser, which cost about five seconds per page off camera; the
   * context (and with it the video) is still fresh per take, so the clips are
   * unchanged. `shutdown()` closes it once the suite is done.
   */
  private browser?: Browser;
  /** A page with `fakeMicWav` gets its own Chromium (fake mic flags); closed after that take. */
  private micBrowser?: Browser;

  private readonly opts: EngineOptions;

  constructor(rootDir: string, opts: EngineOptions = {}) {
    this.rootDir = rootDir;
    this.opts = opts;
    if (opts.fast) setFast(true);
    this.videosDir = join(rootDir, 'autorecorder', 'videos');
    this.tempVideoDir = join(this.videosDir, '.temp_chunks');
    if (!existsSync(this.videosDir)) {
      mkdirSync(this.videosDir, { recursive: true });
    }
    if (!existsSync(this.tempVideoDir)) {
      mkdirSync(this.tempVideoDir, { recursive: true });
    }
  }

  /** Chromium launch args + context permissions that feed `fakeMicWav` as the microphone. */
  private micSetup(fakeMicWav?: string): { args: string[]; permissions: string[] } {
    if (!fakeMicWav) return { args: [], permissions: [] };
    const wav = isAbsolute(fakeMicWav) ? fakeMicWav : join(this.rootDir, 'autorecorder', fakeMicWav);
    if (!existsSync(wav)) throw new Error(`fakeMicWav not found: ${wav}`);
    return {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-audio-capture=${wav.split('\\').join('/')}`,
      ],
      permissions: ['microphone'],
    };
  }

  /** The shared browser, or a dedicated fake-mic one for a `fakeMicWav` page. */
  private async browserFor(launchArgs: string[], headless: boolean, fakeMicWav?: string): Promise<Browser> {
    await this.closeMicBrowser();
    if (fakeMicWav) {
      this.micBrowser = await chromium.launch({ headless, args: [...launchArgs, ...this.micSetup(fakeMicWav).args] });
      return this.micBrowser;
    }
    if (!this.browser || !this.browser.isConnected()) {
      this.browser = await chromium.launch({ headless, args: launchArgs });
    }
    return this.browser;
  }

  private async closeMicBrowser(): Promise<void> {
    const b = this.micBrowser;
    this.micBrowser = undefined;
    if (b) await b.close().catch(() => {});
  }

  /**
   * Launches the browser and opens a video-recording page.
   *
   * Shared by page recordings and CLI recordings so both produce video with
   * identical launch flags, viewport and colour scheme — a terminal clip that
   * differed in any of those would cut against the rest of the suite.
   */
  private async openStage(warmUrl?: string, docStorage?: Record<string, string>, fakeMicWav?: string, lookB?: { demoOrigin: string; docOnly?: boolean }): Promise<{
    browser: Browser;
    context: BrowserContext;
    page: Page;
  }> {
    const browser = await this.browserFor(
      ['--start-maximized', '--force-dark-mode', '--background-color=#1e1e1e'],
      false,
      fakeMicWav,
    );

    const context = await browser.newContext({
      ...(fakeMicWav ? { permissions: this.micSetup(fakeMicWav).permissions } : {}),
      viewport: { width: 1920, height: 1080 },
      colorScheme: 'dark',
      recordVideo: {
        dir: this.tempVideoDir,
        size: { width: 1920, height: 1080 },
      },
    });

    // Taskbar and cursor on the first frame of every navigation (no pop-in after load).
    await installOverlayInitScript(context);
    // Look B (core/look.ts): its own second init script (window frame, taskbar style); none otherwise.
    if (lookB) await installLookB(context, lookB);

    // A page's `docStorage` (e.g. the docs site's persisted framework tab) is in place before the
    // first script of every page runs, warm-up included.
    if (docStorage && Object.keys(docStorage).length) {
      await context.addInitScript((entries: Record<string, string>) => {
        try {
          for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
        } catch {}
      }, docStorage);
    }

    // Playwright starts recording the moment a page is created, so however long
    // the first navigation takes is dead footage at the head of every video.
    // Warming the doc URL in a throwaway page of the same context primes DNS,
    // TLS and the HTTP cache, which measured 1717ms -> 843ms on the real page.
    if (warmUrl) {
      const warmup = await context.newPage();
      await warmup
        .goto(warmUrl, { waitUntil: 'domcontentloaded', timeout: 20000 })
        .catch(() => {});
      const warmupVideo = warmup.video();
      await warmup.close().catch(() => {});
      await warmupVideo?.delete().catch(() => {});
    }

    const page = await context.newPage();
    startTimeline(page); // the video starts with this page; logs console/network/navigation too

    // about:blank computes to rgba(0,0,0,0) and paints pure black regardless of
    // --background-color, so the residual lead-in reads as a black screen.
    // Paint it VS Code grey instead, so the head of the video looks deliberate.
    await page
      .evaluate(() => {
        document.documentElement.style.background = '#1e1e1e';
        if (document.body) document.body.style.background = '#1e1e1e';
      })
      .catch(() => {});

    return { browser, context, page };
  }

  /**
   * Saves the recorded video and tears the browser down.
   *
   * Returns the filename actually written, which is what the summary reports.
   */
  private async closeStage(
    browser: Browser,
    context: BrowserContext,
    page: Page,
    baseFilename: string,
    announceSuccess: boolean,
    subdir?: string,
  ): Promise<string> {
    const video = page.video();
    // Last frame and outstanding probes while the page can still answer them. Logging only.
    await endTimeline().catch(() => {});
    await page.close().catch(() => {});
    await context.close().catch(() => {});

    let savedFilename = '';
    if (video) {
      savedFilename = `${baseFilename}.webm`;
      // CLI recordings land in their own folder: they are a different kind of
      // artifact from the per-doc-page clips, and mixing them makes a directory
      // listing useless for finding either.
      const targetDir = subdir ? join(this.videosDir, subdir) : this.videosDir;
      mkdirSync(targetDir, { recursive: true });
      const finalWebm = join(targetDir, savedFilename);
      try {
        if (existsSync(finalWebm)) unlinkSync(finalWebm);
        await video.saveAs(finalWebm);
        saveTimeline(finalWebm.replace(/[.]webm$/, '.timeline.json'), baseFilename, videoDurationS(finalWebm));
        // v2 level 2: stop the clip where the closing line's hold ended (AUTORECORDER §2c).
        const tailCut = v2TailCut();
        if (tailCut) trimClipTail(finalWebm, tailCut);
        // Cut the still doc page at the head (starts ~1 s before the first cursor move). Runs before
        // anything reads the timeline (CI fit/mix, checks, review packets): every t shifts with it.
        trimClipHead(finalWebm, firstCursorMoveS());
        await video.delete().catch(() => {});
        if (announceSuccess) {
          console.log(`\n🎥 [RECORDING SUCCESSFUL]: ${finalWebm}\n`);
        }
      } catch (err) {
        console.warn(`Video save note: ${err}`);
      }
    }

    // The browser stays up for the next take; see `shutdown()`.
    void browser;

    // Playwright's raw chunk lands here before saveAs moves it out. Nothing
    // should survive the run; left alone it accumulated one stray .webm per
    // recording, gitignored and invisible.
    try {
      rmSync(this.tempVideoDir, { recursive: true, force: true });
    } catch {}

    return savedFilename;
  }

  /**
   * Selects lines `from..to` of IDE view `idx` the way a person does: cursor
   * to the start of the first line, press, drag down the lines, release. The
   * highlight follows the cursor line by line (window.selectIdeLines in the
   * IDE template). Returns the milliseconds it took, so the caller can take
   * them out of the dwell that follows. Falls back to painting the range at
   * once if the lines cannot be found, so a take never loses its highlight.
   */
  private async dragSelectSnippet(page: Page, idx: number, from: number, to: number): Promise<number> {
    const started = Date.now();
    const rowBox = async (n: number) => {
      const row = page.locator(`#ide-view-${idx} .code-line[data-line="${n}"] .line-content`);
      return (await row.isVisible({ timeout: 1500 }).catch(() => false)) ? row.boundingBox() : null;
    };
    const first = await rowBox(from);
    const lastVisible = await rowBox(to);
    const paint = (upTo: number) =>
      page.evaluate(`window.selectIdeLines && window.selectIdeLines(${idx}, ${from}, ${upTo})`).catch(() => {});

    if (!first) {
      await paint(to);
      await humanGlide(page, 520, 360, 18);
      return Date.now() - started;
    }

    // Press a few px before the first glyph of the first line.
    await humanGlide(page, first.x - (2 + between(0, 4)), first.y + first.height / 2);
    await sleep(between(60, 140));
    if (!isLookB()) await page.evaluate(`(function(){var c=document.getElementById('playwright-virtual-mouse');if(c)c.style.transform='translate(-4px, -2px) scale(0.9)';})()`).catch(() => {});
    await paint(from);

    // Drag down: one visual step per line, faster on long ranges, a little
    // uneven like a hand on a mouse. Whole selection bounded at ~1.2s.
    const lines = Math.max(1, to - from);
    const stepMs = Math.min(22, Math.max(7, 550 / lines));
    let bottom = lastVisible ? lastVisible.y + lastVisible.height / 2 : first.y + lines * first.height;
    // Look B's editor shows fewer lines: the hand stays inside it and the code scrolls under a long drag.
    const vpSel = `#ide-view-${idx} .code-viewport`;
    const vp = isLookB() ? await page.locator(vpSel).boundingBox().catch(() => null) : null;
    if (vp) bottom = Math.min(bottom, vp.y + vp.height - 20);
    for (let n = from + 1; n <= to; n++) {
      const t = (n - from) / lines;
      const y = first.y + first.height / 2 + (bottom - first.y - first.height / 2) * t;
      const x = first.x + 6 + Math.min(240, (n - from) * 9) + between(-3, 3);
      await page.evaluate(`(function(){var c=document.getElementById('playwright-virtual-mouse');if(c){c.style.left='${x.toFixed(1)}px';c.style.top='${y.toFixed(1)}px';}})()`).catch(() => {});
      await paint(n);
      if (vp) await page.evaluate(`(function(){var v=document.querySelector('${vpSel}'),r=v&&v.querySelector('.code-line[data-line="${n}"]');if(!r)return;var d=r.getBoundingClientRect().bottom-v.getBoundingClientRect().bottom+12;if(d>0)v.scrollTop+=d;})()`).catch(() => {});
      await sleep(jitter(stepMs, 0.35));
    }
    // Sometimes one line too far, then back up onto the last one.
    if (between(0, 1) < 0.25 && (await rowBox(to + 1))) {
      const yo = bottom + first.height;
      await page.evaluate(`(function(){var c=document.getElementById('playwright-virtual-mouse');if(c){c.style.top='${yo.toFixed(1)}px';}})()`).catch(() => {});
      await paint(to + 1);
      await sleep(between(140, 260));
      await page.evaluate(`(function(){var c=document.getElementById('playwright-virtual-mouse');if(c){c.style.top='${bottom.toFixed(1)}px';}})()`).catch(() => {});
      await paint(to);
    }

    // Release, and leave the cursor resting on the selection.
    await sleep(between(50, 110));
    if (!isLookB()) await page.evaluate(`(function(){var c=document.getElementById('playwright-virtual-mouse');if(c)c.style.transform='translate(-4px, -2px) scale(1)';})()`).catch(() => {});
    return Date.now() - started;
  }

  /** Closes the shared browser. Call once, after the last take. */
  async shutdown(): Promise<void> {
    const browser = this.browser;
    this.browser = undefined;
    if (browser) await browser.close().catch(() => {});
    await this.closeMicBrowser();
  }

  /**
   * Step 1 of every take: the doc page, read at human pace, then a taskbar
   * click to whatever comes next.
   *
   * Shared by page and CLI recordings. It used to be written out twice, and the
   * two copies had already drifted apart (different scroll depths, one with the
   * code-block glide and one without).
   *
   * @returns null on success, else a note for `warnings`. The doc site is
   *   external and not the thing under test, so a bad fetch degrades the intro
   *   rather than invalidating the recording.
   */
  private async showDocPage(
    page: Page,
    docUrl: string,
    /** null: no window follows (a docs-only clip): no taskbar click, the hand stays where it is. */
    nextApp: 'vscode' | 'chrome' | 'terminal' | null,
    timeouts: RecorderTimeouts,
    evidence: DocEvidenceItem[] = [],
    navigateNext?: () => Promise<unknown>,
    /** v2: runs after the page's own evidence, before the switch (the covered pages, AUTORECORDER §2a). */
    afterEvidence?: () => Promise<void>,
  ): Promise<string | null> {
    // A spot near (cx, cy), never the same pixel twice: +-60-120 px on each axis.
    const near = (cx: number, cy: number): [number, number] => [
      cx + (between(0, 1) < 0.5 ? -1 : 1) * between(60, 120),
      cy + (between(0, 1) < 0.5 ? -1 : 1) * between(60, 120),
    ];
    const leave = async (): Promise<void> => {
      if (!nextApp) return sleep(500); // a beat on the last highlight; the clip ends (or the next docs page opens) from here
      console.log(`   🖱️ Switching to ${nextApp} via Windows 11 Taskbar...`);
      await clickTaskbarApp(page, nextApp, navigateNext);
    };
    console.log(`\n📖 Step 1: Navigating to Official Doc (${docUrl})...`);
    try {
      await carryCursorToNextPage(page);
      await page.goto(docUrl, { waitUntil: 'domcontentloaded', timeout: timeouts.docNavMs });

      // Fast check for doc header / content readiness
      await page
        .waitForSelector(SELECTORS.docContentReady, { state: 'visible', timeout: 5000 })
        .catch(() => {});

      // Overlays go on immediately so the taskbar is present from the first
      // frame. They survive hydration on their own now -- ensureOverlays
      // installs a MutationObserver that re-attaches them if React deletes
      // them while reconciling <html>.
      await ensureOverlays(page, 'chrome');

      // Scrolling is the part that must wait: a hydration remount snaps the
      // page back to the top mid-scroll. Start the wait now and let the intro
      // play over it rather than stalling on a frozen frame.
      // The docs site no longer remounts <html> on hydration, so the old probe never fired and
      // every take sat 15 s on a still cursor (2026-11-20). Wait instead until the page height
      // stops changing (settled ~1 s), capped at 6 s.
      const hydration = waitForDocSettled(page, 6000);

      // Crisp pause so viewer registers the doc title, then glide straight into reading
      {
        const [rx, ry] = near(960, 380);
        await humanGlide(page, rx, ry);
      }

      // v2: the doc line covers the settle; the first evidence line starts when it ends, not after a full 6 s wait.
      if (isLookB()) await selectDocTitle(page, evidence[0]); // look B: the title under the doc line, then on to the spot
      else if (isFlowV2()) await Promise.race([hydration, sleep(Math.max(800, voiceHoldMs('doc')))]);
      else if (!(await hydration)) {
        console.warn(`   ⚠️ Doc page height still changing after 6s; scrolling anyway.`);
      }

      // The docs' own live demo, when the page has one: used once before reading on (AUTORECORDER §2d).
      // Between the `doc` line and the next gated mark, so the voice follows. Never throws.
      await showDocsDemo(page);

      // v2 finding flow (AUTORECORDER §2c): no whole-page skim. Each evidence line starts first, then
      // the hand travels straight to its spot; with no evidence (level 2), straight to the first code block.
      if (isFlowV2()) {
        if (evidence.length) {
          await highlightDocEvidenceV2(page, evidence, undefined, isLookB() && !!afterEvidence);
        } else if (await scrollDocCodeBlockIntoView(page, { scroll: false })) {
          await travelTo(page, page.locator('[data-autorecord-doc-code]').first());
          const box = await scrollDocCodeBlockIntoView(page, { scroll: false });
          if (box) await dragSelectDocCode(page, box);
          await pause(500);
        }
        if (afterEvidence) await afterEvidence();
        await leave();
        return null;
      }

      // Skim the whole page to the bottom in wheel bursts, so the clip shows
      // all of the doc, then come back up to its first code block.
      console.log(`   Skimming the doc page to the bottom...`);
      await humanScrollDown(page, 20000, 1800, { toBottom: true });
      // A late hydration remount resets the scroller to the top. If that
      // happened under the skim, do it once more now that the page is settled.
      if ((await docScrollTop(page)) < 200) {
        console.log(`   Page snapped back to the top (late hydration); skimming again...`);
        await pause(400);
        await humanScrollDown(page, 20000, 1800, { toBottom: true });
      }
      await pause(300);
      // Error clips: the evidence highlight is the doc selection; a generic snippet drag first
      // reads as a stray selection of the wrong block (review 2026-11-17).
      const codeBox = evidence.length ? null : await scrollDocCodeBlockIntoView(page);
      if (codeBox) {
        // Select the snippet on the doc page with the cursor -- the same
        // gesture the IDE step makes on the project file a moment later, so
        // the two read as "this code, in our file".
        await dragSelectDocCode(page, codeBox);
      } else {
        const [rx, ry] = near(650, 450);
        await humanGlide(page, rx, ry);
      }
      // A beat on the selected snippet before switching apps.
      await pause(500);

      // Error clips: the faulty doc text, drag-selected and held, one
      // `evidence` mark each. No evidence (✅ pages) -> nothing. Never throws.
      await highlightDocEvidence(page, evidence);

      await leave();
      return null;
    } catch (e) {
      const note = `Doc page (${docUrl}): ${diagnoseError(e, 'doc-page')}`;
      console.warn(`⚠️ Doc navigation notice -- ${note}`);
      await sleep(600);
      return note;
    }
  }

  /**
   * Step 2: the simulated IDE, one tab per file, each scrolled to and rested on
   * its highlighted range.
   *
   * Served from `origin` via an intercepted route and navigated to, rather
   * than document.write()-ed into the doc page. document.write leaves the
   * document's URL as the doc URL, so the doc page is only ever one renderer
   * hiccup away from resurfacing -- and because the IDE HTML wipes the doc's
   * <link> tags, when it does come back it comes back unstyled. A real
   * navigation destroys that document outright. It also makes the IDE -> demo
   * hop a SAME-ORIGIN navigation, so there is no cross-origin process swap. The
   * response is fulfilled from memory, and the IDE paints #1e1e1e -- matching
   * the browser's --background-color launch arg, so there is no white flash.
   *
   * Throws on failure: the IDE view is generated from local files, so a
   * failure here is a real defect in this repo, never a flaky-network excuse.
   */
  /**
   * Every page clip shows the installed versions (owner, 2026-11-24): append a
   * VERSIONS.md tab (scrolled, never selected, no mark) unless the page already
   * lists one. Found by walking up from each tab's folder to the repo root, so
   * frontend/, my-copilot-app/ and the RN root copy all resolve. Missing (local
   * runs before CI writes it) -> skipped with a log line.
   *
   * VERSIONS.md is always the LAST tab and scroll-only (2026-12-04): a page config that lists it
   * as `ideFile` or among `extraTabs` (several quickstarts did) is reordered here, so the IDE
   * opens on the page's own code -- the file the `ide` voice line ("this is my app, the doc's
   * code copied in") describes -- never on the harness's version table.
   */
  private withVersionsTab(tabs: IdeTabConfig[]): IdeTabConfig[] {
    const isVersions = (t: IdeTabConfig) => basename(t.filePath.split('\\').join('/')) === 'VERSIONS.md';
    // Look B (core/look.ts): the repo's real frontend package.json instead of VERSIONS.md, its
    // `@copilotkit/*` dependency lines drag-selected under the same `versions` mark. No such file: VERSIONS.md.
    if (isLookB()) {
      const fe = frontendDirFor(this.rootDir, tabs[0].filePath);
      const rel = fe ? `${fe}/package.json` : null;
      const span = rel ? copilotkitLines(readFileSync(join(this.rootDir, rel), 'utf-8')) : null;
      if (rel && span) {
        const code = tabs.filter((t) => !isVersions(t) && t.filePath.split('\\').join('/') !== rel);
        if (code.length) {
          console.log(`   📋 Look B: ${rel} as the versions tab (lines ${span.from}-${span.to}).`);
          return [...code, { filePath: rel, startLine: span.from, endLine: span.to, versions: true }];
        }
      }
      console.log('   ℹ️  Look B: no frontend package.json with @copilotkit dependencies, VERSIONS.md as usual.');
    }
    const listed = tabs.filter(isVersions);
    if (listed.length) {
      const code = tabs.filter((t) => !isVersions(t));
      // A page with no other file keeps its one tab (nothing else to open on).
      if (!code.length) return tabs;
      // v2 (AUTORECORDER §2c): VERSIONS.md is the page's main IDE file: it stays the opened tab and its
      // `versions` line plays right after `ide` (heap-ntg2 quickstart: moved last, it cost a ~7 s wait
      // over the other tabs before the switch).
      if (isFlowV2() && isVersions(tabs[0])) {
        console.log(`   📋 v2: ${tabs[0].filePath} is the main IDE file, kept as the opened tab.`);
        return [{ ...tabs[0], scrollOnly: true }, ...code];
      }
      if (tabs.findIndex(isVersions) < code.length) {
        console.log(`   📋 Moving ${listed[0].filePath} after the page's code tabs (never the opened tab).`);
      }
      return [...code, { ...listed[0], scrollOnly: true }];
    }
    const seen = new Set<string>();
    for (const t of tabs) {
      let dir = dirname(t.filePath.split('\\').join('/'));
      for (;;) {
        const rel = dir === '.' || dir === '' ? 'VERSIONS.md' : `${dir}/VERSIONS.md`;
        if (!seen.has(rel)) {
          seen.add(rel);
          const full = join(this.rootDir, rel);
          if (existsSync(full)) {
            const n = readFileSync(full, 'utf-8').split(/\r?\n/).length;
            console.log(`   📋 Adding ${rel} tab (installed versions).`);
            return [...tabs, { filePath: rel, startLine: 1, endLine: Math.max(1, Math.min(n, 20)), scrollOnly: true }];
          }
        }
        if (dir === '.' || dir === '' || dir === '/') break;
        dir = dirname(dir);
      }
    }
    console.log('   ℹ️  No VERSIONS.md found (written in CI), versions tab skipped.');
    if (voiceHasLine('versions')) console.warn("   ⚠️ the script has a 'versions' line but no VERSIONS.md was found: that line is dropped");
    return tabs;
  }

  /**
   * Builds the IDE window and registers its in-memory route, so the switch
   * into it can start the moment the taskbar tile is clicked (building it
   * after the click -- highlighting every file -- was most of a 2.8 s switch).
   */
  private async prepareIde(page: Page, tabs: IdeTabConfig[], origin: string, look?: IdeLookB): Promise<string> {
    const [first, ...extra] = tabs;
    const ideHtml = await generateIdeHtml(
      this.rootDir,
      first.filePath,
      first.startLine,
      first.endLine,
      extra,
      0,
      ...(look ? [look] : []),
    );
    const ideUrl = new URL(IDE_ROUTE_PATH, origin).toString();
    await page.route(ideUrl, (route) =>
      route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: withWindowFade(ideHtml) }),
    );
    return ideUrl;
  }

  /**
   * Look B: what the busier IDE shows, all from the repo: the terminal panel's prompt and the frontend's
   * own start command (package.json `dev` script), this run's frontend log lines that pass the whitelist
   * (ide/look-b.ts frontendLogLines; none qualify -> prompt and command only), real sibling files as
   * extra open tabs (4-6 tabs in all), and more of the real explorer tree.
   */
  private lookBIde(config: PageRecordConfig, tabs: IdeTabConfig[]): IdeLookB {
    const fe = frontendDirFor(this.rootDir, config.ideFile);
    let command = '';
    if (fe) {
      try {
        const pkg = JSON.parse(readFileSync(join(this.rootDir, fe, 'package.json'), 'utf-8'));
        if (pkg?.scripts?.dev) command = 'npm run dev';
      } catch {}
    }
    let port = '';
    try {
      port = new URL(config.demoUrl).port;
    } catch {}
    const prompt = `PS C:\\dev\\${basename(this.rootDir)}${fe ? '\\' + fe.split('/').join('\\') : ''}>`;
    const taken = tabs.map((t) => t.filePath);
    const room = Math.max(0, 6 - tabs.length);
    return {
      panel: config.ideTerminal ? { prompt, command, lines: command ? frontendLogLines(this.rootDir, port) : [] } : undefined,
      openTabs: siblingTabs(this.rootDir, fe, taken).slice(0, Math.min(room, Math.max(1, 5 - tabs.length))),
      tree: treeExtras(this.rootDir, fe),
    };
  }

  /**
   * Quickstart and finding pages: a short look at the terminal the app runs in, between the IDE and the
   * demo (AUTORECORDER §1). One window over VS Code, a tab per server (`serversForPage`), each from its own
   * prompt and typed command on; the hand clicks the last tab (the agent server). Nothing to show = no
   * window, and it never fails or annotates a take. Returns whether the window was shown.
   */
  private async showRunningServers(page: Page, config: PageRecordConfig, ideTabs: IdeTabConfig[], logs: LogSource[]): Promise<boolean> {
    let shown = false;
    try {
      const sources = ideTabs.map((t) => {
        try {
          return readFileSync(join(this.rootDir, t.filePath), 'utf-8');
        } catch {
          return '';
        }
      });
      const servers = serversForPage(logs, config.demoUrl, sources);
      if (!servers.length) return false;
      // The IDE's lines are about the IDE: they end before the terminal covers it.
      await sleep(Math.max(voiceHoldMs('ide'), voiceHoldMs('added'), voiceHoldMs('versions')));
      await Promise.race([
        (async () => {
          console.log(`\n🖥️  Step 2b: the servers in their terminal: ${servers.map((x) => x.name).join(' | ')}`);
          const url = await this.openTerminalWindow(page, {
            cast: {
              header: { version: 2, width: servers[0].cols, height: servers[0].rows, timestamp: Math.floor(Date.now() / 1000), title: servers[0].name },
              events: [],
            },
            title: servers[0].name,
            tabs: servers.map((x) => x.name),
            live: true,
            viaTaskbar: true,
            origin: config.demoUrl,
          });
          shown = true;
          mark('terminal', `servers: ${servers.map((x) => x.name).join(' | ')}`.slice(0, 160));
          await page.evaluate('window.__termHide(true)');
          await page.evaluate(`window.__termSize(${servers[0].cols}, ${servers[0].rows})`);
          for (const [i, x] of servers.entries()) {
            await page.evaluate(`window.__termWrite(${JSON.stringify(terminalStart(x))}, ${i}).then(function () { window.__termTop(${i}); })`);
          }
          await page.evaluate('window.__termHide(false)');
          await sleep(between(1700, 2100));
          const last = servers.length - 1;
          const tab = last > 0 ? await page.locator(`#term-tab-${last}`).boundingBox().catch(() => null) : null;
          if (tab) {
            await humanGlide(page, tab.x + tab.width * 0.4, tab.y + tab.height / 2);
            await humanClick(page, { hoverMs: [60, 120] });
            await sleep(between(1600, 2000));
          }
          await Promise.race([page.unroute(url).catch(() => {}), sleep(1500)]);
        })(),
        sleep(45_000).then(() => {
          throw new Error('did not finish in 45s');
        }),
      ]);
    } catch (e) {
      console.warn(`   🖥️  Servers' terminal not shown: ${e instanceof Error ? e.message.split('\n')[0] : e}`);
    }
    return shown;
  }

  private async showIde(
    page: Page,
    tabs: IdeTabConfig[],
    origin: string,
    opts: { dwellMs: number; clickTabs: boolean; preparedUrl?: string; alreadyOpen?: boolean },
  ): Promise<void> {
    const ideUrl = opts.preparedUrl ?? (await this.prepareIde(page, tabs, origin));
    if (!opts.alreadyOpen) {
      await carryCursorToNextPage(page);
      await page.goto(ideUrl, { waitUntil: 'commit', timeout: 20000 });
    }
    await page.waitForSelector('#ide-view-0', { state: 'attached', timeout: 15000 });
    // Line positions depend on the embedded code font: measure only once it is in.
    await page.evaluate(() => (document as any).fonts?.ready).catch(() => {});
    await ensureOverlays(page, 'vscode');
    await sleep(150);

    const isVersionsTab = (t: IdeTabConfig) => t.versions === true || basename(t.filePath.split('\\').join('/')) === 'VERSIONS.md';
    for (let idx = 0; idx < tabs.length; idx++) {
      // The installed-versions tab gets its own `versions` mark when the script voices it
      // (owner, 2026-12-03: "these are the versions" as the file opens); otherwise no mark.
      const versionsTab = isVersionsTab(tabs[idx]) && voiceHasLine('versions');
      if (idx > 0 && isVersionsTab(tabs[idx])) {
        // Never switch to VERSIONS.md while the `ide` line ("this is my app, the doc's code
        // copied in") is still being spoken: the page's code stays on screen until it ends
        // (2026-12-04: tabs flashed by in ~2 s and VERSIONS.md sat under the whole line).
        if (isLookB() && versionsTab) await holdWithMotion(page, Date.now() + voiceHoldMs('ide')); // the hand on the selected code
        if (versionsTab) await voiceGate('versions');
        // v2: the versions file opens under the tail of the `ide` line (its last ~4 s: switch, scroll,
        // a short look and the taskbar click all happen while it is still spoken), not after it.
        else await sleep(isFlowV2() ? Math.max(0, voiceHoldMs('ide') - 4000) : voiceHoldMs('ide'));
      }
      if (idx > 0) {
        console.log(`   🖱️ Switching tab to ${basename(tabs[idx].filePath)} in VS Code...`);
        const tabLocator = page.locator(`#ide-tab-${idx}`);
        const tBox = opts.clickTabs && (await tabLocator.isVisible().catch(() => false))
          ? await tabLocator.boundingBox()
          : null;
        if (tBox) {
          await humanGlide(page, tBox.x + tBox.width / 2, tBox.y + tBox.height / 2, 18);
          await humanClick(page);
        } else {
          await page.evaluate(`window.switchIdeTab && window.switchIdeTab(${idx})`);
        }
        await sleep(idx > 0 && !opts.clickTabs ? 500 : 300);
      }

      // Code the doc never gives (owner, 2026-11-25): every `ADDED:`-tagged block of the file, plus
      // legacy `addedText` lines, each drag-selected under its own `added` mark and held until that
      // mark's voice line has finished. `CHANGED:` / `HARNESS` lines are never selected.
      const full = join(this.rootDir, tabs[idx].filePath);
      const lines = tabs[idx].scrollOnly || !existsSync(full) ? [] : readFileSync(full, 'utf-8').split(/\r?\n/);
      const { blocks, missing } = selectionsFor(lines, tabs[idx].addedText);
      for (const bad of missing) console.warn(`   ⚠️  addedText not found in ${tabs[idx].filePath}: ${bad}`);
      // A plain scroll for the doc's own code when the tab has added blocks (only they are selected)
      // or when the range is (nearly) the whole file: a whole-file drag read as select-all.
      const span = tabs[idx].endLine - tabs[idx].startLine + 1;
      const wholeFile = lines.length > 12 && span >= 0.9 * lines.length;
      const plain = Boolean(tabs[idx].scrollOnly) || blocks.length > 0 || wholeFile;

      if (versionsTab) {
        await voiceGate('versions'); // no-op when already gated before the switch above
        mark('versions');
      }

      // Scroll, then select the snippet by hand -- scoped to the active tab.
      await humanScrollCodeViewport(page, tabs[idx].startLine, idx);
      const dragMs = plain ? 0 : await this.dragSelectSnippet(page, idx, tabs[idx].startLine, tabs[idx].endLine);
      // The drag is time spent looking at the code, so it comes out of the
      // dwell rather than on top of it; the take stays the same length.
      const dwell = versionsTab
        ? Math.max(isFlowV2() ? 1000 : 1500, opts.dwellMs, voiceHoldMs('versions', isFlowV2()))
        : tabs[idx].scrollOnly ? (isFlowV2() ? 1200 : Math.max(1500, opts.dwellMs)) : plain ? Math.max(1100, opts.dwellMs) : Math.max(400, opts.dwellMs - dragMs);
      // Look B: the versions selection is held with the hand pointing at it (overlays/hold-motion.ts).
      if (isLookB() && versionsTab) await holdWithMotion(page, Date.now() + dwell);
      else await pause(dwell);

      for (const b of blocks) {
        // An ADDED block is selected only when the clip's script voices this `added#N` (a file shared
        // by several pages carries other pages' blocks); legacy addedText lines always are.
        const n = timelineMarks().filter((m) => m.label === 'added').length + 1;
        if (!b.legacy && !voiceHasLine(`added#${n}`)) {
          console.log(`   ↪️  ${basename(tabs[idx].filePath)}:${b.from} ADDED block not voiced (no added#${n} line): scrolled past`);
          await humanScrollCodeViewport(page, b.from, idx);
          await pause(900);
          continue;
        }
        await humanScrollCodeViewport(page, b.from, idx);
        await voiceGate('added');
        mark('added', `${basename(tabs[idx].filePath)}: ${b.text.slice(0, 100)}`);
        await this.dragSelectSnippet(page, idx, b.from, b.to);
        // v2: hold for the `added` line itself; its `+` lines play while the walk goes on to the next tabs.
        const addedHold = Math.max(Math.round(between(1800, 2400)), voiceHoldMs('added', isFlowV2()));
        if (isLookB()) await holdWithMotion(page, Date.now() + addedHold);
        else await sleep(addedHold);
      }

      // Several code tabs share what is left of the `ide` line, so the first one does not flash
      // past while the line describes it. The last code tab before VERSIONS.md holds the rest
      // (gated above); the last tab of all keeps the old timing (the next step's gate covers it).
      const next = tabs[idx + 1];
      if (next && !isVersionsTab(tabs[idx]) && !isVersionsTab(next)) {
        const codeLeft = tabs.slice(idx + 1).filter((t) => !isVersionsTab(t)).length;
        await sleep(Math.round(voiceHoldMs('ide') / (codeLeft + 1)));
      }
    }

    // Bounded, because unbounded it can hang the whole run. `unroute` waits for
    // in-flight handlers of the route it removes, and after some doc pages one
    // never settles: seen 4/4 on the Learning page, whose Loom embed is the one
    // thing it has that the others don't. The IDE window is finished with by
    // now either way, and a leftover handler on a URL nothing else requests is
    // harmless.
    await Promise.race([page.unroute(ideUrl).catch(() => {}), sleep(3000)]);
  }

  /**
   * Navigates to a terminal window and plays a cast through to the end.
   *
   * The frontend does not have to be running: the page is served by
   * intercepting a URL on the frontend's origin and fulfilling it from memory,
   * exactly as the simulated IDE is, so nothing reaches the network.
   *
   * Replay is driven inside the page rather than by writing bytes over CDP,
   * which would put a round trip between every character.
   */
  private async playCastInTerminal(
    page: Page,
    opts: { cast: Cast; title?: string; origin?: string },
  ): Promise<void> {
    const terminalUrl = await this.openTerminalWindow(page, opts);

    await page.evaluate(`window.__startCastReplay && window.__startCastReplay()`);

    // The replay's own duration plus slack. A cast that plays for four minutes
    // needs a wait longer than four minutes, so this cannot be a constant.
    const replayTimeoutMs = castDuration(opts.cast) * 1000 + 60_000;
    await page.waitForFunction(`window.__castReplayDone === true`, undefined, {
      timeout: replayTimeoutMs,
      polling: 250,
    });

    // The route stays registered for the life of the page; unrouting keeps a
    // second terminal segment on the same page from being served the first
    // one's HTML.
    // Bounded for the same reason as the IDE route above.
    await Promise.race([page.unroute(terminalUrl).catch(() => {}), sleep(3000)]);
  }

  /** Serves the terminal window for `opts.cast` and navigates to it. Returns its URL. */
  private async openTerminalWindow(
    page: Page,
    opts: { cast: Cast; title?: string; origin?: string; live?: boolean; viaTaskbar?: boolean; tabs?: string[] },
  ): Promise<string> {
    // Live terminal opens over the other apps: the current screen (minus the
    // drawn cursor) becomes the backdrop behind the new window.
    let backdrop: string | undefined;
    if (opts.live) {
      try {
        await page.evaluate(`(function(){var c=document.getElementById('playwright-virtual-mouse');if(c)c.style.visibility='hidden';})()`);
        const shot = await page.screenshot({ type: 'jpeg', quality: 82 });
        await page.evaluate(`(function(){var c=document.getElementById('playwright-virtual-mouse');if(c)c.style.visibility='visible';})()`);
        backdrop = `data:image/jpeg;base64,${shot.toString('base64')}`;
      } catch {}
    }
    const terminalHtml = generateTerminalHtml({ cast: opts.cast, title: opts.title, live: opts.live, backdrop, tabs: opts.tabs });
    const terminalUrl = new URL(
      TERMINAL_ROUTE_PATH,
      opts.origin ?? PROJECT.frontendUrl,
    ).toString();

    await page.route(terminalUrl, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: terminalHtml,
      }),
    );
    const go = () => page.goto(terminalUrl, { waitUntil: 'commit', timeout: 20000 });
    let opened = false;
    if (opts.viaTaskbar) {
      try {
        await clickTaskbarApp(page, 'terminal', async () => {
          await go();
          opened = true;
        });
      } catch {
        // The page under it may be wedged (an error overlay, a dead renderer): just open it.
      }
    }
    if (!opened) {
      await carryCursorToNextPage(page);
      await go();
    }
    await page.waitForSelector('#term-host', { state: 'attached', timeout: 15000 });
    await page.evaluate('window.__termReady').catch(() => {});
    await ensureOverlays(page, 'terminal');
    await sleep(150);
    return terminalUrl;
  }

  /**
   * Closes a failed take on the evidence: the log file always, and, when the
   * page can still be driven, a REAL terminal: a shell spawned with node-pty in
   * the repo root, ordinary commands typed into it (`ls logs/`, `tail`, `grep`
   * on this repo's server logs), and its output streamed into the terminal
   * window live, byte for byte. Nothing on screen is written by the recorder
   * (failure-terminal.ts). The session is also saved as
   * `videos/logs/<page-id>.error-terminal.cast`. Bounded, so a wedged page or
   * shell cannot turn a 60-second failure into a 5-minute one.
   */
  private async showFailureEvidence(
    page: Page,
    pageId: string,
    error: string,
    consoleEntries: ConsoleEntry[],
    logs: LogSource[],
    logsDir: string,
    demoUrl = '',
    opts: {
      /** Write the error log only, no terminal (v2: the terminal already had its turn before Notepad). */
      logOnly?: boolean;
      /** Runs right before the window opens, only when a terminal will show (v2: voice gate + mark). */
      beforeOpen?: () => Promise<void>;
      /** How long to hold on the error once it is on screen (default: 3.5 s server / 2.5 s shell). */
      holdMs?: () => number;
    } = {},
  ): Promise<void> {
    let evidence;
    try {
      evidence = buildFailureEvidence({ pageId, error, consoleEntries, logs });
      const file = writeFailureLog(logsDir, evidence);
      console.log(`   📝 Failure evidence: ${file}`);
    } catch (e) {
      console.warn(`   Evidence note: could not write the error log: ${e}`);
      return;
    }
    if (page.isClosed() || opts.logOnly) return;
    // The server's own terminal when start-all.sh ran it in a PTY (.qa/tools/ptyrun.cjs):
    // the real output, live, nothing typed. Otherwise a shell reading the logs (below).
    // The demo URL names the dev server serving this page (a compile error standing there counts).
    const takeText = [error, demoUrl, ...consoleEntries.map((e) => `${e.text} ${e.source ?? ''}`)].join('\n');
    // Rule: a terminal only when it shows this take's error. The failure is on screen in the
    // demo (nothing rendered, a wrong reply) and no server printed an error: no terminal at all.
    if (!pickLogs(logs, 3, takeText).grepLog) {
      console.log('   🖥️  No server printed an error during this take: no terminal shown');
      return;
    }
    if (opts.beforeOpen) await opts.beforeOpen();
    const server = findServerTerminal(logs, takeText);
    if (server && server.hasError) {
      const abort = { aborted: false };
      let writes: Promise<unknown> = Promise.resolve();
      const write = (data: string): void => {
        writes = writes
          .then(() => page.evaluate(`window.__termWrite && window.__termWrite(${JSON.stringify(data)})`))
          .catch(() => {});
      };
      try {
        await Promise.race([
          (async () => {
            await sleep(800);
            await this.openTerminalWindow(page, {
              cast: {
                header: { version: 2, width: server.cols, height: server.rows, timestamp: Math.floor(Date.now() / 1000), title: server.name },
                events: [],
              },
              title: server.name,
              live: true,
              viaTaskbar: true,
            });
            // The size the server printed for (ptyrun: 168 x 36), so nothing rewraps or lands on the wrong row.
            await page.evaluate(`window.__termSize && window.__termSize(${server.cols}, ${server.rows})`).catch(() => null);
            type Found = { line: number; viewportY: number; baseY: number; rows: number; rowPx: number };
            const findError = async (): Promise<Found | null> =>
              (await page
                .evaluate(`window.__termFindLast && window.__termFindLast(${JSON.stringify(SERVER_ERROR_PATTERN)})`)
                .catch(() => null)) as Found | null;
            await page.evaluate('window.__termHide && window.__termHide(true)').catch(() => {});
            await sleep(300);
            const run = await streamServerTerminal(server, write, {
              signal: abort,
              // Open on the prompt and the command that started this server, then go down to the error. Too far
              // away to scroll by hand: open where the terminal stands, at its end, and scroll up from there.
              onHead: async (whole) => {
                await writes;
                const e = await findError();
                if (whole && e && e.line - e.rows <= 150) await page.evaluate('window.__termTop && window.__termTop()').catch(() => {});
                await page.evaluate('window.__termHide && window.__termHide(false)').catch(() => {});
              },
            });
            await writes;
            console.log(`   🖥️  Server terminal (${server.name}): ${run.bytes} bytes from ${basename(server.ptyFile)}`);
            // The error is above or below the screen: scroll the terminal to it with the wheel, as a person
            // looking for it would.
            const found = await findError();
            const target = found ? Math.min(found.baseY, Math.max(0, found.line - (found.line < found.viewportY ? 2 : found.rows - 8))) : 0;
            const onScreen = found && found.line >= found.viewportY && found.line < found.viewportY + found.rows - 1;
            if (found && !onScreen) {
              const box = (await page
                .evaluate(`(function(){var r=document.getElementById('term-host').getBoundingClientRect();return {x:r.left+r.width*0.45,y:r.top+r.height*0.5};})()`)
                .catch(() => null)) as { x: number; y: number } | null;
              if (box) {
                await humanGlide(page, box.x + between(-60, 60), box.y + between(-40, 40));
                await sleep(between(250, 500));
                // Short wheel turns, checking where the terminal is after each one, until the error
                // line is on screen (xterm's pixels-per-line differs from the row height).
                const down = target > found.viewportY;
                for (let turn = 0; turn < 24; turn++) {
                  const y = Number(await page.evaluate('window.__termViewportY && window.__termViewportY()').catch(() => target));
                  const left = down ? target - y : y - target;
                  if (!(left > 0)) break;
                  const lines = Math.min(down ? 12 : 8, left);
                  const px = Math.max(1, Math.round(lines * found.rowPx * 0.5));
                  await smoothWheelBurst(down ? px : -px, (d) => page.mouse.wheel(0, d));
                  await sleep(between(120, 260));
                }
                const at = await page.evaluate('window.__termViewportY && window.__termViewportY()').catch(() => null);
                console.log(`   🖥️  Scrolled ${down ? 'down' : 'up'} to the error (line ${found.line}, top row now ${at})`);
              }
            }
            // Hold on the screen so it can be read before the clip ends.
            await sleep(opts.holdMs ? opts.holdMs() : 3500);
          })(),
          sleep(60_000).then(() => {
            throw new Error('server terminal did not finish in 60s');
          }),
        ]);
        return;
      } catch (e) {
        abort.aborted = true;
        console.warn(`   Evidence note: server terminal not shown: ${e instanceof Error ? e.message : e}`);
        return;
      }
    }
    const shell = pickShell();
    if (!shell) {
      console.warn('   Evidence note: no bash/powershell found, terminal not shown on camera');
      return;
    }
    // Looks like the Git Bash window it is (the page id stays in the logs and the cast file name).
    const title = shell.kind === 'bash' ? gitBashTitle(basename(this.rootDir)) : 'Windows PowerShell';
    let cols = 110;
    let rows = 28;
    const abort = { aborted: false };
    // PTY chunks go to the window in order, one evaluate at a time.
    let writes: Promise<unknown> = Promise.resolve();
    const write = (data: string): void => {
      writes = writes
        .then(() => page.evaluate(`window.__termWrite && window.__termWrite(${JSON.stringify(data)})`))
        .catch(() => {});
    };
    try {
      await Promise.race([
        (async () => {
          await sleep(800);
          await this.openTerminalWindow(page, {
            cast: {
              header: { version: 2, width: cols, height: rows, timestamp: Math.floor(Date.now() / 1000), title },
              events: [],
            },
            title,
            live: true,
            viaTaskbar: true,
          });
          // Grid sized to the window before the shell starts, so its output wraps where xterm does.
          const fit = (await page.evaluate('window.__termFit && window.__termFit()').catch(() => null)) as
            | { cols: number; rows: number }
            | null;
          if (fit && fit.cols > 0 && fit.rows > 0) {
            cols = fit.cols;
            rows = fit.rows;
          }
          await sleep(300);
          const run = await runFailureTerminal({
            rootDir: this.rootDir,
            logs,
            title,
            cols,
            rows,
            onData: write,
            signal: abort,
            // Click into the terminal where the prompt is, a short beat, then the paste.
            beforePaste: async (ci) => {
              await writes;
              const at = (await page
                .evaluate(`(function(){var h=document.querySelector('.xterm-cursor-layer')||document.getElementById('term-host');var r=document.getElementById('term-host').getBoundingClientRect();var c=document.querySelector('.xterm-helper-textarea');var cr=c?c.getBoundingClientRect():null;return {x:(cr&&cr.left>r.left?cr.left:r.left+40),y:Math.min(r.bottom-24,(cr&&cr.top>r.top?cr.top+10:r.top+r.height/2)),l:r.left,r:r.right};})()`)
                .catch(() => null)) as { x: number; y: number; l: number; r: number } | null;
              if (at) {
                const x = Math.min(at.r - 40, Math.max(at.l + 30, at.x + between(20, 160)));
                if (ci === 0 || Math.abs(getGlobalCursorPos().y - at.y) > 40) await humanGlide(page, x, at.y);
                await humanClick(page, { hoverMs: [40, 90], log: false });
              }
              await sleep(between(80, 200));
            },
            // Which silent, crashed server logs belong to this take (never another page's dead server).
            takeText: [error, ...consoleEntries.map((e) => `${e.text} ${e.source ?? ''}`)].join('\n'),
          });
          await writes;
          console.log(`   🖥️  Failure terminal (${run.shell}): ${run.commands.join('  ;  ')}`);
          try {
            const castFile = join(logsDir, `${pageId}.error-terminal.cast`);
            writeCast(castFile, run.cast);
            console.log(`   📝 Failure terminal cast: ${castFile}`);
          } catch {}
          // Hold on the last output so it can be read before the clip ends.
          await sleep(opts.holdMs ? opts.holdMs() : 2500);
        })(),
        sleep(90_000).then(() => {
          throw new Error('failure terminal did not finish in 90s');
        }),
      ]);
    } catch (e) {
      abort.aborted = true;
      console.warn(`   Evidence note: terminal not shown on camera: ${e instanceof Error ? e.message : e}`);
    }
  }

  /**
   * AUTORECORDER §2b shapes A (`doc`) and B (`doc-terminal`) for a ❌/⚠️ page whose failure shows
   * before any page code runs. Doc with every `evidence` highlight (both levels), then shape A's
   * `docLink` (`dead-link`) or shape B's terminal running the doc's command (`terminal`), then on
   * level 1 the Notepad note (`notepad` / `notepad-closed`). Level and note come from the page's
   * `finding` in assignment.json. The command failing is the finding, not a take failure.
   */
  private async recordShapedTake(
    page: Page,
    config: PageRecordConfig,
    shape: 'doc' | 'doc-terminal',
    findings: Findings,
    timeouts: RecorderTimeouts,
    warnings: string[],
    logsDir: string,
    covered: CoveredPage[] = [],
  ): Promise<void> {
    const level2 = findings.KNOWN_ISSUE.has(config.id);
    const evidence = config.findingEvidence ?? findings.FINDING_EVIDENCE[config.id] ?? [];
    const warn = (m: string): void => {
      warnings.push(m);
      console.warn(`   ⚠️ ${m}`);
    };
    console.log(`   📄 Clip shape ${shape} (level ${level2 ? 2 : 1}): doc + evidence, no IDE, no demo.`);
    if (!evidence.length) warn(`shape ${shape}: no finding evidence for ${config.id}, nothing highlighted`);

    await voiceGate('doc');
    mark('doc');
    const docNote = await this.showDocPage(
      page,
      config.docUrl,
      shape === 'doc-terminal' ? 'terminal' : null,
      timeouts,
      evidence,
    );
    if (docNote) warnings.push(docNote);

    if (shape === 'doc') {
      // v2: the evidence lines already held the doc; no fixed look after them.
      await pause(isFlowV2() ? 300 : config.docViewDurationMs ?? 1200);
      if (config.docLink) await this.showDeadLink(page, config.docLink, timeouts, warn);
    } else {
      const note = await this.showCommandTerminal(page, config, logsDir);
      if (note) warn(note);
    }
    // AUTORECORDER §2a: a combined failure video shows the covered pages after the evidence, before the note.
    if (shape === 'doc' && isFlowV2() && covered.length) {
      if (config.docLink) await page.goBack({ waitUntil: 'domcontentloaded', timeout: timeouts.docNavMs }).catch(() => {}); // from the dead link's 404
      await showAlsoPages(page, covered, timeouts.docNavMs, warn);
    }

    if (level2) return; // already reported: the clip ends after the doc (or the terminal)
    if (isLookB()) return; // look B: no Notepad; the clip ends like level 2 (closing line after the last evidence / also)
    const body = findings.FINDING_NOTES[config.id];
    if (!body) {
      warn(`shape ${shape}: level-1 page ${config.id} has no finding note, no Notepad`);
      return;
    }
    console.log(`\n📝 Writing the finding in Notepad...`);
    await voiceGate('notepad');
    mark('notepad');
    await openNotepad(page, `finding-${config.id}.txt`);
    await typeInNotepad(page, humanizeNote(body));
    await closeNotepad(page, 4000);
    mark('notepad-closed');
  }

  /**
   * AUTORECORDER §2a: the daily check of a `sameAs` page, instead of a clip. Doc-shaped pages (shape `doc` /
   * `doc-terminal`, docOnly): their evidence texts are looked up on the live doc (gone = the doc changed).
   * Every other page: one probe run (`probePage`, fast mode: no video, voice, Notepad or doc/IDE walk).
   * Writes videos/same-as/<id>.json {id, sameAs, mode, stillFails, detail, error?}; `ci_post.py` compares it
   * with the main page's take and flags "split: <page> no longer matches <main>". Never a failed run.
   */
  private async sameAsCheck(config: PageRecordConfig, mainId: string, all: Findings): Promise<RecordResult> {
    const shape = config.shape ?? 'full';
    const docShaped = shape === 'doc' || shape === 'doc-terminal' || !!config.docOnly;
    console.log(`\n======================================================`);
    console.log(`🔁 SAME AS ${mainId}: ${config.name} (${config.id}), covered by its video; quick check only`);
    console.log(`======================================================`);
    const rec: Record<string, unknown> = {
      id: config.id, sameAs: mainId, shape, mode: docShaped ? 'evidence' : 'probe', checkedAt: new Date().toISOString(),
    };
    let stillFails: boolean | null = null;
    let detail = '';
    if (docShaped) {
      const ev: DocEvidenceItem[] = config.findingEvidence ?? all.FINDING_EVIDENCE[config.id] ?? [];
      if (!ev.length) detail = 'no evidence text to look up';
      else {
        // Its own short-lived browser: the shared one must keep openStage's launch flags for the takes.
        const browser = await chromium.launch({ headless: !this.opts.headed });
        const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
        const page = await context.newPage();
        try {
          const flat = (t: string): string => t.replace(/\s+/g, ' ').trim();
          const missing: DocEvidenceItem[] = [];
          for (const url of new Set(ev.map((e) => e.page ?? config.docUrl))) {
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutsFor(config).docNavMs });
            await page.waitForSelector(SELECTORS.docContentReady, { state: 'visible', timeout: 8000 }).catch(() => {});
            await waitForDocSettled(page, 6000);
            // textContent, not innerText: evidence behind a closed tab or callout is in the DOM but hidden.
            const body = flat((await page.evaluate(() => document.body.textContent ?? '').catch(() => '')) as string);
            missing.push(...ev.filter((e) => (e.page ?? config.docUrl) === url && !body.includes(flat(e.text))));
          }
          stillFails = missing.length === 0;
          detail = missing.length
            ? `evidence gone from the live doc: ${missing.map((e) => `"${e.text.slice(0, 80)}"`).join(', ')}`
            : `all ${ev.length} evidence text(s) still on the live doc`;
        } catch (e) {
          detail = `doc check failed: ${diagnoseError(e, 'doc-page')}`;
        } finally {
          await context.close().catch(() => {});
          await browser.close().catch(() => {});
        }
      }
    } else {
      const wasFast = isFast();
      // probePage launches the shared browser headless when none is up yet; the takes need openStage's flags.
      const hadBrowser = !!this.browser?.isConnected();
      setFast(true);
      try {
        const r = await this.probePage(config);
        stillFails = !r.ok;
        rec.error = r.error ?? null;
        rec.probe = `probe/${config.id}/result.json`;
        detail = r.ok ? 'the probe passed (the recorder saw no failure)' : `the probe failed: ${String(r.error ?? 'unknown').slice(0, 220)}`;
      } catch (e) {
        detail = `probe crashed: ${e instanceof Error ? e.message : String(e)}`;
      } finally {
        setFast(wasFast);
        if (!hadBrowser && this.browser) {
          await this.browser.close().catch(() => {});
          this.browser = undefined;
        }
      }
    }
    rec.stillFails = stillFails;
    rec.detail = detail;
    const dir = join(this.videosDir, 'same-as');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${config.id}.json`), JSON.stringify(rec, null, 1));
    console.log(`   🔁 ${detail}`);
    return { success: true, filename: '', warnings: [`sameAs ${mainId}: not filmed (covered by its video); quick check: ${detail}`] };
  }

  /** Shape A dead link: open the URL the doc links to so its 404 shows (`dead-link` mark + checkpoint). */
  private async showDeadLink(
    page: Page,
    url: string,
    timeouts: RecorderTimeouts,
    warn: (m: string) => void,
  ): Promise<void> {
    await voiceGate('dead-link');
    mark('dead-link', url);
    console.log(`\n🔗 Opening the doc's link (${url})...`);
    let status = 0;
    try {
      await carryCursorToNextPage(page);
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeouts.docNavMs });
      status = response?.status() ?? 0;
      await ensureOverlays(page, 'chrome');
      await humanGlide(page, 900 + between(-80, 80), 420 + between(-60, 60));
    } catch (e) {
      warn(`dead link ${url}: ${diagnoseError(e, 'doc-page')}`);
    }
    void checkpoint('dead-link', `the linked page is missing (HTTP >= 400): ${url}`, () => String(status), {
      ok: () => status >= 400,
    });
    if (status > 0 && status < 400) warn(`dead link ${url} answered HTTP ${status}: not dead any more?`);
    await pause(Math.max(3500, voiceHoldMs('dead-link')));
  }

  /**
   * Shape B: a real shell (as the failure terminal) in `terminalCwd`, the doc's `terminalCommand`
   * pasted and run, its output streamed live (`terminal` mark). Saved as
   * `videos/logs/<page-id>.terminal.cast`. Returns a note when it could not be shown.
   */
  private async showCommandTerminal(page: Page, config: PageRecordConfig, logsDir: string): Promise<string | null> {
    const command = config.terminalCommand;
    if (!command) return `shape doc-terminal: ${config.id} has no terminalCommand, no terminal shown`;
    const shell = pickShell(basename(this.rootDir));
    if (!shell) return 'no bash/powershell found, terminal not shown on camera';
    const title = shell.kind === 'bash' ? gitBashTitle(basename(this.rootDir)) : 'Windows PowerShell';
    const cwd = config.terminalCwd
      ? isAbsolute(config.terminalCwd) ? config.terminalCwd : join(this.rootDir, config.terminalCwd)
      : this.rootDir;
    const timeoutMs = config.terminalTimeoutMs ?? 180_000;
    let cols = 110;
    let rows = 28;
    const abort = { aborted: false };
    let writes: Promise<unknown> = Promise.resolve();
    const write = (data: string): void => {
      writes = writes
        .then(() => page.evaluate(`window.__termWrite && window.__termWrite(${JSON.stringify(data)})`))
        .catch(() => {});
    };
    // The doc step already clicked the terminal on the taskbar; the window opens here.
    await voiceGate('terminal');
    mark('terminal', command.slice(0, 160));
    console.log(`\n⌨️  Running the doc's command in a terminal: ${command}`);
    try {
      await Promise.race([
        (async () => {
          await this.openTerminalWindow(page, {
            cast: {
              header: { version: 2, width: cols, height: rows, timestamp: Math.floor(Date.now() / 1000), title },
              events: [],
            },
            title,
            live: true,
          });
          const fit = (await page.evaluate('window.__termFit && window.__termFit()').catch(() => null)) as
            | { cols: number; rows: number }
            | null;
          if (fit && fit.cols > 0 && fit.rows > 0) {
            cols = fit.cols;
            rows = fit.rows;
          }
          await sleep(300);
          const run = await runFailureTerminal({
            rootDir: this.rootDir,
            cwd,
            logs: [],
            commands: [command],
            commandTimeoutMs: timeoutMs,
            title,
            cols,
            rows,
            onData: write,
            signal: abort,
            // Click into the terminal where the prompt is, a short beat, then the paste.
            beforePaste: async () => {
              await writes;
              const at = (await page
                .evaluate(`(function(){var r=document.getElementById('term-host').getBoundingClientRect();var c=document.querySelector('.xterm-helper-textarea');var cr=c?c.getBoundingClientRect():null;return {x:(cr&&cr.left>r.left?cr.left:r.left+40),y:Math.min(r.bottom-24,(cr&&cr.top>r.top?cr.top+10:r.top+r.height/2)),l:r.left,r:r.right};})()`)
                .catch(() => null)) as { x: number; y: number; l: number; r: number } | null;
              if (at) {
                await humanGlide(page, Math.min(at.r - 40, Math.max(at.l + 30, at.x + between(20, 160))), at.y);
                await humanClick(page, { hoverMs: [40, 90], log: false });
              }
              await sleep(between(80, 200));
            },
          });
          await writes;
          console.log(`   🖥️  Command terminal (${run.shell}) in ${cwd}`);
          try {
            mkdirSync(logsDir, { recursive: true });
            writeCast(join(logsDir, `${config.id}.terminal.cast`), run.cast);
          } catch {}
          // Hold on the output so it can be read (and the terminal line voiced) before the next step.
          await pause(Math.max(2500, voiceHoldMs('terminal')));
        })(),
        sleep(timeoutMs + 60_000).then(() => {
          throw new Error(`terminal did not finish in ${Math.round((timeoutMs + 60_000) / 1000)}s`);
        }),
      ]);
      return null;
    } catch (e) {
      abort.aborted = true;
      return `terminal not shown on camera: ${e instanceof Error ? e.message : e}`;
    }
  }

  /**
   * Films a captured CLI session: the doc page it belongs to, then a terminal
   * window replaying the cast.
   *
   * Deliberately reads from a cast rather than driving a live terminal. The CLI
   * has already run, once, under `npm run capture` — this is the render pass,
   * so a re-shoot costs seconds and never re-scaffolds a project or asks anyone
   * to sign in again. See `core/cli/cast.ts`.
   */
  async recordCliFlow(req: CliRecordRequest): Promise<RecordResult> {
    setFindingFlow(undefined); // AUTORECORDER §2c: CLI flows never take the v2 path (no leak from the previous page)
    setLook(undefined);
    console.log(`\n======================================================`);
    console.log(`🎬 RECORDING CLI: ${req.name} (${req.id})`);
    console.log(`======================================================`);

    seedTake(req.id);
    resetIdle();
    restCursorSomewhere();

    const warnings: string[] = [];
    const timeouts = timeoutsFor();
    let recordError: string | undefined;
    let finalSavedFilename = '';

    const { browser, context, page } = await this.openStage(req.docUrl);
    setTimelinePage(req.id, req.docUrl);
    loadVoicePlan(this.rootDir, req.id, req.filename ?? req.id); // Notepad stays up for its voice-over

    try {
      // ----------------------------------------------------
      // STEP 1: THE DOC PAGE THIS FLOW IS EVIDENCE FOR
      // ----------------------------------------------------
      if (req.docUrl) {
        await voiceGate('doc');
        mark('doc');
        const note = await this.showDocPage(
          page,
          req.docUrl,
          req.ideTabs?.length ? 'vscode' : 'terminal',
          timeouts,
          docEvidenceFor(req.id),
        );
        if (note) warnings.push(note);
      }

      // ----------------------------------------------------
      // STEP 1b: THE CODE THE FINDING IS ABOUT
      // ----------------------------------------------------
      if (req.ideTabs?.length) {
        await voiceGate('ide');
        mark('ide');
        console.log(`\n💻 Step 1b: Showing ${req.ideTabs.length} file(s) in VS Code...`);
        await this.showIde(page, req.ideTabs, PROJECT.frontendUrl, {
          dwellMs: req.ideDwellMs ?? 3800,
          clickTabs: false,
        });
        console.log(`   🖱️ Switching to Terminal via Windows 11 Taskbar...`);
        await clickTaskbarApp(page, 'terminal');
      }

      // ----------------------------------------------------
      // STEP 2: TERMINAL WINDOW REPLAYING THE CAPTURED SESSION
      // ----------------------------------------------------
      for (const [i, segment] of req.segments.entries()) {
        mark('terminal', segment.title);
        console.log(
          `\n⌨️  Step 2.${i + 1}: Replaying ${segment.title ?? 'terminal cast'} ` +
            `(${segment.cast.events.length} events, ${castDuration(segment.cast).toFixed(1)}s)...`,
        );
        await this.playCastInTerminal(page, {
          cast: segment.cast,
          title: segment.title,
        });
      }

      console.log(`   ✅ Replay complete (${req.segments.length} segment(s)).`);

      // ----------------------------------------------------
      // STEP 3: THE FINDING, WRITTEN OUT
      // ----------------------------------------------------
      if (req.notepad) {
        console.log(`\n📝 Step 3: Writing the finding in Notepad...`);
        await voiceGate('notepad');
        mark('notepad');
        await openNotepad(page, req.notepad.filename);
        await typeInNotepad(page, req.notepad.body, { charDelayMs: req.notepad.charDelayMs });
        await closeNotepad(page);
        mark('notepad-closed');
      }
    } catch (e) {
      recordError = `CLI replay failed: ${diagnoseError(e, 'cli-replay')}`;
      console.error(`❌ ${recordError}`);
    } finally {
      await voiceTail().catch(() => {});
      finalSavedFilename = await this.closeStage(
        browser,
        context,
        page,
        req.filename,
        !recordError,
        req.subdir,
      );
    }

    return {
      success: !recordError,
      filename: finalSavedFilename,
      error: recordError,
      warnings,
    };
  }

  /**
   * Fast mode (probe): no doc page, IDE, terminal replay, Notepad or failure terminal, no video,
   * no human pacing. Opens the demo like STEP 3 of a take and runs the page's own action, so
   * every checkpoint() it makes runs. Stops when the action returns, at the first failed
   * checkpoint, or at the cap. Writes videos/probe/<id>/final.png (+ failure.png) and result.json.
   */
  async probePage(config: PageRecordConfig): Promise<ProbeOutcome> {
    setLook(undefined); // fast mode has no look; never leak one from the previous take
    const out = join(this.videosDir, 'probe', config.id);
    mkdirSync(out, { recursive: true });
    for (const f of ['failure.png', 'result.json']) rmSync(join(out, f), { force: true });
    seedTake(config.id);
    const started = Date.now();
    const sec = (): number => Math.round((Date.now() - started) / 100) / 10;
    const timeouts = timeoutsFor(config);
    const capS = this.opts.actionCapS ?? 300;
    const warnings: string[] = [];
    const failures: string[] = [];
    const ctx: ActionContext = {
      warn: (m) => warnings.push(m),
      fail: (m) => failures.push(m),
      timeouts,
    };
    const result: ProbeOutcome = {
      id: config.id, ok: false, secs: 0, checks: [], reply: '',
      errorsOnScreen: [], consoleErrors: [], failedRequests: [], warnings,
    };
    const finish = (): ProbeOutcome => {
      result.secs = sec();
      writeFileSync(join(out, 'result.json'), JSON.stringify(result, null, 1));
      return result;
    };

    let service: RunningService | undefined;
    if (config.devServer) {
      try {
        service = await startService(
          { warmUrl: config.demoUrl, port: Number(new URL(config.devServer.originUrl).port) || undefined, ...config.devServer },
          { rootDir: this.rootDir, title: config.devServer.title },
        );
      } catch (e) {
        result.error = `Dev server failed to start: ${e instanceof Error ? e.message : String(e)}`;
        return finish();
      }
    }

    const probeBrowser = await this.browserFor([], !this.opts.headed, config.fakeMicWav);
    const context = await probeBrowser.newContext({
      ...(config.fakeMicWav ? { permissions: this.micSetup(config.fakeMicWav).permissions } : {}),
      viewport: { width: 1920, height: 1080 },
      colorScheme: 'dark',
    });
    const page = await context.newPage();
    startTimeline(page);
    setTimelinePage(config.id, config.docUrl);
    page.on('dialog', (d) => void d.accept().catch(() => {}));
    page.on('response', (r) => {
      if (r.status() >= 400) result.failedRequests.push(`${sec()}s ${r.status()} ${r.request().method()} ${r.url().slice(0, 160)}`);
    });
    page.on('requestfailed', (r) => {
      result.failedRequests.push(`${sec()}s FAILED ${r.method()} ${r.url().slice(0, 160)} ${r.failure()?.errorText ?? ''}`);
    });
    const console_ = captureConsole(page);
    let failShot = false;
    let error: string | undefined;
    let watch: ReturnType<typeof setInterval> | undefined;
    try {
      mark('demo');
      followDemoColorScheme(page, config.demoUrl);
      const response = await page.goto(config.demoUrl, { waitUntil: 'domcontentloaded', timeout: timeouts.demoNavMs });
      const status = response?.status() ?? 0;
      if (status >= 400 && !config.demoMayError) throw new Error(`Demo route returned HTTP ${status} (${config.demoUrl})`);
      if (config.demoMayError) {
        await page.waitForSelector(SELECTORS.chatReady, { state: 'visible', timeout: 15000 }).catch(() => {});
      } else {
        await page.waitForSelector(SELECTORS.chatReady, { state: 'visible', timeout: timeouts.chatReadyMs });
        await dismissNextIssues(page, console_.entries);
      }

      await startUiLog(page);
      await startRunWatch(page);
      setExpectUi(config.expectUi);
      mark('action');
      const action = repoActions.executePageAction(page, config, this.rootDir, ctx).then(() => 'done' as const);
      action.catch(() => {}); // may still be running when the probe ends early
      const failedCheck = new Promise<'check'>((res) => {
        watch = setInterval(() => {
          if (timelineCheckpoints().some((c) => !c.ok)) res('check');
        }, 250);
      });
      const cap = new Promise<'cap'>((res) => setTimeout(() => res('cap'), capS * 1000).unref());
      const how = await Promise.race([action, failedCheck, cap]);
      if (how === 'check') {
        result.endedEarly = true;
        failShot = true;
        await page.screenshot({ path: join(out, 'failure.png') }).catch(() => {});
      } else if (how === 'cap') {
        failures.push(`action did not finish within ${capS}s`);
      }
      if (failures.length) error = failures.join('; ');
    } catch (e) {
      error = `Demo step failed: ${diagnoseError(e, config.demoUrl)}`;
    } finally {
      if (watch) clearInterval(watch);
    }

    await checkExpectUi(page, 'end').catch(() => {});
    const breaking = distinctErrors(breakingErrors(console_.entries));
    if (!error && breaking.length) error = `The app threw (${breaking.length} distinct error(s)), first: ${breaking[0]}`;
    result.consoleErrors = distinctErrors(console_.entries).slice(0, 40);
    console_.stop();

    await page.screenshot({ path: join(out, 'final.png') }).catch(() => {});
    const replies: string[] = await page
      .locator(SELECTORS.assistantMessage)
      .evaluateAll((els) => els.map((e) => ((e as HTMLElement).innerText || '').trim()).filter(Boolean))
      .catch(() => []);
    result.reply = (replies[replies.length - 1] ?? '').slice(0, 2000);
    const body: string = await page.locator('body').innerText().catch(() => '');
    result.errorsOnScreen = [...new Set(body.split('\n').map((l) => l.trim()).filter((l) => l.length < 300 && PROBE_ERROR_TEXT.test(l)))].slice(0, 20);

    await endTimeline().catch(() => {}); // settles outstanding checkpoints
    result.checks = timelineCheckpoints().map(({ label, expect, observed, ok }) => ({ label, expect, observed, ok }));
    // Key moments (owner, 2026-11-25): the UI timeline, steps and clicks (t from the probe's start).
    const evs = timelineEvents();
    result.ui = evs.filter((e) => e.kind === 'ui').map(({ kind: _k, ...rest }) => rest);
    result.steps = evs.filter((e) => e.kind === 'step' || e.kind === 'step-missing' || e.kind === 'click').map((e) => ({ ...e }));
    { const rs = runState(page); result.run = { seen: rs.seen, active: rs.active, lastError: rs.lastError?.message }; }
    const badCheck = result.checks.find((c) => !c.ok);
    if (!error && badCheck) error = `checkpoint failed: ${badCheck.label} (expected ${badCheck.expect}, saw ${badCheck.observed ?? 'nothing'})`;
    if (error && !failShot) await page.screenshot({ path: join(out, 'failure.png') }).catch(() => {});
    result.failedRequests = result.failedRequests.filter((f) => !PROBE_NOISE.test(f)).slice(0, 40);
    result.error = error?.replace(/\u001b\[[0-9;]*m/g, ''); // no terminal colour codes in json
    result.ok = !error;

    await context.close().catch(() => {});
    if (service) await service.stop().catch(() => {});
    return finish();
  }

  async recordPage(config: PageRecordConfig): Promise<RecordResult> {
    if (this.opts.fast) {
      const r = await this.probePage(config);
      return { success: r.ok, filename: '', error: r.error, warnings: r.warnings, consoleErrors: r.consoleErrors };
    }
    // AUTORECORDER §2a (owner, 2026-12-09): a `sameAs` page is covered by its main page's video. No clip of
    // its own, only a quick check that it still fails the same way. QA_FILM_SAME_AS=1 films it anyway.
    const all = loadFindings();
    const mainOf = all.SAME_AS[config.id];
    if (mainOf && process.env.QA_FILM_SAME_AS !== '1') return this.sameAsCheck(config, mainOf, all);
    console.log(`\n======================================================`);
    console.log(`🎬 RECORDING: ${config.name} (${config.id})`);
    console.log(`======================================================`);

    seedTake(config.id);
    resetIdle();
    restCursorSomewhere();
    // AUTORECORDER §2b: a doc / doc-terminal take has no app, so nothing to prepare or boot.
    const shape = config.shape ?? 'full';
    // Look B (core/look.ts, owner 2026-12-10): opt-in desktop style; always on the v2 flow. doc-terminal stays on the old flow, so no look B there.
    setLook(config.look === 'b' && shape !== 'doc-terminal' ? 'b' : undefined, config.id);
    // Look B: the page's own target region(s), for the hand during the result / closing lines.
    setDemoFocus([config.demoFocus ?? '', config.demo?.render?.selector ?? '', ...(config.expectUi ?? []).map((e) => e.selector ?? '')], !!config.demoFocus, config.demoFocusAt);
    if (config.look === 'b' && shape === 'doc-terminal') console.warn(`   ⚠️ ${config.id}: look 'b' is not available on shape doc-terminal (old flow), recorded with the default look`);
    // `build` (compile/build-error, v2) records on the full path; only `doc` / `doc-terminal` are short shapes.
    const shaped = shape === 'doc' || shape === 'doc-terminal';
    // AUTORECORDER §2c: opt-in v2 finding flow on full / build / doc-shape pages; cleared for every other page.
    // A docOnly page on v2 keeps the flag too, so its timeline carries findingFlow and gets the v2 voice-sync check.
    setFindingFlow(shape !== 'doc-terminal' ? (isLookB() ? 'v2' : config.findingFlow) : undefined);
    setFindingShape(config.docOnly ? 'doc' : shape);
    const findings = shaped || isFlowV2() ? all : undefined;
    // AUTORECORDER §2a: the pages this page's video covers (v2 only; `also` segment after its own doc evidence).
    const covered: CoveredPage[] = all.COVERS[config.id] ?? [];
    if (covered.length && !isFlowV2()) console.warn(`   ⚠️ ${config.id} covers ${covered.length} sameAs page(s) but is not on the v2 flow: no also segment`);
    const demoReady = prepareDemo && !config.docOnly && !shaped
      ? prepareDemo(config, this.rootDir).catch((e) => console.warn(`   ⚠️ demo prepare failed: ${e instanceof Error ? e.message : String(e)}`))
      : undefined;

    const timeouts = timeoutsFor(config);
    /** Look B: when the server-error terminal (before the would-be note) ended; the tail cut never lands before it. */
    let preNoteEnd: number | null = null;
    /** Look B: when the docs shown after the demo ended; the tail cut never lands before it. */
    let docsEnd: number | null = null;
    let recordSuccess = false;
    let recordError: string | undefined;
    let finalSavedFilename = '';
    const warnings: string[] = [];

    // Where the server logs stand as this take begins. If it fails, the
    // evidence shown is this page's slice of the logs, not the whole run's.
    const logsDir = join(this.videosDir, 'logs');
    const logSources: LogSource[] = snapshotLogOffsets(logsDir, [join(this.rootDir, 'logs')]);

    /** A step that renders the thing under test failed -- the video is not usable. */
    const fail = (message: string): void => {
      if (!recordError) recordError = message;
    };

    // What the page handler reports. `fail` does not throw: the take runs to
    // the end so the clip still shows the failure, and the verdict is applied
    // once the handler returns.
    const actionFailures: string[] = [];
    const ctx: ActionContext = {
      warn: (message) => {
        warnings.push(message);
        console.log(`   ⚠️  ${message}`);
      },
      fail: (message) => {
        actionFailures.push(message);
        console.error(`   ❌ ${message}`);
      },
      timeouts,
    };

    // A page that brings its own dev server starts it before anything is filmed:
    // the boot cast has to exist before it can be replayed, and the app has to be
    // serving before the demo step reaches it. Failing here aborts the recording
    // rather than producing a full-length video of a connection refused.
    let service: RunningService | undefined;
    if (config.devServer && !shaped) {
      try {
        service = await startService(
          {
            // The page the demo step opens is the page worth warming — see
            // `warmUrl` in service.ts. The port comes from where the demo will
            // be reached, so a squatter there is caught before anything is
            // filmed. Config may still override either.
            warmUrl: config.demoUrl,
            port: Number(new URL(config.devServer.originUrl).port) || undefined,
            ...config.devServer,
          },
          {
            rootDir: this.rootDir,
            title: config.devServer.title,
          },
        );
      } catch (e) {
        const detail = e instanceof ServiceStartError ? `\n${e.tail}` : '';
        const error = `Dev server failed to start: ${e instanceof Error ? e.message : String(e)}${detail}`;
        // No browser to film this in; the log file is the only evidence.
        try {
          writeFailureLog(logsDir, buildFailureEvidence({ pageId: config.id, error, logs: logSources }));
        } catch {}
        return { success: false, filename: '', error, warnings: [] };
      }
    }

    const { browser, context, page } = await this.openStage(config.docUrl, config.docStorage, config.fakeMicWav, isLookB() ? { demoOrigin: config.demoUrl, docOnly: shaped || !!config.docOnly } : undefined);
    setTimelinePage(
      config.id,
      config.docUrl,
      shaped || isFlowV2()
        ? {
            ...(shape !== 'full' ? { shape } : config.docOnly && isFlowV2() ? { shape: 'doc' } : {}),
            level: findings!.KNOWN_ISSUE.has(config.id) ? 2 : 1,
            ...(isFlowV2() ? { findingFlow: 'v2' } : {}),
            ...(isLookB() ? { look: 'b' } : {}),
          }
        : undefined,
    );
    loadVoicePlan(this.rootDir, config.id, config.filename ?? config.id); // Notepad stays up for its voice-over

    // Console errors, page errors and failed backend requests, kept rather than
    // printed and forgotten. They go on the result so the summary and the
    // results file can show them next to the clip they belong to. Started at the
    // demo step, not here: the doc site's own console is not under test, and
    // it logs a dozen hydration errors of its own on every load.
    let console_: ReturnType<typeof captureConsole> | undefined;

    // Attach global dialog handler so unexpected alerts don't stall recordings
    page.on('dialog', async (dialog) => {
      console.log(`   [Dialog Event] "${dialog.message()}"`);
      await sleep(400);
      try {
        await dialog.accept();
      } catch {}
    });

    try {
      // ----------------------------------------------------
      // STEP 1: OFFICIAL DOC PAGE & HUMAN READING SCROLL
      // ----------------------------------------------------
      // AUTORECORDER §2b shapes A/B: doc (+ dead link | + terminal) (+ Notepad on level 1). No IDE,
      // no demo, no page action; the take is done after it.
      if (shaped) {
        await this.recordShapedTake(page, config, shape as 'doc' | 'doc-terminal', findings!, timeouts, warnings, logsDir, covered);
        recordSuccess = !recordError;
        throw new DocOnlyDone();
      }

      // A docOnly page has nothing after the doc read: no source worth
      // showing, no dev server, no route to drive. Hold on the page, then the
      // take is done -- and the taskbar click into VS Code is skipped, since
      // there is no VS Code segment to click into.
      if (config.docOnly) {
        await voiceGate('doc');
        mark('doc');
        const docNote = await this.showDocPage(page, config.docUrl, null, timeouts);
        if (docNote) warnings.push(docNote);
        console.log(`   📄 Page is doc-only (empty section). Pausing for viewing...`);
        await pause(config.docViewDurationMs ?? 6000);
        if (config.docOnlyAction) {
          // A doc-only finding: the page's action highlights the faulty text and types the note.
          mark('action');
          await repoActions.executePageAction(page, config, this.rootDir, ctx);
          if (actionFailures.length > 0) fail(actionFailures.join('; '));
        }
        console.log(`✅ Doc-only recording completed for ${config.id}.`);
        recordSuccess = !recordError;
        throw new DocOnlyDone();
      }

      await voiceGate('doc');

      mark('doc');
      const ideTabs = this.withVersionsTab([
        { filePath: config.ideFile, startLine: config.startLine, endLine: config.endLine, addedText: config.ideAddedText },
        ...(config.extraTabs ?? []),
      ]);
      let ideUrl: string | undefined;
      let ideOpened = false;
      // A combined failure video highlights its own evidence on level 2 too (AUTORECORDER §2a).
      const docsAfter = isLookB() && config.docsAfterDemo === true;
      const evidence = (isFlowV2() && covered.length) || docsAfter
        ? config.findingEvidence ?? all.FINDING_EVIDENCE[config.id] ?? []
        : docEvidenceFor(config.id, config.findingEvidence);
      try {
        ideUrl = await this.prepareIde(page, ideTabs, config.demoUrl, isLookB() ? this.lookBIde(config, ideTabs) : undefined);
      } catch (e) {
        console.warn(`   ⚠️ IDE prebuild failed, building it after the switch: ${diagnoseError(e, 'ide-simulation')}`);
      }
      const docNote = await this.showDocPage(
        page,
        config.docUrl,
        'vscode',
        timeouts,
        docsAfter ? evidence.filter((e: DocEvidenceItem) => e.after !== 'demo') : evidence,
        ideUrl
          ? async () => {
              await page.goto(ideUrl!, { waitUntil: 'commit', timeout: 20000 });
              ideOpened = true;
            }
          : undefined,
        isFlowV2() && covered.length && !docsAfter
          ? () =>
              showAlsoPages(page, covered, timeouts.docNavMs, (m) => {
                warnings.push(m);
                console.warn(`   ⚠️ ${m}`);
              })
          : undefined,
      );
      if (docNote) warnings.push(docNote);

      // ----------------------------------------------------
      // STEP 2: SHOW PROJECT CODE IN VS CODE IDE WITH SNIPPET SELECTION
      // ----------------------------------------------------
      await voiceGate('ide');
      mark('ide');
      let emulator = false;
      const hasExtraTabs = Boolean(config.extraTabs && config.extraTabs.length > 0);
      console.log(
        `\n💻 Step 2: Displaying Project Code in VS Code IDE (${config.ideFile}: lines ${config.startLine}-${config.endLine})...`,
      );
      try {
        await this.showIde(page, ideTabs, config.demoUrl, {
          dwellMs: hasExtraTabs ? 900 : 1100,
          clickTabs: true,
          preparedUrl: ideUrl,
          alreadyOpen: ideOpened,
        });

        // Emulator window (overlays/emulator-window.ts): VS Code stays up until the demo opens over it.
        emulator = emulatorDemo() && !service;
        // The page's servers in their terminal, on quickstart and finding pages only (`terminalBeat` overrides).
        const quickstart = /(^|\/)quickstart$/.test(config.docPath.split(/[?#]/)[0]);
        const finding = isFlowV2() || Boolean(all.FINDING_NOTES[config.id] || all.FINDING_EVIDENCE[config.id]) || all.KNOWN_ISSUE.has(config.id);
        if (!service && !isFast() && (config.terminalBeat ?? (quickstart || finding))) {
          await this.showRunningServers(page, config, ideTabs, logSources);
        }
        // Straight to the terminal when this page has a server to show starting;
        // otherwise back to the browser for the demo.
        const nextApp = service ? 'terminal' : 'chrome';
        if (!emulator) {
          console.log(`   🖱️ Switching to ${nextApp} via Windows 11 Taskbar...`);
          await clickTaskbarApp(page, nextApp);
        }
      } catch (e) {
        const msg = `IDE view failed: ${diagnoseError(e, 'ide-simulation')}`;
        fail(msg);
        console.error(`❌ ${msg}`);
        await sleep(600);
      }

      // ----------------------------------------------------
      // STEP 2b: THE DEV SERVER BOOTING, IN A TERMINAL
      // ----------------------------------------------------
      if (service) {
        mark('terminal', 'dev server boot');
        console.log(
          `\n⌨️  Step 2b: Replaying dev server boot (${service.bootSeconds}s to ready)...`,
        );
        try {
          await this.playCastInTerminal(page, {
            cast: compressCast(service.cast, {
              maxGapSec: config.devServer?.render?.maxGapSec ?? 0.8,
              speed: config.devServer?.render?.speed ?? 1.6,
            }),
            title: config.devServer?.title,
          });
          console.log(`   🖱️ Switching back to Chrome via Windows 11 Taskbar...`);
          await clickTaskbarApp(page, 'chrome');
        } catch (e) {
          // The server is up — that was proven before filming started — so a
          // failure here is the replay, not the project. Note it and carry on to
          // the demo rather than throwing away a recording of a working app.
          const note = `Dev server terminal replay: ${diagnoseError(e, 'cli-replay')}`;
          warnings.push(note);
          console.warn(`⚠️ ${note}`);
        }
      }

      // ----------------------------------------------------
      // STEP 3: FRONTEND DEMO PAGE & TAILORED ACTION EXECUTION
      // ----------------------------------------------------
      if (demoReady) await demoReady;
      if (emulator && !(await prepareEmulatorWindow(page))) console.warn('   ⚠️ emulator window: no frame from the device mirror yet');
      await voiceGate('demo');
      // Look B: the `demo` mark (its line) waits until the demo has painted. Until then the viewer still sees the
      // page before it: on CI a 5 s load had the line speak over VS Code (heap-asp1 surfaces, 2026-12-11).
      let demoMarked = false;
      const markDemo = (): void => {
        if (!demoMarked) mark('demo');
        demoMarked = true;
      };
      if (!isLookB() || emulator) markDemo();
      console.log(`\n🚀 Step 3: Opening Demo (${config.demoUrl})...`);
      console_ = captureConsole(page);
      try {
        if (emulator) {
          await clickTaskbarApp(page, 'emulator', () => showEmulatorWindow(page));
          // The page action holds the `result` line itself: the move to the phone's screen runs under it.
          onMark((label) => {
            if (label === 'result') void pointAtResult(page, Date.now() + Math.max(2500, Math.min(6000, voiceHoldMs('result')))).catch(() => {});
          });
        } else {
          // Belt-and-braces: paint the outgoing document dark so that even a slow
          // demo compile holds on a dark frame rather than anything bright.
          await page.evaluate(`
            (function() {
              document.body.style.backgroundColor = '#0f172a';
              document.body.style.transition = 'none';
            })()
          `).catch(() => {});

          // The demo origin is filmed in DEMO_COLOR_SCHEME (light by default); see there for why.
          // Applied on the navigation request, not now: the outgoing window keeps its own look.
          followDemoColorScheme(page, config.demoUrl);

          // Look B: already in the browser (a doc page in the frame): the hand clicks the localhost tab.
          if (isLookB() && (await frameShown(page))) await clickFrameTab(page, 'demo');
          const response = await page.goto(config.demoUrl, {
            waitUntil: 'domcontentloaded',
            timeout: timeouts.demoNavMs,
          });

          // A 404/500 used to sail through as a PASS -- the route simply did not exist.
          const status = response?.status() ?? 0;
          if (status >= 400 && config.demoMayError) {
            // Expected: the doc's code errors on this route. Film it; the page action continues.
            console.warn(`   ⚠️ Demo route returned HTTP ${status} (expected for this page: demoMayError).`);
            setV2LoadError(true);
          } else if (status >= 400) {
            throw new Error(
              `Demo route returned HTTP ${status} (${config.demoUrl})`,
            );
          }
        }

        // Our demo pages are App Router too, so React will delete the overlays
        // when it hydrates -- but the guard inside ensureOverlays re-attaches
        // them. No wait here: nothing scrolls this page, and if hydration has
        // already finished the probe would never fire and just burn its timeout.
        await ensureOverlays(page, emulator ? 'emulator' : 'chrome');

        // Wait for page body and chat element readiness
        console.log(`   ⏳ Waiting for Next.js compilation & React hydration to settle...`);
        await page.waitForSelector('body', { timeout: 10000 }).catch(() => {});

        // Next.js dev refuses its own chunks when the page is opened on a host
        // it does not list -- 127.0.0.1 instead of localhost, typically. The
        // page paints from the server render, React never hydrates, and the
        // take then spends two minutes retyping into a composer that cannot
        // submit. The 403s are on the console the moment the page loads, so
        // say what happened now rather than "agent never responded" later.
        const blocked = console_?.entries.find(
          (e) => /\/_next\/static\/.*(403|ERR_ABORTED)/.test(e.text) || /Blocked cross-origin/i.test(e.text),
        );
        if (blocked) {
          throw new Error(
            `Next.js dev server refused its own chunks (${blocked.text.slice(0, 120)}). ` +
              `The page will never hydrate. Open the frontend on the host Next lists as Local -- ` +
              `usually http://localhost:<port>, not 127.0.0.1 -- or add the host to allowedDevOrigins in next.config.`,
          );
        }
        // No .catch() here: if the demo never renders an interactive surface there
        // is nothing to record, and that must fail rather than warn.
        if (isV2BuildLoadError()) {
          // v2 `build`, the route crashed on load: no chat will come. Only wait for the error overlay (short).
          await page.waitForSelector('nextjs-portal', { state: 'attached', timeout: 5000 }).catch(() => {});
          markDemo();
          await sleep(800);
        } else if (config.demoMayError) {
          if (isFlowV2() && shape === 'build') {
            const w = `shape build: the demo route answered HTTP ${status} (no load error); the build may pass now, waiting for the chat as usual`;
            warnings.push(w);
            console.warn(`   ⚠️ ${w}`);
          }
          // The route may never render a chat: settle on whatever it shows (usually the error overlay).
          markDemo();
          await page.waitForSelector(SELECTORS.chatReady, { state: 'visible', timeout: 15000 }).catch(() => {});
          await sleep(1000);
        } else {
          await page.waitForSelector(SELECTORS.chatReady, {
            state: 'visible',
            timeout: timeouts.chatReadyMs,
          });
          // Two frames: the chat is on screen, not only in the DOM.
          await page.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))').catch(() => {});
          markDemo();
          await pointAtDemoFocus(page, Date.now() + 1800); // look B, page with `demoFocus`: the area the demo line names
          await sleep(config.demoFocus ? 200 : 1000);
          await dismissNextIssues(page, console_?.entries);
        }

        // Dispatch specific demo actions
        await startUiLog(page);
        await startRunWatch(page);
        setExpectUi(config.expectUi);
        // v2 (AUTORECORDER §2c): a server's error terminal comes after `result` and before Notepad. The
        // page action calls beforeNotepad(); it shows only when a server printed an error this take.
        if (isFlowV2()) {
          armBeforeNotepad(async (p) => {
            // Same rule as the old end-of-take terminal: only a take that is failing gets one (a passing
            // take on a Next.js repo showed the dev server's routine warning, pilot 2026-12-07).
            const breakingNow = distinctErrors(breakingErrors(console_?.entries ?? []));
            if (!actionFailures.length && !breakingNow.length) {
              console.log('   🖥️  v2: the take has not failed, no terminal before the note');
              return;
            }
            const err = actionFailures.join('; ') || `The app threw during the take: ${breakingNow[0]}`;
            await this.showFailureEvidence(p, config.id, err, console_?.entries ?? [], logSources, logsDir, config.demoUrl, {
              beforeOpen: async () => {
                await voiceGate(SERVER_ERROR_MARK);
                mark(SERVER_ERROR_MARK, err.slice(0, 160));
              },
              holdMs: () => Math.max(2500, voiceHoldMs(SERVER_ERROR_MARK)),
            });
            if (isLookB()) preNoteEnd = timelineNow();
          });
        }
        // Look B: the `action` line only once the chat is really ready to type into (a route or the agent
        // endpoint still compiling on CI took 12-19 s after the mark, rollout 2026-12-10); the hand stays
        // busy meanwhile. The repo action's own readiness wait then returns at once.
        if (isLookB() && !isV2BuildLoadError()) {
          let ready = false;
          const readyWait = waitForPageReady(page, { label: `${config.id} (before the action line)` }).finally(() => {
            ready = true;
          });
          while (!ready) {
            await idleDrift(page);
            await sleep(200);
          }
          await readyWait;
          await pointAtDemoFocus(page, Date.now() + voiceHoldMs('demo'));
        }
        await voiceGate('action');
        mark('action');
        await repoActions.executePageAction(page, config, this.rootDir, ctx);
        await checkExpectUi(page, 'end');
        // Look B: the server-error terminal and the also segment even when the page action never reached
        // its (no-op) note; no-op when the action already ran them.
        if (isLookB() && !all.KNOWN_ISSUE.has(config.id)) await beforeNotepad(page); // level 1 only, as the note would be

        if (actionFailures.length > 0) {
          throw new Error(actionFailures.join('; '));
        }

        console.log(`✅ Demo execution completed for ${config.id}.`);
        await pause(isFlowV2() ? 300 : 1500); // v2: no fixed beat after the demo (the voice holds it)
      } catch (e) {
        markDemo(); // the demo never painted: its line plays over what it shows
        await checkExpectUi(page, 'end').catch(() => {}); // no-op when the action already ended
        const msg = `Demo step failed: ${diagnoseError(e, config.demoUrl)}`;
        fail(msg);
        console.error(`\n❌ [Demo Failure on ${config.id}]:\n${msg}\n`);
        if (isLookB() && !all.KNOWN_ISSUE.has(config.id)) await beforeNotepad(page).catch(() => {}); // look B level 1: the server-error terminal (no-op when shown)
        await sleep(isFlowV2() ? 300 : 1000); // v2: no dead second after the Notepad close
      }

      // ----------------------------------------------------
      // STEP 4 (look B, `docsAfterDemo`): BACK TO THE DOCS: WHY IT BREAKS, AND THE COVERED PAGES
      // ----------------------------------------------------
      if (docsAfter && !page.isClosed()) {
        console_?.stop(); // the docs site's own errors are not this app's
        await showDocsAfterDemo(page, {
          docUrl: config.docUrl,
          evidence: evidence.filter((e: DocEvidenceItem) => e.after === 'demo'),
          covered,
          docNavMs: timeouts.docNavMs,
          warn: ctx.warn,
        });
        docsEnd = timelineNow();
      }

      recordSuccess = !recordError;
    } catch (err: any) {
      if (!(err instanceof DocOnlyDone)) {
        recordError = err?.message || String(err);
        recordSuccess = false;
        console.error(`❌ Recording error for ${config.id}:`, recordError);
      }
    } finally {
      onMark(null);
      console_?.stop();

      // The app throwing is a failure, not a footnote. It used to become one
      // warning line, so a page that crashed mid-take still reported PASS*.
      const breaking = distinctErrors(breakingErrors(console_?.entries ?? []));
      if (!recordError && breaking.length > 0) {
        recordError =
          `The app threw during the take (${breaking.length} distinct error(s)), first: ${breaking[0]}`;
        recordSuccess = false;
        console.error(`\n❌ [Page error on ${config.id}]: ${recordError}\n`);
      }

      // A failed take ends with the person opening a real terminal and reading
      // this repo's server logs in it (tail / grep, typed live; see
      // failure-terminal.ts). The diagnosed error, the browser console and the
      // log slices go to videos/logs/<id>.error.log. Never lets an evidence
      // problem hide the original failure.
      // v2 `build` (bug 2026-12-08, heap-oap3 clf-headless-ui): the build passed, so no `build-error` mark and
      // its line drops. Never faked: say so loudly (the finding may work now; re-check it or set shape full).
      if (isFlowV2() && shape === 'build' && timelineMarks().some((m) => m.label === 'demo') && !timelineMarks().some((m) => m.label === 'build-error')) {
        const w = 'shape build: no build error was shown this take (the build passed?): its build-error line is dropped; re-check the finding or set shape full';
        warnings.push(w);
        console.warn(`   ⚠️ ${w}`);
      }
      // Look B: still on the demo while the last lines (result `+`, closing) play: the hand stays on the answer.
      if (isLookB() && !page.isClosed()) {
        const ve = voiceEndS();
        const onDemo = await page.evaluate(() => location.href).then((u) => u.startsWith(new URL(config.demoUrl).origin) && !u.includes('/__autorecord')).catch(() => false);
        if (ve != null && onDemo) await demoHoldMotion(page, Date.now() + Math.round((ve + 0.3 - timelineNow()) * 1000));
      }
      await voiceTail().catch(() => {}); // the last line (e.g. a level-2 demo ending) plays out
      // v2 level 2 (no Notepad): the clip ends ~0.8 s after the closing line, not after the action's tail.
      if (isFlowV2() && timelineMarks().some((m) => m.label === 'result' || m.label === 'build-error') && !timelineMarks().some((m) => m.label === 'notepad')) {
        const ve = voiceEndS();
        let cut = ve;
        // Look B: never inside the server-error terminal's hold either.
        if (isLookB() && preNoteEnd != null && cut != null) cut = Math.max(cut, preNoteEnd);
        if (docsEnd != null && cut != null) cut = Math.max(cut, docsEnd); // nor inside the docs shown after the demo
        setV2TailCut(cut != null ? cut + 0.8 : null);
      } else setV2TailCut(null);
      if (recordError) {
        mark('failure', recordError.slice(0, 160));
        // v2: never an end-of-take terminal. The only terminal is the voiced `server-error` one before
        // Notepad (beforeNotepad); a level-2 take (no Notepad) or a take that failed before the note gets
        // the error log only (an unvoiced terminal here was 10-27 s of silence, rollout 2026-12-07).
        if (isFlowV2() && !beforeNotepadRan()) console.log('   🖥️  v2: no end-of-take terminal (error log only)');
        await this.showFailureEvidence(page, config.id, recordError, console_?.entries ?? [], logSources, logsDir, config.demoUrl, {
          logOnly: isFlowV2(),
        });
      }
      armBeforeNotepad(null);

      finalSavedFilename = await this.closeStage(
        browser,
        context,
        page,
        config.filename ?? config.id,
        recordSuccess,
      );

      // Always, including on the failure paths above: a dev server left running
      // holds its port, and the next page in the run would find it occupied and
      // silently record against the previous package manager's app.
      if (service) {
        console.log(`   🛑 Stopping dev server...`);
        await service.stop();
      }
    }

    const consoleErrors = distinctErrors(console_?.entries ?? []);
    if (consoleErrors.length > 0) {
      warnings.push(
        `Browser console: ${consoleErrors.length} distinct error(s), first: ${consoleErrors[0]}`,
      );
    }

    return {
      success: recordSuccess,
      filename: finalSavedFilename,
      error: recordError,
      warnings,
      consoleErrors,
    };
  }
}
