# Review pack: judging recorded clips

No video is uploaded and no link enters a report before this review is saved for that exact file (REVIEW §8). It covers every clip, ✅ and ❌/⚠️, on every day and after every refilm or re-mix.

Related: QA-RULES §8, §8a (status criteria), AUTORECORDER (how clips are made), VOICE (narration). Scripts: `2-shared/qa-kit/review/`.

## REVIEW §1. The flow
1. **Answer sheet** per doc page, written from the page text alone (REVIEW §6). Reused until the page changes.
2. **Cases** (`cases.py`, no LLM): from the finished file itself, key frames with a code on each, strips of the whole video, what the voice really says (REVIEW §5).
3. **One Sonnet 5.6 agent, low effort, up to 5 videos** ([qa-kit/review/CASE-BRIEF.md](../../qa-kit/review/CASE-BRIEF.md)). It sees no clip name, status or note of ours. Pass 1, saved first: is each promised thing on screen? Pass 2: is the video itself fine, and is a failure video's claim shown and true?
4. **Script** (`results.py read`) compares the answers with the status in `assignment.json`: `ok`, or `look`.
5. **Main session** opens the frames of every `look` and decides `ok` or `reject` (REVIEW §7).
6. The owner gets one short list. No status changes without the owner's OK or 2 agreeing runs (QA-RULES §8a).

At most about 6 agents at once on this laptop.

## REVIEW §2. Commands
`W` = `3-output/<date>/work/review`, `K` = `2-shared/qa-kit/review`. `W/list.txt`: one `<clip>|<finished file>` per line (failure video: the 1.2x file in `<run>/deliver/`, working video: `<run>/videos/<clip>.mp4`).

```sh
python K/sheets.py need W            # pages without a sheet -> W/docs, W/todo.json; agents write W/sheets (K/SHEET-BRIEF.md)
python K/sheets.py add W             # checked, saved in 2-shared/sheets/
python K/hear.py W/list.txt W        # voice to text; hear.py and cases.py reuse what CI made of the same file (<run>/review/cases/, by sha256), the rest is done here
python K/cases.py W/list.txt W       # W/cases, W/batches.json, W/key.json (--media 1/1 builds only the images; it resumes)
# one agent per batch of W/batches.json: "Read CASE-BRIEF.md and follow it. Work folder W. Cases ... Output name bNN."
python K/results.py read W --date <date>
python K/results.py decide W --date <date> <case> ok|reject "<why>"
python 2-shared/qa-kit/report/gate.py <file>...   # may this file go out?
```

## REVIEW §3. What a clip looks like
Segments in order, each starting at a mark. Which of them a clip has depends on the page's shape (AUTORECORDER §2b), level and look (AUTORECORDER §2c): look B and level 2 have no Notepad, shapes A/B have no IDE or app.

| Segment | Marks | Shows |
|---|---|---|
| doc | `doc`, `doc2` | The docs page under test, wheel-scrolled, right framework selected in the sidebar. Opening line says the problem is being reported |
| evidence | `evidence` (one per snippet, inside the doc segment) | Every ❌/⚠️ clip, both levels. After the opening line, the faulty doc text drag-selected (normal blue selection) and held, before the IDE segment |
| ide | `ide`, `added` | VS Code with the doc's code (maybe `package.json` / versions). Each block of code the tester added (`ADDED:` tag, or `addedText`) is drag-selected and held under its own `added` mark |
| demo | `demo`, `action`, `click`, `sent`, `waiting`, `result`, `error` | The app on localhost; the feature used, the result visible. Long agent waits are normal |
| notepad | `notepad` | Level-1 ❌/⚠️ clips on the original look only (never on look B or level 2). Notepad with the three-part note (doc says / happened / why it broke), casual text |
| outro | `notepad-closed`, `end` | Notepad closed, end of clip |
| terminal | `terminal`, `console` | Optional log window; red log text is normal |
| failure | `failure` / `server-error` | Failed takes only: the error terminal (AUTORECORDER §1; on the v2 flow before Notepad, AUTORECORDER §2c), see rule b |

