# Clip pack: how the recorder films a page

Applies to every repo's `autorecorder/` (`cli.ts` → `core/engine.ts` → `actions/*.ts`; config in `config/{pages,project,selectors}.config.ts`; output in `videos/`). Commands per repo: `npm run record[:all|:list|:doctor]`.

## AUTORECORDER §1. Clips must look hand-recorded
- Scroll with the real mouse wheel. Move the cursor with the human glide helpers.
- Highlight faulty text the way a person would: drag-select it with the mouse, then pause on it.
- **Never inject anything onto the page:** no red boxes, outlines, captions, labels or arrows. All explanation goes in Notepad (and narration).
- **The terminal window at the end of failure clips is intentional, keep it.** A failed take ends with a big **Windows Terminal** window titled `Windows PowerShell` over a dimmed backdrop: a **real shell** (pwsh, or Windows PowerShell, via node-pty in the repo root; Linux CI uses the runner's preinstalled pwsh with a Windows-style prompt; bash only as a fallback) where `ls logs`, `Get-Content <log> -Tail 15` and `Select-String error <log> | select -Last 5` (bash fallback: `ls logs/`, `tail`, `grep`) on the server logs are pasted in and run live (pasted, not typed), so the viewer sees the real terminal error. It shows **only what that shell printed** (no header, no summary; the browser console stays in the `.error.log`): the recorder's own "Recorder verdict" summary goes to `videos/logs/<page-id>.error.log`, never on camera, because a page action can write that text in advance. It is not an injected overlay and reviewers never flag it. Produced by `core/engine.ts` `showFailureEvidence()` + `core/failure-terminal.ts` + `core/failure-evidence.ts` (see `qa-kit/recorder/README.md`).
- **Terminal only when it shows the error.** A failed take ends on a terminal only when a server this take touched printed an error during the take (or crashed): a compile error, a traceback, a 4xx/5xx, a refused connection. When the failure is only visible in the demo (nothing rendered, a wrong or plain-text reply) and every server log stays clean, the clip ends after the demo with no terminal. **Server terminal:** repos whose `start-all.sh` runs each server through `.qa/tools/ptyrun.cjs` show that server's own terminal (`core/server-terminal.ts`): `ptyrun.cjs` opens a real PowerShell in the server's folder and types the start command at its prompt, so the tab holds the prompt, the command and everything the server printed, titled with that command. The window opens at the top (prompt and command), then the mouse wheel goes down to the error; when the error is too far down to scroll by hand it opens at the end and scrolls up to it. The cursor blinks. **The output is never edited**: no line added, removed or reworded. Helper logs (model key pool, typecheck, record) are never shown. A take without a server stream keeps the PowerShell window reading the logs.
- **Servers in the terminal before the demo (~5 s).** Quickstart pages and ❌/⚠️ pages with an app demo show the terminal once between the IDE and the demo: the frontend's tab, then a click on the agent (or runtime) server's tab, each from its own prompt and command on. A backend tab appears only when it is certain which one the page uses (a port in the page's IDE files, or the repo's only server of that kind). No stream to show = no window; it never fails a take. It carries an unvoiced `terminal` mark (`servers: …`): no script line for it. Whatever the server printed by then is on screen, errors included. `terminalBeat: true | false` on the page overrides; pages with their own `devServer` boot don't get it.

## AUTORECORDER §2. Finding clips (❌ / ⚠️ pages)
Order: **doc (with highlight) → ide (with added code) → demo → Notepad note.**

Full clips:

1. **Doc:** the docs page under test, wheel-scrolled to each faulty snippet or sentence (empty or cut-off snippet, undefined identifier, wrong-framework code, "Not supported" banner, a missing piece). Click a language tab first if the snippet sits behind one. Drag-select each one, pause on it. Each highlight is an `evidence` mark inside the `doc` segment, so it comes before the IDE segment.
2. **IDE:** VS Code with the doc's code, scrolled through normally. **Only code that had to be added to make the page run at all** (a missing helper, file or stand-in the page never shows) is drag-selected and held ~2 s. On finding clips with no added code, set the main tab's `startLine`/`endLine` tightly around the lines the finding is about (at most ~15 lines): a small range is drag-selected and held for the `ide` line, a range over ~90% of the file is only scrolled. Other HARNESS changes (agent ids, runtime URLs, ports, wiring) are not highlighted or mentioned: their `HARNESS` comment in the code is enough, the viewer reads it while it scrolls by. Set it per IDE tab with `addedText` (exact text of one added line, in the page's `ideTabs`); the recorder finds it by text, warns and skips if it isn't there. One entry per added line. Nothing added → no selection. Applies to ❌ and ⚠️ whenever the failure comes from a missing or partial snippet.
   - **Code tags** (`ADDED:` / `CHANGED:`, defined in QA-RULES §2): the recorder drag-selects **every block** of `ADDED:` lines in each IDE tab file by itself (a run of tagged lines; a comment-only tag line also covers the code below it up to the first blank line, at most 6 lines; a file whose header comment says ADDED is one block: header + first lines, never the whole file), emits `mark('added', '<file>: <first line>')` per block (`added`, `added#2` ...) and holds the selection until that mark's narration line has finished (~2 s without audio). `addedText` (the exact text of one added line) is the fallback for added code without a tag; it also emits an `added` mark. Plain `HARNESS` comments select nothing.
   - A tab with added blocks, or whose range is (nearly) the whole file, is scrolled, not drag-selected: only added code is selected (a whole-file drag read as select-all to reviewers).
3. **Demo:** show the defect happening in the app (crash, error banner, nothing rendered, a plain text reply where a component should be).
4. **Notepad:** open it from the simulated taskbar and paste the note in (one Ctrl+V, not typed). It stays open until the Notepad voice-over has finished.

Level 2 (`finding.level: 2`, already reported): doc opening line → evidence → ide → demo, and the clip ends after the demo. No Notepad. The highlight is needed so the viewer sees what is wrong in the docs (owner, 2026-12-21). The repos' actions still skip evidence on level 2, so a level-2 full page passes it itself in its page config: `findingEvidence: loadFindings().FINDING_EVIDENCE['<page id>']` (import `loadFindings` from `'../core/findings'`).

A failed take still ends with the failure terminal (AUTORECORDER §1).

**Check every evidence text against the rendered page, not the `.md` export.** The two can differ.

CI enforces it: `tools/evidence_check.mjs` (plan job) holds a page whose `FINDING_EVIDENCE` text is not in the live page's rendered HTML, and `tools/gate.py` (after Record) retakes a finding clip once when an `evidence` checkpoint failed or the `notepad` / `notepad-closed` mark is missing, then warns.

### Notepad note

- About **5-8 lines**, always in this order: **what the doc says should happen → what happened instead → why it broke / what's missing**, then the harness fix if any. A viewer who skips the doc and code segments must still know what broke.
- **Written like the owner jots it down in a hurry**: no title line and **no finding numbers**; no capital letters at all, error names included (`ModuleNotFoundError` -> `modulenotfound`); hard tokens shortened or loose (`google-genai 2.x` -> `google genai 2`); no brackets, quotes or colons; sloppy commas (`genai 2,new`), uneven lines, shorthand (u, thru, dont); a slip or two left in. Example:
  ```
  install step only says pip install ag-ui-antigravity google-antigravity
  but subagents.py imports httpx right at the top
  httpx used to come in thru google genai 2,new genai 3 doesnt have it anymore
  so with todays versions the server just crashes on start,modulenotfound no module named httpx
  page never says to install httpx so u cant run it as written
  ```
- Package and file names keep their letters (lowercased) so the note still points at the right thing.
- **No long URLs.** Drop the scheme (`https://`, `http://`, `wss://`, `ws://`): `https://example.com/x` → `example.com/x`.
- Always pass the note through `humanizeNote()` (shared: `core/overlays/note-style.ts`) and put it in with `typeInNotepad`, which pastes it (`{ typed: true }` types it key by key). Deterministic per note. Write the note text plainly; `humanizeNote` drops titles and finding numbers, lowercases, shortens versions and strips brackets.
- `closeNotepad` keeps the window up until the clip's Notepad voice-over has finished (the `notepad` line plus its `+` lines, timed from the saved audio in `narration/audio/`); the engine names the clip per take (`setNotepadClip`).
- Chat prompts in the demo are still typed, at a slower human pace. The failure terminal's commands are pasted.
- **Chat prompts read like a person typed them:** lowercase, no punctuation; code names, emails, URLs, amounts and in-word hyphens stay. Write the prompt normally in `config/pages.ts`; `core/prompt-style.ts` changes it for every page. A page that needs the exact text sets `exactPrompt: true`. The voice, the notes and the timing don't change.
- **Attaching a file goes the human way:** + button → "Add attachments" → the Open window → click the file → Open → preview (`attachFile` in `core/attach-file.ts`). The request, the file and the upload are real; only the window is drawn, because page video can't show an OS window. It opens only after the app asked for a file and lists the real folder's files. React Native uses Android's own picker.
- **React Native emulator exception:** on the Android emulator the chat prompt is **pasted in one go** (one adb `input text`, via `pastePrompt()` in `actions/android.actions.ts`), no typing effect. `ANDROID_TYPE=human` switches to per-character `typeHuman` pacing. Applies to every `*/react-native` repo.
- Call `openNotepad` / `typeInNotepad` / `closeNotepad` from the page's action, not from `core/`.

## AUTORECORDER §2a. One clip for several pages with the same error
**Combined failure videos (owner, 2026-12-09).** Pages that fail for **exactly the same reason** get **one** video, filmed on a main page; the others point to it. Conservative: when in doubt, separate.
- **Same reason** means all of: the same `findings` set (the same `#N`s, no extra one), the same status, the same cause and the same visible failure (the feature fails the same way on screen, or the same doc gap). A page with a unique issue, an extra finding, or a feature that fails differently keeps its own video. Two pages are enough; there is no minimum count.
- **Main page:** the page the others build on (usually the parent, or the one whose demo shows the failure best). It is filmed as usual (AUTORECORDER §2 / §2b / §2c) and must be on the v2 flow (AUTORECORDER §2c).
- **Data:** each covered page gets `"sameAs": "<main page id>"` in its `assignment.json` record (`report/SCHEMA.md`). The main page gets nothing new: its covered pages are derived (`core/findings.ts` `COVERS`). Covered pages keep their own `finding`, `links` and earlier Looms. `doctor.py` fails when `sameAs` points at a missing, excluded or out-of-scope page, at a page that is itself `sameAs`, or when the two pages' `findings` sets or status differ, and when the main page's script has no `also` line or its level-1 note no "also affects" line.
- **What the main video adds** (v2, `core/also-pages.ts`; owner, 2026-12-10): everything in the **doc step**, before the IDE. (1) The main page in detail (~35 s): each of its `evidence` texts drag-selected under its own line, on level 2 too. (2) **Also-affects segment:** per covered page, quick (~4-6 s): the `also` mark (`also`, `also#2` …), a visible click on that page's link in the docs sidebar (a collapsed folder is clicked open, the sidebar scrolled; a page that is a tab on the same URL: its evidence's `clickTab` is clicked), then its first evidence text drag-selected and held for its line. Without a sidebar link it opens by URL and a failed `also-nav` checkpoint shows in the clip checks. Pick covered-page evidence on the first screen. Then the unvoiced `also-end` mark, IDE → versions → demo as usual. On look B a page can show them after the demo instead (*Look B*, `docsAfterDemo`). The segment is not a silence-exempt window.
- **Voice (owner, 2026-12-10):** one short `also#n` line per covered page, none may share (VOICE §5 rule 8). In the demo the voice says what should happen before the prompt goes out, and at `result` what happened instead, why, and that the covered pages fail for the same reason. **Notepad (level 1):** the note ends with an `also affects <page names>` line.
- **Covered pages each day:** not filmed. CI gives each one a quick check instead (`sameAsCheck`): a doc-shaped page has its evidence texts looked up on the live doc; any other page gets one probe run (fast mode: no video, voice, Notepad or doc/IDE walk). The result (`videos/same-as/<id>.json`) is compared with the main page's take in the run summary (`tools/ci_post.py`): `split: <page> no longer matches <main>` when the covered page passes its check (or its evidence left the doc; on React Native also flagged by the plan job's evidence check). A covered page that still fails is the expected state (listed as `matches`; when the main take passed the recorder's checks, which often cannot see a level-2 failure, it says so for an eye check). "Fails differently" is not compared yet: the check is pass/fail only. On a split, the owner decides whether the page gets its own video again (remove `sameAs`). `QA_FILM_SAME_AS=1` films a covered page anyway (local check before a split).
- **Report:** REPORT §3.

## AUTORECORDER §2b. Clip shape by failure type
The doc → IDE → demo order (AUTORECORDER §2) is only for failures that show when the code runs. Pick the shape per ❌/⚠️ page and set it in the page config (`shape`):

| Shape | When | Clip |
|---|---|---|
| **A. `doc`** | Nothing a reader could run: a **major part is missing** (no agent, backend or frontend given at all), **wrong-framework code only** (e.g. React code on the Vue page, or Python-only code on a JS page; level 2 when the team already flagged it), **empty or placeholder code** (empty tab, cut-off snippet, `// your code here`), or a **required piece behind a dead link** (show the 404 after the doc) | Doc only: highlight each spot where code is missing or wrong (`evidence` marks). The voice says what is missing and that this is why the page can't work as written. Level 1 adds the Notepad note; level 2 ends after the doc. No IDE, no demo |
| **B. `doc-terminal`** | It breaks before any page code runs: an install step fails (package not on npm/PyPI), a starter or CLI won't build, or the doc's own start command crashes | Doc (highlight the step), then the terminal running that step with its real error. Level 1 adds the Notepad note. No IDE, no app |
| **C. `full`** (default) | The code is there and fails when run (runtime error, model error, nothing renders, the agent ignores a tool), or only a small piece is missing (a helper, an import, one component: fill it in as `ADDED:` and run it) | AUTORECORDER §2 as is |
| **D. none** | "Not available for <framework> yet" / "Not supported" banner and no code (owner, 2026-12-03); harness trouble (never a finding) | No clip. The row is `❌` plus a `Note:` saying what the page says (`Note: page says "Not available for <framework> yet".`), even when the page prints some code that does not work; a banner page that works keeps its ✅ (owner, 2026-12-11) |

- A also fits a smaller gap when the page itself shows it and it explains the failure (owner 2026-12-21: an API, a catalog or a runtime step the page never gives). Not when the harness fills the gap and the page still fails: keep the demo (C).
- When unsure between A and C: would a reader have to write a whole agent, backend or frontend themselves? Yes → A. A few lines → C.
- Shapes A and B never show the harness's fill-in code. If a full harness build exists, it stays in the repo, but the clip doesn't run it.
- The gate (`tools/gate.py`) and clip checks require by shape: A needs `evidence` (+ `notepad` on level 1); B needs `evidence` and `terminal` (+ `notepad` on level 1); C as AUTORECORDER §2.

## AUTORECORDER §2c. v2 finding flow (default for finding clips)
The v2 flow with look B (below) is the default for every ❌/⚠️ finding clip (full, `doc` or `build` shape, items 6-7). It is set per page in its `autorecorder/config` entry: `look: 'b'` (always records on v2) or `findingFlow: 'v2'`. A page with neither records on the old flow of AUTORECORDER §2: legacy, for the few pages still on it, and for shape `doc-terminal`. Code: `core/finding-flow.ts`.

The order stays doc → IDE → demo → Notepad. The voice still leads: `voiceGate` before every mark, `voiceHoldMs` after, and each movement starts after its line's mark, so the line covers the movement.

1. **Doc:** no skim to the bottom, no whole-page glance. The doc settles under the `doc` line (≤ 6 s; the first `evidence` line starts as soon as the `doc` line ends). Then, for each evidence spot in order: the `evidence` mark fires, so its line starts, **then** the hand travels there the way a reader goes to a part they already know:
   - quick, slightly uneven wheel bursts (≈ 54 px notches, larger when wheel events are slow as on CI; up to ~1.2k px; 120-250 ms rests), now and then a small overshoot and settle. The wheel turns over the article margin, never over the "On this page" column or the docs sidebar (they scroll nothing there). After two bursts that move nothing the hand moves back over the article and tries once more, then stops;
   - for a spot 2000 px or more away, a click on the nearest "On this page" heading first;
   - a collapsed callout (`<details>`) holding the text is clicked open.

   Then the text is drag-selected and held until the line and its `+` lines end; the `evidence` keyframe is taken at the end of that hold (the highlight is on it). Level 2 does the same (its page config passes `findingEvidence`, AUTORECORDER §2); a take without evidence travels straight to the first code block and selects it, which is not enough for a finding clip.
2. **IDE:** as AUTORECORDER §2 (`added` blocks held for their lines). VERSIONS.md opens on its own voiced `versions` line when the script has one (recommended: it keeps the switch and the taskbar click under the voice); without one, under the last ~4 s of the `ide` line (or its `+`). It is held ~1 s or for its line. When VERSIONS.md is the page's main IDE file (`ideFile`), it stays the opened tab and `versions` follows `ide` at once (no switch at the end). The tab walk holds only for the `versions` / `added` line itself; the remaining tabs are walked while their `+` lines play.
3. **Demo:** as today, but the voice covers the waits.
   - A `waiting` mark fires ~7 s after `sent` while no reply is on screen (web and React Native), from every send helper (core reply wait, repo card / Android helpers: `v2WaitingTick`). A second optional `waiting#2` fires ~30 s after it when the script has that line (long agent waits, e.g. Open Generative UI / MCP apps); a stream still running 15 s in can carry them too.
   - A voiced tap before the prompt (e.g. an RN suggestion chip) has an optional `click` line; the tap waits for it (`voiceGate('click')`).
   - React Native: once a reply is seen, the screen only has to stay still ~3.5 s, and polling continues while the `result` line plays.
   - After `result` there is only the line's hold, no fixed 4 s + 1.5 s pauses.
   - Level 2 (no Notepad): the saved clip stops ~0.8 s after the closing line ends. What the page action still does after it (React Native settle, then-steps, logcat) runs but is cut from the video (`trimClipTail`).
   - Web prompts are typed at ~75 ms per key (95 ms in the old flow): human pace, not slow.
4. **Failure terminal:** shown when AUTORECORDER §1 says so, but after `result` and before Notepad, under its own voiced `server-error` mark (the page action calls `beforeNotepad(page)` before `voiceGate('notepad')`). Nothing follows Notepad: v2 never shows the old end-of-take terminal. A level-2 take (no Notepad) or a take that failed before reaching the note gets the error log only (`videos/logs/<id>.error.log`), no terminal on camera.
5. **Notepad:** as AUTORECORDER §2.
   A main page whose video covers `sameAs` pages shows them in the doc step, after its own evidence (AUTORECORDER §2a), never here.
6. **Doc-only shape (`shape: 'doc'` + `findingFlow: 'v2'`):** doc → each `evidence` spot (line first, then the travel and the drag, as item 1) → (`dead-link` when `docLink` is set) → Notepad on level 1; level 2 ends after the last evidence hold. No IDE, no demo. Marks: `doc`, `evidence`…, (`dead-link`), `notepad`. `doc-terminal` stays on the old flow.
7. **Compile/build-error shape (`shape: 'build'` + `findingFlow: 'v2'`):** recorded on the full path: doc → evidence → IDE → versions → demo. The page action puts the doc's breaking line back (optional voiced `sent`: the rebuild starts), waits for the real compile error, and calls `showBuildError(page, detail)` (`core/finding-flow.ts`) once the overlay or terminal shows it: the voiced `build-error` mark, held for its line. Then the `server-error` terminal (when the build log has the error) and Notepad. `sent` → `build-error` is an allowed wait. Reference: heap-asp3 `clf-headless-ui`. A route that crashes on load (`demoMayError`, HTTP ≥ 400) skips the chat-ready and page-ready waits; `showBuildError(page, detail, ms, { issue })` first steps the Next.js overlay to the named issue (reference: heap-asp1 `hashbrown`). If the build passes in a take, no `build-error` mark is faked: the recorder warns and voice sync fails with "shape build but no build error" (re-check the finding, or set the shape to full).

**Checks (v2 pages only, VOICE §5d):**
- The plan job (`tools/evidence_check.mjs`) holds a v2 page whose narration script breaks `narrate/v2-marks.json`.
- `narrate.py fit` adds a `voiceSync` verdict. CI's clip checks (`checks/batch.py`, through `ci_post.py`) fail the take with `voice sync (v2, retake)` when any of these happen:
  - two lines overlap;
  - (silence gaps are reported in `gaps` but never fail a take or get flagged in review, owner 2026-12-16; flag the voice-over only when it is wrong or weird);
  - a line is dropped (except `waiting` / `server-error` / `click`);
  - an `evidence` checkpoint failed (the line played with nothing selected).
- There is no automatic retake yet. The summary marks the clip for one.

### Look B (finding clips)
**Which look:** every ❌/⚠️ finding clip uses look B (`look: 'b'` in the page's `autorecorder/config/*.ts` entry; not on shape `doc-terminal`). ✅ working clips keep the original recorder look: never set `look: 'b'` on a ✅ page, and when a page turns ✅, remove its `look: 'b'`. Every page without it records exactly as before. It always takes the v2 finding flow above, except:
- **No Notepad on any level.** Order: doc → evidence → IDE → versions → demo, ending on the closing line after `result` (shape `doc`: after `evidence`). Scripts: VOICE §5e.
- `demoFocus: '<selector>'` on the page names the part of the demo the hand points at under the `demo` and `result` lines. `docsAfterDemo: true` (off by default, the owner prefers the normal order) moves the evidence items marked `"after": "demo"` and the covered pages to after `result`.
- **Human pace in the docs (owner 2026-12-11):** the hand looks for each page and text (a sidebar entry or two, the title, reading-sized scroll steps, a rest near the text), ~4-6 s from page to highlight, less when the text is on screen. Never a quick scroll over everything. The line starts as the looking starts. Numbers: `core/doc-pace.ts`.
- The doc and demo sit in a browser window frame; the taskbar differs.
- Tabs in the frame: the docs page, the app on localhost and one New Tab. A doc-only clip (`shape: 'doc'`, `docOnly`) has no localhost tab.
- The VS Code terminal panel stays closed; `ideTerminal: true` on the page opens it, only when the problem shows in the terminal.
- The editor matches the owner's VS Code: Dark 2026 colours (`core/assets/vscode-dark-2026.json`), Consolas (Cascadia where it is not installed), 125% sizes, selection `#245c74` with only the cursor-end line number bright. The versions tab is the frontend `package.json`. Consolas is on Windows only, so final look-B takes are filmed on Windows runners (`qa-kit/ci/README.md`, *Windows filming*).

Details: `qa-kit/recorder/README.md`, *Look B*.

### Docs-only videos (look B)
Clear to a software engineer in one watch. One problem per video; length and number of highlights as needed.
- **Order:** what should happen → what's missing → what you'd see. Normal technical terms are fine (interrupt, middleware, runtime, agent state); no need to simplify.
- **Proof:** mismatch → highlight both differing words; no code after an instruction → highlight it, rest the mouse on the gap; undefined name → highlight, quick-scroll 2–4 s (only scroll case); missing dependency → highlight the promise, then the code; wrong framework/platform/agent → one highlight.
- **True:** say "on this page"; claim only what's shown or tested; never request unsupported code.
- **Human:** same shape, varied wording, one "uh"/"umm", short ask.
- **Full finding clips use the same order and proof rules in their docs part** (~20-25 s, owner 2026-12-21): the promise, then what is there instead or missing. The demo then shows what you'd see.

## AUTORECORDER §3. Working clips (✅ pages)
- **Every clip, ✅ and ❌/⚠️, shows `VERSIONS.md`:** the core appends it as the last IDE tab (scrolled ~3 s, never selected) unless the page lists it already; missing locally → skipped with a log line. No mark unless the script has a `versions` line (VOICE §4): then it gets a `versions` mark and holds until the line ends.

- No Notepad segment, no doc-evidence step.
- The original recorder look, never look B (AUTORECORDER §2c, *Look B*).

## AUTORECORDER §4. Timeline marks
- Every clip emits a mark at the start of each segment with `mark(label, detail?)` from `core/timeline.ts`. Labels in use: `doc`, `ide`, `added` (one per added-code block inside `ide`, detail = `<file>: <first line>`), `terminal`, `demo`, `action`, `click`, `sent` (the prompt went out), `waiting` (once while no reply is on screen: ~7 s after the send on the v2 flow, web and React Native, plus an optional `waiting#2` ~30 s later; on the old flow React Native only, ~8 s), `result` (the reply was judged: finished, given up on or never came), `error`, `evidence` (one per highlighted snippet, detail = the text), `dead-link` (shape `doc` with `docLink`: the 404 page opens), `versions` (the IDE opens the versions file, only when the script voices it), `notepad`, `notepad-closed`, `failure` (failed take: the error terminal follows), `end`, `server-error` (v2 finding flow only, AUTORECORDER §2c: the server's error terminal before Notepad), `build-error` (v2 shape `build`: the compile error on screen), `also` (one per covered page of a combined failure video, AUTORECORDER §2a) and `also-end` (that segment ended, unvoiced).
- Finding clip order: `doc` → `evidence` (inside the doc segment, before `ide`) → `ide` → `added` (each added block) → `demo` → `action` → `sent` → `waiting` → `result` → `notepad` → `notepad-closed` → `end`. On React Native the engine emits its own `action` first, so the prompt's is `action#2`.
- **Key moments are events, not marks:** the core logs `step` (prompt sent, reply started, reply finished, and every `waitStep(page, target, label)` in a page action; `step-missing` when it times out), `click` (every demo click, with the clicked element's name, a keyframe just before and ~0.6 s after) and `ui` (meaningful UI changes from an observer on the demo page: buttons, inputs, images/iframes/canvas, surfaces, error banners, text changes outside the chat; ≤ 30 per clip), each with a keyframe. Marks cut segments, so these stay events (`<clip>.events.jsonl`; the probe's `result.json` `ui` / `steps`). Schema: `qa-kit/recorder/SCHEMA.md`.
- **Run end from the network:** `core/run-watch.ts` reads the run POST's stream (AG-UI `RUN_FINISHED` / `RUN_ERROR`, or the response ending) and logs `run-started` / `run-finished` / `run-error` steps. The core reply wait (probe and take) gives up once the run has ended and the screen stayed still for `runQuietMs` (default 8 s, 3 s after an error), logging `run-finished-nothing-rendered` or `run-error: <message>`; the reply checkpoint still fails. Page actions race their own element waits with `waitForUiOrRunEnd(page, target, { timeoutMs })`. No browser network (React Native emulator): no-op.
- **Expected UI:** a page may set `expectUi` (`expectUiFor('interrupt')` or its own `{name, selector?, text?, role?, changed?}` list): checked when the reply finishes and when the page action ends, one checkpoint `ui:<name>` each. Logging only.
- The `end` mark never sits past the saved video's length.
- The timeline is saved next to the video as `<clip>.timeline.json` (schema 2: `marks` plus `checkpoints`, `keyframes`, `durationS`), with `<clip>.events.jsonl` and `<clip>.frames/`. `t` in seconds from video start. Contract: `qa-kit/recorder/SCHEMA.md`.
- Narration lines attach to these labels (VOICE). A missing mark means the clip can't be narrated. A new segment type needs a new `mark()` at its start.

## AUTORECORDER §5. Master core
Master core: `qa-kit/recorder/core/`, vendored by `sync.sh`.
