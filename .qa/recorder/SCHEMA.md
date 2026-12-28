# Per-clip evidence (schema 2)

Every recorded clip `<clip>.webm` gets three files beside it. They are written by
`core/timeline.ts` and are **logging only**: nothing that produces them changes what the
doc code does, retries anything, hides an error, or puts anything on screen.

| File | What |
|---|---|
| `<clip>.timeline.json` | Segments (`marks`), expectations (`checkpoints`), screenshots index (`keyframes`) |
| `<clip>.events.jsonl` | Everything that happened, one JSON object per line |
| `<clip>.frames/NNN-<label>.jpg` | Viewport screenshots, one per mark and per checkpoint |

`t` everywhere is **seconds from the start of the video, one decimal**. The clock starts when
the recorded page is created, which is when Playwright starts the video.

## 1. `<clip>.timeline.json`

```json
{
  "schema": 2,
  "clip": "LANGGRAPH-react-04-UseInterrupt",
  "video": "LANGGRAPH-react-04-UseInterrupt.webm",
  "durationS": 121.4,
  "recordedAt": "2026-11-07T16:40:00.000Z",
  "page": { "slug": "use-interrupt", "docUrl": "https://docs.copilotkit.ai/...", "shape": "doc", "level": 1 },
  "marks": [{ "t": 0, "label": "doc", "detail": "optional" }],
  "checkpoints": [
    { "t": 40.2, "label": "interrupt", "expect": "interrupt prompt visible", "observed": "Tomorrow 2:00 PM", "ok": true }
  ],
  "keyframes": [{ "t": 34.0, "label": "demo", "file": "LANGGRAPH-react-04-UseInterrupt.frames/003-demo.jpg" }]
}
```

- `schema` — `2`. Schema 1 files are `{clip, marks}` only; `marks` is unchanged, so a schema-1
  reader still works.
- `durationS` — time of the `end` mark (the page closes, and the video ends, right after). Clamped
  to the saved video's real length (ffprobe): no mark or keyframe sits past the file's end (owner, 2026-11-25).
- `trimmedHeadS` — optional (2026-11-27): seconds cut off the start of the video at save time
  (`core/trim-head.ts`: the still doc page before the first cursor move, kept to ~1 s). Every `t`
  in `marks`, `checkpoints`, `keyframes` and `<clip>.events.jsonl`, and `durationS`, were already
  shifted back by it (negatives clamp to 0), so all times match the trimmed file. Absent = no trim.
- `recordedAt` — ISO-8601, when the clock started.
- `page.slug` — page id from `config/pages.config.ts` (CLI flows: the flow id). `docUrl` is absent
  when the take had no doc page.
- `page.shape`, `page.level` (on doc-shaped takes, AUTORECORDER §2b, and on every v2 take, §2c; a v2
  full take writes `level` only, a v2 `build` take `shape: "build"`): `shape` is `doc`,
  `doc-terminal` or `build`, copied from the page config's `shape` (the one source of a page's shape; absent =
  `full`), and `level` is the page's finding level from `assignment.json` (1, or 2 = `KNOWN_ISSUE`).
  Old-flow full takes write neither. `checks/checks.py` reads them to pick the required segments; `tools/gate.py`
  reads the same config `shape` through `evidence_check.mjs --dump`.
- `page.findingFlow` — `"v2"` only on a take of a page with `findingFlow: 'v2'` (opt-in trial,
  AUTORECORDER §2c); absent otherwise. `narrate.py fit` adds its `voiceSync` verdict only for those.
- `page.look` — `"b"` only on a take of a page with `look: 'b'` in its pages.config entry (owner,
  2026-12-10; `core/look.ts`); absent otherwise. Such a take is always v2 (`findingFlow: "v2"` is
  written too) and has **no Notepad**: the recorder never writes `notepad` / `notepad-closed` marks for
  it, even when a page action calls `mark('notepad')`. Mark order: full / build shape: `doc` →
  `evidence`… → `ide` → `added`… → `versions` → `demo` → `action` → `sent` → (`waiting`) → `result`
  (build: `build-error`) → (`server-error`, only when a server printed an error)
  → (`failure`) → `end`, and the saved clip is cut ~0.8 s after the last voice line, never before the
  `server-error` terminal's hold (`trimClipTail`). Shape `doc`: `doc` → `evidence`… →
  (`dead-link`) → `end`. The `versions` mark opens the repo's real frontend
  `package.json` (its `@copilotkit/*` dependency lines drag-selected) instead of `VERSIONS.md` when there
  is one. Voice placement (`core/voice.ts`): on a look-B take only, a `+` line whose previous line was
  dropped (its optional mark never fired, e.g. `server-error`) re-attaches to the last placed line;
  narrate.py applies the same rule keyed on `page.look`.