## REVIEW §4. Two rules that override first impressions
**(a) A demo running on showcase / HARNESS code is allowed** when the doc's code is incomplete and
the finding text or Notepad note says so (e.g. "the agent file never builds a graph, I added the
rest from the showcase"). That is the finding being demonstrated, **not a rerecord** and not a
status mismatch: the page is still ❌ because it doesn't work *as published*. Only flag it when
the clip hides that a harness addition was needed (no note, no narration, and the report says ✅).

**(b) The failure terminal is intentional.** Never flag a terminal that follows AUTORECORDER §1 (and §2c item 4 on the v2 flow): not as an overlay, not as a glitch, not as "a harness failure on screen", and never flag its absence when AUTORECORDER §1 says there is none. Its red text is not an overlay. Do read it, and read `logs/<page-id>.error.log`: its **Recorder verdict** section (not on camera) is the recorder's summary of the error.

Also never flag: a Next.js error overlay (real errors, evidence), the Next.js issues pill being closed (QA-RULES §1: judge the errors it listed, `next-issue` events, like any other error), a red
error card rendered by CopilotKit or the app, the docs site's own callouts (yellow "Not
available…", blue/purple "Not supported…"), blue drag-selection.

## REVIEW §5. Cases
- Everything is cut from the finished file, so what is reviewed is what is uploaded. Times of the take are moved to the file's times (1.2x, cut wait).
- Key frames: before the first message, each reply, before and after each click, new cards or errors, the last moment of the app, the end. Frames that look the same are left out; at most 8.
- Each image carries a random code; a missing or wrong code means it was not opened, and the clip becomes `look`.
- `key.json` and `meta/` hold clip names and statuses and are never shown to a reviewer.
- CI (`ci_cases.py`) makes images, times and voice text only. Answer sheets, statuses, `key.json` and results stay local: CI artifacts are public.
- The packets CI builds (`packet.py`, `ci_build.py`, `day.py`: logs, checkpoints, errors per clip) help the main session dig into a `look`. They never decide a clip.

## REVIEW §6. Answer sheets
- `2-shared/sheets/<name>.json`, written by an Opus agent (low effort) with [qa-kit/review/SHEET-BRIEF.md](../../qa-kit/review/SHEET-BRIEF.md): promise, test steps, 1 to 4 things that must be visible, what a failure looks like, what does not matter. The kind of result, never exact words.
- Tied to the page's text with the framework name left out: frameworks with the same text share one sheet, and a changed page needs its sheet looked at again.
- The author sees the page only, never our status, notes or clips. When a sheet asks for more than the page promises, the main session fixes the sheet, not the answer.
- Clips of docs-only pages need no sheet: their claim is checked against the page text.

## REVIEW §7. Results
One line per file in `3-output/<date>/review/results.jsonl` (committed): clip, sha256, status, `result`, `verdict`, reasons.

| Answers | `result` |
|---|---|
| all `seen` | works |
| any `not_seen` | fails |
| any `cant_tell` | unclear |
| some `seen`, the rest `not_tried` | partly tested |
| all `not_tried` | not tested |

`ok` needs all of: right codes; ✅ page → `works`; ❌ page → not `works`; no serious video problem or black part; for a failure video, the claim is shown and true. A ⚠️ page works with a defect, so only its claim counts.
Everything else is `look`. The main session opens the frames before deciding and writes the reason; it never decides from the reviewer's words alone.

## REVIEW §8. No review, no upload
- `loom_put.py` (the only way a file reaches Loom) refuses a file whose sha256 has no `ok`. `apply_loom.py` refuses the link. `doctor.py` fails on a linked clip filmed from 2026-12-23 on without an `ok`. There is no override switch.
- A re-mixed, cut or refilmed file is a new file and needs its own review.
- Never write a link into `assignment.json` by hand or with a one-off script.

## REVIEW §9. Acting on a rejected clip

| What is wrong | Action |
|---|---|
| Video fault (black, cut off, connection error, wrong page) | Fix the cause, refilm that page (CI `-f pages=<id>`), review the new file. |
| Voice fault | Fix the line, make the audio again, re-mix, review the new file. |
| ✅ page `fails` | One-page CI retake. It goes ❌/⚠️ only when that fails the same way again (QA-RULES §8a). |
| ❌/⚠️ page `works` | Probe or one-page retake; confirmed again → ✅. |
| `partly tested` / `not tested` | The recorder action misses a step the page asks for: add it for the next filming. The owner decides whether the current clip stays. |
| Claim not shown or not true | Check the page. Wrong claim → fix finding, note and narration. Right but not visible → fix the evidence. |

Filming needs the owner's OK first. At most 3 refilm rounds per page. Then tell the owner every change (old → new, why) and what is still bad.
