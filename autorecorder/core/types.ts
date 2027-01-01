import { type Page } from 'playwright';
import { PROJECT, demoUrlFor, docUrlFor } from '../config/project.config';
import { type ServiceDefinition } from './cli/service';
import { type IdeTabConfig } from './ide/generator';
import { type ExpectUi } from './ui-log';
import { pagePrompts } from './prompt-style';

export { type IdeTabConfig, type ExpectUi };

/**
 * A dev server this page's demo needs, and which the recording shows starting.
 *
 * When present, the engine boots it before filming, replays its boot in a
 * terminal window between the IDE and the demo, points the demo at
 * `originUrl`, and kills it afterwards. The terminal segment is therefore the
 * actual process serving the app in the next segment.
 */
export interface PageDevServer extends ServiceDefinition {
  /** Where the demo is reached once this is up, e.g. `http://localhost:3101`. */
  originUrl: string;

  /**
   * Path to open on that origin. Defaults to `/`.
   *
   * A scaffolded starter is a different application from this repo's frontend —
   * it has its own routes and none of this project's `demoSuffix` convention —
   * so its URL is built from the origin and this, not from `route`.
   */
  demoPath?: string;

  /** Terminal title-bar text. Defaults to the command line. */
  title?: string;

  /** Pacing for the boot replay. A cold compile is mostly waiting. */
  render?: { maxGapSec?: number; speed?: number };
}

/**
 * What an adaptation writes in `config/pages.config.ts`.
 *
 * Deliberately smaller than PageRecordConfig: URLs and filenames are derived
 * rather than repeated, so no entry can drift onto another framework's docs and
 * the video numbering always matches nav order.
 */
export interface PageDefinition {
  /** CLI id, also the `--<id>` flag. Must be unique. */
  id: string;

  /** Human title for logs and the summary table. */
  name: string;

  /** Video filename stem: `<videoPrefix>-<NN>-<videoName>.webm` (or .mp4). */
  videoName: string;

  /**
   * Replaces the derived `<NN>-<videoName>` stem with this, after the prefix.
   *
   * For pages that belong to a numbered *set* rather than to the doc-nav order —
   * the per-package-manager videos, where the three files of one manager's set
   * need to sort together and be readable as a set. Leave unset everywhere else,
   * so nav order keeps naming the files.
   */
  videoFile?: string;

  /** Appended to `PROJECT.docBaseUrl`. Query strings are fine. */
  docPath: string;

  /** Appended to `PROJECT.frontendUrl`, then `PROJECT.demoSuffix`. */
  route: string;

  /** Repo-relative source file the simulated IDE shows. */
  ideFile: string;
  /** Error clips: exact text of a line in `ideFile` the tester added because the doc page did not give it (see IdeTabConfig.addedText). */
  ideAddedText?: string | string[];

  /** Inclusive highlight range in `ideFile`. Guarded by `npm run doctor`. */
  startLine: number;
  endLine: number;

  /** Extra IDE tabs to switch through, each with its own range. */
  extraTabs?: IdeTabConfig[];

  /**
   * Prompt to send. For multi-turn pages this is the first one. Typed the way a person would: lowercase,
   * no punctuation (core/prompt-style.ts, applied by `definePages`).
   */
  prompt: string;

  /** Ordered prompts for pages driving several turns or tabs. */
  prompts?: string[];

  /** Send `prompt` / `prompts` exactly as written: only when the simple form changes what the page does. */
  exactPrompt?: boolean;

  /** Reading pause after the reply finishes streaming. */
  waitAfterPromptMs?: number;

  /**
   * Boot a dev server for this page, and show it booting.
   *
   * Omit for pages that run against the repo's own frontend — which is all of
   * them, apart from the package-manager matrix, where each scaffold is its own
   * app on its own port.
   */
  devServer?: PageDevServer;

  /**
   * This page's `ideFile` does not exist until the CLI pipeline has run.
   *
   * The doctor must not fail on a matrix page before the scaffold has been
   * created and distributed — the files genuinely are not there yet — but it
   * still says so, because a missing file at record time is a real problem.
   */
  generated?: boolean;