- Narration scripts may carry a top-level `"speed"`; the recorder only uses saved audio whose metadata
  `speed` matches it (metadata without `speed` = 1.0).
- `marks` — in time order. Repeats are allowed; narration addresses the n-th one as `label#n`
  (1-based, e.g. `demo#2`).
- `checkpoints` — in time order. `observed` is the text the probe read (trimmed, ≤ 500 chars),
  `"true"`/`"false"` for a yes/no probe, or `null` when the thing was missing. `ok` is the probe's
  own judgement. **It is evidence, not the verdict**: the page's PASS/FAIL is still what the
  handler reported through `ctx` (`videos/RECORD_RESULTS.json`).
- `keyframes` — in time order; `file` is relative to the timeline's folder. A keyframe's `t` is
  when the shot was taken, which for segment marks is a little after the mark (below).

### Mark labels

| Label | When |
|---|---|
| `doc` | Doc page segment starts (navigation to docs.copilotkit.ai) |
| `ide` | Simulated VS Code segment starts |
| `terminal` | A terminal replay starts (dev-server boot, or a CLI-flow segment; `detail` = title), or, on a `doc-terminal` take, the live terminal running the page's `terminalCommand` (`detail` = the command) |
| `dead-link` | `doc` take with a `docLink`: the linked URL opens so its 404 shows (`detail` = the URL) |
| `demo` | Demo segment starts. Repeats when a scripted take opens another route (`detail` = path) |
| `action` | The page handler starts driving the demo (just after `demo`, once the chat is ready) |
| `click` | A notable single click inside a handler (Frontend Cards) |
| `sent` | The prompt went out (`sendPrompt`, React Native `runAndroidChat`); `sent#2` for a second prompt |
| `waiting` | React Native only: once, ~8 s after the send while the screen is unchanged |
| `result` | The reply was judged: finished, given up on, or never came (`waitForAgentResponseCompletion`, `runAndroidChat`) |
| `error` | A run-error banner was detected; the clip opens its details next |
| `added` | (owner, 2026-11-25) One block of code the doc never gives drag-selected in the IDE (`ADDED:`-tagged lines, or a legacy `addedText` line); `detail` = `<file>: <first line>`. Inside the `ide` segment, one per block (`added`, `added#2` ...); the selection is held until that mark's narration line has finished (~2 s without audio) |
| `evidence` | One faulty doc text drag-selected and held (`detail` = the text); one per spot. Emitted by the engine's doc step (after `doc`, before `ide`) for pages with finding evidence; after the demo for items with `after: 'demo'` on a `docsAfterDemo` page; older repo actions may still emit it after the demo |
| `notepad` | Notepad opens and the note is typed |
| `notepad-closed` | Notepad closed |
| `failure` | The take failed; the error terminal (failure evidence) follows (`detail` = error, ≤ 160 chars). v2 finding flow: only the error log follows (never an end-of-take terminal) |
| `build-error` | (v2 shape `build` only, AUTORECORDER §2c) the compile/build error is on screen (overlay or terminal); voiced, `detail` = the error |
| `server-error` | (v2 finding flow only, AUTORECORDER §2c) a server printed an error this take: its terminal opens after `result` and before Notepad (`detail` = the take's error). Voiced; distinct from `terminal`, which is the dev-server boot replay or a `doc-terminal` command |
| `also` | (v2, combined failure video, AUTORECORDER §2a) one per covered `sameAs` page (`also`, `also#2` ...), in the doc step after the main page's own `evidence` marks and before `ide` (look B page with `docsAfterDemo`: after `result`, under a second `doc` mark): its link in the docs sidebar is clicked and its evidence highlighted; `detail` = `<page id>: <label>`. Each has its own voice line |
| `also-end` | the `also` segment ended (unvoiced) |
| `end` | Last mark, just before the page closes |

Consumers should treat unknown labels as opaque rather than reject them.

### Checkpoint labels used by the LangGraph actions

| Label | Expectation |
|---|---|
| `reply` | An assistant reply rendered (observed = last assistant message text) |
| `interrupt` | The interrupt UI is visible (time-slot button / interrupt form) |
| `tool` | A tool's effect is visible (background changed, notes panel written, sub-agent calls logged) |
| `card` / `surface` | An activity card / generative-UI surface rendered |
| `text` / `done` | Scripted waits: a text appeared / a progress label went away |
| `inspector` | The web inspector is present / a pane opened |
| `error` | Run-error details are readable (observed = banner text) |
| `evidence` | The defect text was found on the doc page (observed = the element's text, null = not found) |
| `dead-link` | (`doc` takes with a `docLink`) the linked page is missing: observed = its HTTP status, ok when >= 400 |
| `render` | (standard take) the page's `demo.render` selector rendered |
| `ui:<name>` | (owner, 2026-11-25) one per `expectUi` entry of the page: ok when that UI piece was visible when the reply finished or when the page action ended; `t` = the first time it was seen (else when the action ended), `observed` = its name / text |

## 2. `<clip>.events.jsonl`

One JSON object per line, sorted by `t` (ties keep the order they happened in). Every object has
`t` and `kind`:

| `kind` | Other fields |
|---|---|
| `action` | `action` (`click` / `scroll` / `type` / `select` / `select-text` / `key` / `submit`), `target` (locator description, selector, `taskbar:<app>`, `notepad`, or the text scrolled to), `result` (`ok` / `error`), `error` when it failed, plus `text` / `value` / `pixels` / `attempt` where relevant |
| `console` | `level` (`log`, `info`, `warning`, `error`, `debug`, ...), `text`, `source` (`url:line`, when known) |
| `pageerror` | `message`, `stack` (uncaught exceptions in the page) |
| `network` | `method`, `url`, `status` (HTTP status ≥ 400, or `null` for a failed request with `error`, e.g. `net::ERR_ABORTED`). Successful requests are not logged |
| `navigation` | `url` (main frame only) |
| `mark` | `label`, `detail` — same as in the timeline |
| `checkpoint` | `label`, `expect`, `observed`, `ok` — same as in the timeline |
| `step` | (owner, 2026-11-25) `label`: `prompt-sent` (`text`), `reply-started` (`afterMs`), `reply-finished` (`chars`, the existing settle), `reply-still-streaming`, or a page action's own `waitStep` label. Run watcher (`core/run-watch.ts`, 2026-11-27, from the network: run POST `/agent/<id>/run` / `agent/run` / GraphQL, AG-UI `RUN_STARTED`/`RUN_FINISHED`/`RUN_ERROR` in the stream): `run-started` (`url`), `run-finished`, `run-error` (`message`, keys redacted); when a wait gives up because the run ended and the screen stayed still for `runQuietMs` (default 8 s, 3 s after an error): `run-finished-nothing-rendered` or `run-error: <message>`. Keyframe `step-<label>` ~0.6 s later |
| `step-missing` | `label`: a `waitStep` that timed out. Keyframe `step-missing-<label>` |
| `click` | `target`: `<tag>: <accessible name or text>` under the cursor. Every `humanClick` in the demo segment (doc, IDE-tab and taskbar clicks are not logged). Keyframes `click-before-<name>` (requested before the press) and `click-after-<name>` (~0.6 s after) |
| `ui` | `ui` (kind: `buttons`, `input`, `img`, `iframe`, `canvas`, `svg`, `surface`, `error`, `text`), `text` (≤ 80 chars). A meaningful UI change in the demo, from a MutationObserver started when the demo has loaded: new buttons (names), inputs, images / iframes / canvases / large SVGs, generative-UI surfaces, alerts / error banners / Next.js error overlay, and text changes outside the chat (state panels, counters). Streaming text inside chat messages, spinners, the recorder's overlays and the docs site are ignored. Debounced (~800 ms quiet), at most 30 per clip, one keyframe `ui-<kind>` per batch |
| `next-issue` | (2026-12-12, QA-RULES §1) `pill` (the Next.js issues pill's own text, e.g. `2 Issues`), `text`, `source` when known. Logged just before the recorder closes the pill (`dismissNextIssues` in `core/engine.ts`), one per distinct browser error captured up to then (console errors and uncaught errors, network failures left out); the collapsed pill shows only its count, so a pill with no captured error logs one line saying so. Checks list them as a warning and the review card shows them: they are judged like any other error |
| `docs-demo` | The live demo embedded in the doc page was used (`core/docs-demo.ts`, AUTORECORDER §2d). `step`: `start` (`url`), `sent` (`text`), `reply` (`outcome`, `error`), `end` (`outcome`: `replied` / `still-replying` / `no-reply` / `error` / `not-sent` / `no-input` / `not-loaded` / `step-failed`, `seconds`). Keyframes `docs-demo-sent`, `docs-demo-reply`. The docs' app, not ours: never part of a result |

Notes:

- `docsDemo: true` on a `console`, `pageerror` or `network` event: it came from that embedded live demo.
  The checks and the review tools leave these events out.
- Console, page errors and network are recorded for the **whole** clip, the doc site included.
  docs.copilotkit.ai logs its own hydration errors on every load; use the marks to tell which
  segment an event belongs to. (The take's PASS/FAIL error checks still only look at the demo
  segment.) The listeners sit on the browser context, so a handler that clears the page's own
  listeners does not silence this log.
- Text fields are cut at 2000 characters (`…` appended).
- `target` for a Playwright locator is its own description, e.g. `getByText('Show Details', { exact: true }).first()`.

## 3. `<clip>.frames/`

`NNN-<label>.jpg`: viewport screenshots (1920×1080, JPEG quality 55), numbered in time order, one
at every mark (except `end`, which gets one shot just before the page closes, labelled `end`) and
one per checkpoint, taken by Playwright's `page.screenshot`, which does not appear in the video.
The folder is replaced on a re-record.

Segment marks fire just before their segment's navigation or window switch, so their shot waits:
`doc` 1.5 s, `ide` 1.8 s, `demo` 2.5 s, `terminal` 1.5 s. Screenshots are fire-and-forget (the take
never waits for one); a shot that fails (page navigating, closed) is simply missing from
`keyframes`.

## API (`core/timeline.ts`)

```ts
startTimeline(page?)                 // engine: when the recorded page is created
setTimelinePage(slug, docUrl?)       // engine
mark(label, detail?)                 // a segment starts; also a frame
checkpoint(label, expect, probe, { ok? }?)  // returns a promise; handlers call it with `void`
probeText(locator)                   // probe helper: visible text of the first match, or null
logAction(action, target, result?, extra?)  // an action for events.jsonl
tracked(action, target, fn, extra?)  // run fn, log ok/error, return or rethrow exactly as fn did
endTimeline()                        // engine: before page.close (last frame, pending probes)
saveTimeline(timelinePath, clipId, videoDurationS?)   // engine: after the video is saved; clamps marks to the video
logMoment(kind, fields, frameLabel?, delayMs?)        // a key-moment event (+ keyframe), not a mark
currentSegment() / timelineEvents()                   // the segment the take is in; events so far
```

`core/ui-log.ts` (owner, 2026-11-25), for page actions:

```ts
waitStep(page, locatorOrSelector, label, { timeoutMs?, last? }) // -> boolean; logs step / step-missing, never throws
logStep(label, fields?)                                          // a step event + keyframe
runState(page)                                                   // -> {active, seen, lastStartedAt, lastFinishedAt, lastError?} (core/run-watch.ts)
runEnded(page, sinceT, timeoutMs?)                               // -> {kind:'finished'|'error', message?, at} | undefined
waitForUiOrRunEnd(page, locatorOrPromise, {timeoutMs, quietMs?, sinceT?}) // -> {ui} | {ended} | {timeout}; never throws
expectUiFor('interrupt' | 'tool-card' | 'a2ui' | 'iframe' | 'shared-state' | 'reasoning' | 'sub-agents' | 'multimodal' | 'threads', ...extra)
// PageDefinition.expectUi: { name, selector?, text?: string | RegExp, role?, changed?: boolean }[]
```

The probe (`probe.mts`) writes the same `ui` events to `result.json` `ui` and the `step` /
`step-missing` / `click` events to `result.json` `steps`, and the run watcher's summary to `result.json` `run` (`seen`, `active`, `lastError`).

`checkpoint` never throws, never retries, and gives up on a probe after 3 s (observed `null`).
A probe must only read the page.
