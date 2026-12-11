# Owner decisions (history)

Append-only log of when the owner decided what. The rule files state current behaviour only; nobody needs to load this file to do a job. Add a row whenever a rule changes.

| Date | Rule | Decision |
|---|---|---|
| 2026-11-08 | AUTORECORDER §0 | ## Probe first, film last |
| 2026-11-08 | DRIFT § | The docs and the packages move every day. CI tests what a new reader gets today, and never films a page whose doc changed until we have read the change and decided what i… |
| 2026-11-08 | QA-RULES §1 | One exception the Next.js dev "N Issues" badge is turned off (devIndicators: false in next.config.ts, marked HARNESS), and the recorder closes the remaining issues pill w… |
| 2026-11-08 | QA-RULES §8a | ## Report as little as possible: 4 levels |
| 2026-11-08 | VOICE §3 | Silences are fine no need to fill agent waits with talk. During a silence the room tone keeps playing, so it never sounds dead. |
| 2026-11-09 | AUTORECORDER §1 | The terminal window at the end of failure clips is intentional, keep it. A failed take ends with a big Windows Terminal window titled Windows PowerShell (since 2026-11-27… |
| 2026-11-09 | AUTORECORDER §2 | 4. Notepad: open it from the simulated taskbar and paste the note in (one Ctrl+V, not typed;. It stays open until the Notepad voice-over has finished. |
| 2026-11-09 | AUTORECORDER §2 | Written like the owner jots it down in a hurry no title line and no finding numbers; no capital letters at all, error names included (ModuleNotFoundError -> modulenotfoun… |
| 2026-11-09 | QA-RULES §6 | No approval needed Claude Code writes findings, sets statuses and generates voice-over directly, from probe evidence and the local Haiku review, then tells the owner what… |
| 2026-11-09 | VOICE §3 | No click or typing sounds voice + room tone only (narrate.py mix adds clicks only with --foley). |
| 2026-11-09 | VOICE §5 | 3. IDE part (ide): "This is my project, I've implemented the exact code from the doc." If the tester had to add code to make the page run at all (HARNESS, drag-selected v… |
| 2026-11-09 | VOICE §7 | No script approval needed Claude Code writes the script and generates the audio locally (never in CI), then lists new scripts in its summary. |
| 2026-11-12 | QA-RULES §8b | ## Quickstart blocks the whole framework |
| 2026-11-12/13 | WORKFLOW repos | ## Two GitHub repos per framework |
| 2026-11-13 | AUTORECORDER §2 | Order doc (with highlight) → ide (with added code) → demo → Notepad note. |
| 2026-11-13 | DRIFT §1 | 1. Versions every run installs npm latest (the dist-tag, never next) of every direct @copilotkit/ and @ag-ui/ dependency, even past the package.json range, and the latest… |
| 2026-11-13 | REVIEW §5 | missing segment Full ❌/⚠️ finding clip (level 1) missing one of: doc with evidence (drag-select) → ide → demo → Notepad. Added code check only for code that had to be add… |
| 2026-11-13 | REVIEW §9 | ## Acting on the verdicts |
| 2026-11-13 | WORKFLOW permissions | Agents may create both repos above, set the main repo's CI secrets with python 4-private/set-secrets.py <repo> (prints only ok/FAIL), push, dispatch CI, upload clips to L… |
| 2026-12-02 | WORKFLOW repos | Peer repos and `handoff.sh` retired: the old `copilotkit-<fw>-<ui>` peers were removed. The shared pipeline repo (`CopilotkitPeer`) is its own workspace; improvements are ported to it by hand, one commit's diff at a time. |
| 2026-11-14 | REPORT §0 | ## A new Google Doc every day |
| 2026-11-18 | AUTORECORDER §0 | A CI run with mode=probe (--health --warm --repeat 1 --retry-fail 1, probe-summary.md in the run) counts as probe evidence, same as a local probe. |
| 2026-11-18 | QA-RULES §8b | Report the block once, on the quickstart row only. Guide rows are no longer marked ❌ Blocked: … / Tested anyway on a setup built by hand…: each page shows its own status,… |
| 2026-11-18 | REVIEW §5 | audio-fit CI's fit flagged a narration line (overlap, gap, past-end): the saved line no longer fits the new marks. Report the line and the flag; never rewrite it (rewrite… |
| 2026-11-18 | VOICE §4 | The recorder waits for each line to finish before the next segment starts, so a line can't overlap it. Still keep lines short: a long line only makes the clip wait. |
| 2026-11-19 | AUTORECORDER §0 | Probe runs the page's own checks through the recorder's fast mode (same checkpoints as a take, no tour, no humanizing); --repeat N runs each page N times; --retry-fail 1 … |
| 2026-11-20 | AUTORECORDER §2 | 2. IDE: VS Code with the doc's code, scrolled through normally. Only code that had to be added to make the page run at all (a missing helper, file or stand-in the page ne… |
| 2026-11-20 | AUTORECORDER §2 | React Native emulator exception on the Android emulator the chat prompt is pasted in one go (one adb input text, via pastePrompt() in actions/android.actions.ts), no typi… |
| 2026-11-20 | Flow A | ## A. New framework (no harness yet) |
| 2026-11-20 | Flow A | 9. Upload every final clip to Loom (❌ narrated mp4, ✅ webm) with Haiku agents (high effort), 4–5 clips per agent. Each agent uploads its clips and returns {clip id: share… |
| 2026-11-20 | Flow B | ## B. Testing day (existing framework) |
| 2026-11-20 | QA-RULES §9a | ## Threads pages need a valid Intelligence key |
| 2026-11-20 | REPORT §3 | 3. Notes (optional, short, plain slightly informal English; not every row has one). Keep it short one line, about 15 words at most: what breaks, plus the missing piece. N… |
| 2026-11-20 | REVIEW § | Who reviews new repo first run: ✅ clips → Haiku, 5 per agent; ❌/⚠️ clips → Opus low, 7–10 per agent. Retest day: Haiku for every clip, 5 per agent, with REVIEW §10 on top… |
| 2026-11-20 | VOICE §3 | Cuts only to remove a contradiction. Normally the video stays as recorded and the narration fits the real timing. When a clip's error differs from its note/narration, it … |
| 2026-11-20 | VOICE §5 | 3. IDE part (ide): "This is my project, I've implemented the exact code from the doc." If the tester had to add code to make the page run at all (HARNESS, drag-selected v… |
| 2026-11-23 | QA-RULES §9 | Backend = the sidebar's Backend section, not just the URL. Any page under the Backend heading of the live docs sidebar (doc-snapshot/sidebar-order.json) is out of scope, … |
| 2026-11-23 | REPORT §2 | Grouping rows one bold label in a single cell spanning the whole row (colspan), e.g. Basics, Chat, Controlled. No Section / Sub section cells: they made an extra narrow c… |
| 2026-11-23 | REPORT §2 | Rows follow the live docs sidebar order for that frontend + framework. node .qa/tools/sidebar_order.mjs (run from the repo root, Playwright headless) expands every folder… |
| 2026-11-23 | REPORT §3 | ✅ rows no Note: for small code gaps (missing imports, helpers/components the page never shows, your-own-function placeholders, fragments, agent-id renames). Those stay on… |
| 2026-11-23 | REPORT §3 | ✅: <Page> - JS (status-style tables: ✅ <Page>; never the word Working, the tick already says it, (suffix per variant: - JS, - Vue), e.g. Frontend Tools - JS. |
| 2026-11-24 | AUTORECORDER §3 | Every clip, ✅ and ❌/⚠️, shows VERSIONS.md the core appends it as the last IDE tab (scrolled ~3 s, never selected, no mark, never spoken) unless the page lists it already;… |
| 2026-11-24 | DRIFT §1 | 1. Versions every run installs npm latest (the dist-tag, never next) of every direct @copilotkit/ and @ag-ui/ dependency, even past the package.json range, and the latest… |
| 2026-11-24 | Flow A | 7. Review (REVIEW): first python 2-shared/qa-kit/review/day.py 3-output/<date> (packets,. ✅ clips → Haiku agents, 5 packets per agent (REVIEW §10). ❌/⚠️ clips → Opus low … |
| 2026-11-24 | Flow A | 8. Act on each verdict (REVIEW §9): mismatch → re-probe (1 run working, 2 failing); confirmed → update status, finding, evidence, note, narration + audio. Then edit the c… |
| 2026-11-24 | Flow B | 3. Review python 2-shared/qa-kit/review/day.py 3-output/<date> first (one sheet + one card per clip, batches.json), then Haiku agents review every clip, 5 packets per age… |
| 2026-11-24 | Flow B | 4. Act on each verdict: same as A8 (re-probe 1 run working / 2 failing, edit before refilm). A page that newly fails gets its note + audio, then a refilm. Every refilmed … |
| 2026-11-24 | REVIEW §10 | ## Packet review (Haiku, every clip; |
| 2026-11-25 | AUTORECORDER §2 | Code tags tag harness code ADDED: (code the doc never gives, needed to run the page: highlighted + voiced) or CHANGED: (wiring: agent ids, ports, URLs, config: never high… |
| 2026-11-25 | AUTORECORDER §4 | Every clip emits a mark at the start of each segment with mark(label, detail?) from core/timeline.ts. Labels in use: doc, ide, added (one per added-code block inside ide,… |
| 2026-11-25 | AUTORECORDER §4 | Expected UI a page may set expectUi (expectUiFor('interrupt') or its own {name, selector?, text?, role?, changed?} list): checked when the reply finishes and when the pag… |
| 2026-11-25 | AUTORECORDER §4 | Key moments are events, not marks the core logs step (prompt sent, reply started, reply finished, and every waitStep(page, target, label) in a page action; step-missing w… |
| 2026-11-25 | AUTORECORDER §4 | The end mark never sits past the saved video's length. |
| 2026-11-25 | DRIFT §5 | ## Unpredictable pages |
| 2026-11-25 | QA-RULES §2 | Mark every such line or file with a comment saying what was changed and why. Tags ADDED: for code the doc never gives that the page needs to run at all (a missing helper,… |
| 2026-11-25 | REVIEW §10 | 1. Supervisor: python 2-shared/qa-kit/review/day.py 3-output/<date> builds per clip contact sheets (<clip>.sheet.jpg + <clip>.sheet-2.jpg, ≤ 12 labelled tiles at the take… |
| 2026-11-25 | REVIEW §10 | 4. Treat every card flag: [defect] (claim-contradicted, audio, evidence-not-selected, added-code, checks issues) → rerecord unless the sheet clearly disproves it; [attent… |
| 2026-11-25 | REVIEW §10 | 4a. Key-moment sheet the sheet (≤ 12 tiles) is built from the take's key moments: expected-UI checkpoints (ui:<name> seen / MISSING), errors, the first UI change after ea… |
| 2026-11-25 | REVIEW §3 | ide ide, added VS Code with the doc's code (maybe package.json / versions). Each block of code the tester added (ADDED: tag, or legacy addedText) is drag-selected and hel… |
| 2026-11-25 | REVIEW §5 | missing segment Full ❌/⚠️ finding clip (level 1) missing one of: doc with evidence (drag-select) → ide → demo → Notepad. Added code check only for code that had to be add… |
| 2026-11-25 | VOICE §4 | added / added#n "This part wasn't on the page…", one per added block 3 |
| 2026-11-27 | AUTORECORDER §4 | Run end from the network core/run-watch.ts reads the run POST's stream (AG-UI RUN_FINISHED / RUN_ERROR, or the response ending) and logs run-started / run-finished / run-… |
| 2026-12-02 | VOICE §4 | Finding clips get ~7-9 lines tied to on-screen moments (`action`, `sent`/`waiting`, `result` marks); the problem is said at `result`, never at `demo`; each script is written fresh, no fixed sentences. |
| 2026-12-03 | VOICE §4, §5 rule 2 | No robotic narrator lines ("ok, it's going, let's watch the progress"): `sent`/`waiting` is one short natural reaction. New optional `versions` line, said as the IDE opens the versions file; the recorder marks `versions` only when the script voices it. |
| 2026-12-03 | AUTORECORDER §2a | 3+ pages with the exact same error get one clip: full clip on the page the others build on, then the sidebar shows the covered pages and the voice says they fail the same way; each covered row links the same Loom. Recorder support (`coverPages`, `covers` mark) still to build. Example: the team's Agent Spec React Surfaces + Catalogs video. |
| 2026-12-03 | AUTORECORDER §2b, VOICE §5c | Clip shape by failure type: A doc-only (major part missing, wrong-framework only, empty/placeholder code, dead link for a required piece), B doc → terminal (install/CLI/start fails), C full doc → IDE → demo (runs and fails, or a small piece missing), D no clip ("not available" banner, Python-only, harness trouble). Applies to all repos. |
| 2026-12-04 | REVIEW §9, §10, §11 | After the 2026-12-02 review called 8 working ✅ pages broken (the brief said the UI timeline counts, then demanded a tile; elements off-screen or zero size; harness wiring and route variant unknown; one bad take taken as proof): logs first (checkpoints, Expected UI, UI timeline), then key frames; on disagreement the same agent digs in (events, config, up to 6 extra frames, `dug_in`). A ✅ page is `new_failure` only when log and frames both miss the effect. Clean ✅ clips auto-pass without LLM (`auto-pass.jsonl`). Every non-pass verdict goes to a second verifier agent (VERIFY-BRIEF, `verify.py`); a ✅ page goes ❌/⚠️ only after the verifier confirms and a one-page CI retake fails again. |
| 2026-12-07 | DRIFT §1, §4 | No fallback when a dir fails to re-resolve to CopilotKit/AG-UI latest: the plan job fails and the run records nothing (summary: dir, npm/uv error, "not recorded: could not install latest"). The old fallback (that dir installs the committed lockfile) had silently kept heap-ntg3 / heap-asp3 / heap-asp4 / heap-ntg4 on CopilotKit 1.89.0 while npm latest was 1.91.0. `use_lockfile` stays as the explicit owner choice. |
| 2026-12-07 | AUTORECORDER §2c, VOICE §5d | Opt-in trial of a "v2 finding flow" (`findingFlow: 'v2'` per page, off by default): no doc skim, each `evidence` line starts before a quick human travel to its spot, VERSIONS.md under the tail of the `ide` line, `waiting` ~7 s after `sent`, no fixed pauses after `result`, the server-error terminal before Notepad (`server-error` mark) or none, and voice-sync checks that hold a bad script (plan job) and fail a take with an overlap, a > 4 s silence outside the agent wait or a dropped line. One sample first (heap-ntg4 Frontend Tools); the owner watches it before any rollout. |
| 2026-12-07 | REVIEW §11 | No auto-pass: every clip is reviewed, clean ✅ ones too. `day.py` puts every clip in `batches.json`; `auto_pass` only labels a clip clean for the reviewer, who still confirms the effect in a frame. Owner: working videos must be checked too. |
| 2026-12-09 | AUTORECORDER §2a, VOICE §5d rule 8, REPORT §3, REVIEW §5, QA-RULES §8a | Combined failure videos replace the 2026-12-03 shared clip (3+ pages, `finding.covers`, `covers` mark, never built): pages that fail for exactly the same reason (same findings set, status and visible failure; conservative, two are enough) get one video on a main page; the others get `sameAs` in `assignment.json` and are not filmed, only quick-checked each day (evidence lookup or one probe), with `split:` in the run summary when one stops matching. The main video adds an `also` segment (each covered page's doc, ~2-3 s), an `also` voice line and an "also affects" Notepad line; the report row says `Also covers:`, the covered rows `Same issue as <main> (#N)`. |
| 2026-12-10 | AUTORECORDER §2a, VOICE §5 rule 8, REVIEW §5 | The also segment highlights each covered page's own evidence text (~3 s) and each covered page gets its own `also#n` line naming it and the issue; a long group may share one line but every page is shown. |
| 2026-12-10 | AUTORECORDER §2a, VOICE §5 rule 8 | New order for combined failure videos: the main page's evidence in detail and then the covered pages (opened by clicking the docs sidebar, one short line each) all come in the doc step, then IDE and demo; the covered pages are never filmed after the demo. Supersedes the order and the shared line above. |
| 2026-12-10 | AUTORECORDER §2b, REPORT §3 | A page that opens with "Not available for <framework> yet" and does not work is `N/A` + `Note: page says "Not available for <framework> yet".`, with no video, even when it prints some code (a page that works keeps its ✅). A `sameAs` row states its own issue under "Same issue as <main page>". |
| 2026-12-11 | AUTORECORDER §2b, REPORT §3 | Reverses 2026-12-10's `N/A`: a page that says it is not available / not supported for the framework is `❌` + `Note: page says …`, no video. `N/A` stays only for overview pages. A quickstart that works only on the built-in agent is `⚠️`, as in the team doc (a short doc-only video). |
| 2026-12-11 | AUTORECORDER §2c, VOICE §5e | Look B (`look: 'b'`) finding clips: no Notepad, the editor matches the owner's VS Code, scripts use `"mix":"b","speed":0.9`. Final takes are filmed on Windows runners (branch `win-film`, every push is paid) because Consolas can't be redistributed. |
| 2026-12-11 | REPORT, `qa-kit/report` | Deliver the 1.2x version only, with the long silent agent wait cut. No finding numbers in the docs. |
| 2026-12-11 | Flows A6, B2 | CI runs on `umarkamran08/<repo>`; the `MMMustafakamran` repos are private mirrors with Actions off. |
| 2026-11-28 | AUTORECORDER §1 | Terminal only when it shows the error. A failed take ends on a terminal only when a server this take touched printed an error during the take (or crashed): a compile erro… |

## Dropped from the rule text when the rules were split (V2)

| Was in | Text | Why dropped |
|---|---|---|
| AUTORECORDER §1 | Old Antigravity clips (`antigravity.actions.ts`, `FINDING_NOTES` / `writeFinding`) still use red outlines and captions and must be re-recorded before delivery. | A to-do about old clips, not a rule. Check it is done before deleting this row. |
| AUTORECORDER §1, REVIEW §4 | Older failure clips are titled `Error console — <page-id>` or have a Git Bash title. | History; new takes use the Windows Terminal window. |
| VOICE §1 | `reference-20s.wav` is kept but no longer used. Chatterbox (HF demo) was rejected (robotic, wrong accent). Sarvam is blocked in the owner's region. | History of the voice choice. |
| QA-RULES §4 | Hand-kept port table. | Generated from `registry.json` (PORTS.md). |
| QA-RULES §8b | "Applies today to: …" list. | Read from each `assignment.json` (REPOS.md). |
| VOICE §5, REVIEW §3/§5/§10, AUTORECORDER §2 | "legacy" wording for `ide +`, `addedText` and plain `HARNESS`. | Stated as current behaviour instead (see below). |

## Settled while splitting (owner to confirm)

| Rule | Was | Now | Reason |
|---|---|---|---|
| QA-RULES §2 | Plain `HARNESS` is "the legacy tag". | Plain `HARNESS` = `CHANGED:` (wiring, never highlighted). | 313 files use `HARNESS`, 24 use the new tags; behaviour is unchanged. Confirmed by the owner 2026-11-29. |
| DRIFT §3 | Two table cells said a new finding waits for the owner's OK. | Written directly. | QA-RULES §6 and DRIFT §2 already say no approval is needed. Confirmed by the owner 2026-11-29. |