  /**
   * Only record the doc page -- no IDE, no demo. For a doc section that is
   * an empty stub: there is no source worth showing and no route to drive,
   * and the take is the doc read on camera.
   */
  docOnly?: boolean;

  /**
   * Error clips: faulty doc text to drag-select and hold in the doc step, before the IDE (one
   * `evidence` mark each). Overrides what the repo registered with `registerDocEvidence`. Leave
   * unset on ✅ pages.
   */
  findingEvidence?: { text: string; caption?: string; clickTab?: string }[];

  /**
   * Clip shape for a ❌/⚠️ page (AUTORECORDER §2b). Default `full`: doc → IDE → demo (→ Notepad
   * from the page action), unchanged.
   * - `doc` (shape A): the doc with its `evidence` highlights only, then `docLink` (when set), then
   *   on level 1 the Notepad note. No IDE, no demo, no page action.
   * - `doc-terminal` (shape B): the doc with its `evidence`, then a terminal running
   *   `terminalCommand` (real shell, real output; `terminal` mark), then on level 1 the Notepad note.
   *   No IDE, no app, no page action.
   * - `build` (compile/build-error, v2 finding flow only, AUTORECORDER §2c): recorded as `full`
   *   (doc → evidence → IDE → versions → demo → Notepad), but the demo's result is the compile
   *   error: the page action breaks the build with the doc's code and calls `showBuildError()`
   *   (core/finding-flow.ts) once the overlay / terminal shows it (voiced `build-error` mark).
   * Evidence: `findingEvidence`, else the page's `finding.evidence` in assignment.json (both levels).
   * Level and note: the page's `finding` in assignment.json (core/findings.ts).
   */
  shape?: 'doc' | 'doc-terminal' | 'full' | 'build';

  /**
   * Opt-in trial (owner, 2026-12-07; AUTORECORDER §2c): `'v2'` films this ❌/⚠️ page with the v2
   * finding flow (core/finding-flow.ts): no doc skim, the `evidence` line starts before a quick
   * travel to each spot, no fixed pauses after `result`, a `waiting` line on slow replies, and the
   * server-error terminal before Notepad. Unset = today's flow. Shape `full` only.
   */
  findingFlow?: 'v2';

  /**
   * Opt-in desktop style of the clip (owner, 2026-12-10; core/look.ts). `'b'`: a browser window frame
   * (tabs + toolbar) over the doc and demo, the demo opened as a "localhost" tab, a different taskbar
   * style, a busier VS Code (terminal panel, more tabs, the real frontend package.json for the
   * `versions` line), no Notepad (the clip ends like a level-2 v2 clip after `result` / the
   * `server-error` terminal / the last `evidence` / `also`), small cursor changes. Always the v2
   * finding flow; not on shape `doc-terminal`. Unset = today's look, unchanged.
   */
  look?: 'b';

  /**
   * Look B, full shape: after the demo the hand goes back to the docs tab, shows the evidence marked
   * `after: 'demo'` (why it breaks) and then the covered pages of a combined failure video (the `also`
   * segment, which then leaves the doc step). Unset = the covered pages stay in the doc step.
   */
  docsAfterDemo?: boolean;

  /**
   * Look B: CSS selector of the area of the app the voice talks about. The hand points at it while the
   * `demo` line plays, and goes there once on the `result` line and rests.
   */
  demoFocus?: string;

  /**
   * Look B: the exact spot in the `demoFocus` area, as fractions of its width and height (0-1). In the Android
   * emulator window: the spot in the phone's screen. Unset = a free point in or beside the area.
   */
  demoFocusAt?: { x: number; y: number };

  /**
   * A few seconds of the running servers' terminal window between the IDE and the demo (AUTORECORDER §1).
   * Unset = on quickstart pages and ❌/⚠️ finding pages, off on the rest; `false` / `true` overrides.
   */
  terminalBeat?: boolean;

  /** Look B: show the IDE's terminal panel. Only for a page whose finding shows in the terminal; default closed. */
  ideTerminal?: boolean;

  /**
   * Shape `doc`: a URL the doc links to for a required piece, opened after the doc so its 404
   * shows (`dead-link` mark, plus a `dead-link` checkpoint ok when it answers HTTP >= 400).
   */
  docLink?: string;

  /** Shape `doc-terminal`: the doc's own command, pasted into the terminal and run as is. */
  terminalCommand?: string;

  /** Shape `doc-terminal`: where the command runs, relative to the repo root (default: the root). */
  terminalCwd?: string;

  /** Shape `doc-terminal`: how long to wait for the command to finish (default 180000). */
  terminalTimeoutMs?: number;

  /** How long to hold on the doc page when `docOnly` (defaults to 6000ms). */
  docViewDurationMs?: number;

  /**
   * With `docOnly`: run the page's action after the doc read (no IDE, no demo), e.g. a doc-only
   * finding clip that highlights the faulty text and types the Notepad note. The action gets the
   * doc page as it was left; a `ctx.fail` from it fails the take like a demo failure would.
   */
  docOnlyAction?: boolean;

  /**
   * The demo route is expected to error as published (it doesn't compile, or Next shows a full-page
   * error such as "Blocking Route"). The take does not stop on an HTTP 4xx/5xx and does not wait for
   * the chat to render: it settles on whatever the route shows (the Next error overlay), then runs the
   * page's action, which films the error and goes on to the doc evidence and Notepad note.
   */
  demoMayError?: boolean;

  /**
   * localStorage entries set on every page of the take before the doc loads, e.g. the docs site's
   * persisted tab choice (`{ "shell-docs.tab.frontend_framework": "angular" }`) so a page whose
   * code sits behind a framework tab opens on that tab, as it would for a reader who picked it.
   */
  docStorage?: Record<string, string>;

  /**
   * Voice pages: a wav (path relative to `autorecorder/`) played as the browser's microphone, so
   * the demo clicks the real mic button and speaks the prompt. Only this page's take gets a
   * Chromium launched with fake-media flags and microphone permission; every other page keeps
   * the shared browser and its launch flags unchanged.
   */
  fakeMicWav?: string;

  /** Per-page overrides of the recorder's fixed waits. See `RecorderTimeouts`. */
  timeouts?: Partial<RecorderTimeouts>;

  /**
   * The take, as data. Pages whose handler was "send the prompt, rest the
   * cursor on the thing under test, check it rendered" describe that here and
   * use the standard handler; a bespoke handler in actions/ is only for pages
   * whose failure diagnosis needs code (A2UI's two reasons, the write page's
   * button-first flow).
   */
  demo?: DemoScript;

  /**
   * UI the page should show once the agent has answered (owner, 2026-11-25). Checked when the reply
   * finishes and again when the page action ends; one checkpoint `ui:<name>` each (ok / false, with
   * the time it was first seen and a keyframe). `expectUiFor('interrupt')` etc. give templates
   * (core/ui-log.ts). Logging only: a miss is a failed checkpoint, the take still films.
   */
  expectUi?: ExpectUi[];
}

/** A place to rest the cursor: a selector (first visible match) or fixed coordinates. */
export type DemoGlideTarget =
  | string
  | { selector: string; beatMs?: number; offset?: { x: number; y: number } }
  | { x: number; y: number; beatMs?: number };

/** A verdict on what the page shows once the reply is in. */
export interface DemoCheck {
  /** Playwright selector; `text=...` allowed. First match unless `last` is set. */
  selector: string;
  last?: boolean;
  /** Pass when the element's text contains every entry (case-insensitive). */
  contains?: string | string[];
  /** Pass when the element is NOT visible. */
  absent?: boolean;
  /** Pass when the element's enabled state matches. */
  enabled?: boolean;
  timeoutMs?: number;
  /** A failed check is a defect (`fail`) or a note on the clip (`warn`, default). */
  severity?: 'fail' | 'warn';
  /** Logged on a pass. */
  ok?: string;
  /** Reported on a miss. `{found}`/`{total}` expand for `contains` lists; `{text}` is what was read. */
  message: string;
}

export interface DemoScript {
  /** Before the prompt: rest on these, in order. Missing targets are skipped. */
  before?: DemoGlideTarget[];
  /** Composer submit timeout. */
  sendTimeoutMs?: number;
  /** Capture the browser alert the prompt provokes; `missing` is the warning if none fires. */
  alert?: { missing: string };
  /**
   * After the prompt: the thing under test. Waited for, then rested on. If
   * `required` is set and it never renders, that message is the take's defect.
   */
  render?: { selector: string; last?: boolean; timeoutMs?: number; beatMs?: number; required?: string };
  /** Click this once `render` (or the prompt) is done, then wait for the follow-up reply. */
  click?: { selector: string; missing: string; beatMs?: number };
  /** After the prompt, before the reply finishes: rest on these, in order. */
  glideTo?: DemoGlideTarget[];
  /** Once the reply has finished. */
  checks?: DemoCheck[];
}

/** A page definition with everything resolved. What the engine consumes. */
/** A page definition with everything resolved. What the engine consumes. */
export interface PageRecordConfig extends PageDefinition {
  docUrl: string;
  demoUrl: string;
  filename: string;
  /** 1-based position in the registry, used for the filename index. */
  order: number;
}

/**
 * Resolves declarative page definitions into what the engine runs.
 *
 * Called once by `config/pages.config.ts`; nothing else should build a
 * PageRecordConfig by hand, or the derived-URL guarantee stops holding.
 */
export function definePages(defs: PageDefinition[]): PageRecordConfig[] {
  return defs.map((def, i) => {
    const order = i + 1;
    return {
      ...def,
      ...pagePrompts(def),
      order,
      docUrl: docUrlFor(def.docPath),
      demoUrl: def.devServer
        ? `${def.devServer.originUrl.replace(/\/$/, '')}${def.devServer.demoPath ?? '/'}`
        : demoUrlFor(def.route),
      filename: def.videoFile
        ? `${PROJECT.videoPrefix}-${def.videoFile}`
        : `${PROJECT.videoPrefix}-${String(order).padStart(2, '0')}-${def.videoName}`,
    };
  });
}

/**
 * How a page handler reports what it saw, so the summary sees it too.
 *
 * Before this, a handler that noticed "the weather card never rendered" could
 * only `console.log` it. The run still printed `[PASS]` with no asterisk, and
 * the results file carried nothing. `warn` puts the note on the result as `PASS*`;
 * `fail` marks the recording failed once the handler returns, so the clip is
 * still filmed to the end and still saved as evidence.
 */
export interface ActionContext {
  /** The clip is usable but something the doc promises was not observed. */
  warn: (message: string) => void;
  /** The feature under test did not work. The recording finishes, then fails. */
  fail: (message: string) => void;
  /** Resolved timeouts for this page. */
  timeouts: RecorderTimeouts;
}

/**
 * Every fixed wait in the recorder, in one place.
 *
 * These used to be literals scattered through `core/`, and the yarn demo
 * failed on exactly one of them: a cold turbopack compile overran the 45s
 * demo navigation budget. Defaults live in `core/timeouts.ts`; a project sets
 * `PROJECT.timeouts` and a page sets `timeouts` to override.
 */
export interface RecorderTimeouts {
  /** Loading the external doc page. */
  docNavMs: number;
  /** Loading the demo route. First hit on a dev route compiles it. */
  demoNavMs: number;
  /** Chat surface visible after the demo route loads. */
  chatReadyMs: number;
  /** A reply *starting* after the prompt is sent. */
  replyStartMs: number;
  /** A reply finishing once it has started. */
  replyStreamMs: number;
  /**
   * After the agent run has ended (run-watch.ts), how long the screen may stay unchanged before
   * the reply wait gives up instead of sitting out replyStartMs / replyStreamMs. Default 8000.
   */
  runQuietMs?: number;
}

export type PageActionHandler = (
  page: Page,
  config: PageRecordConfig,
  rootPath: string,
  ctx: ActionContext,
) => Promise<void>;
