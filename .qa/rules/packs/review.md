# Review pack: judging recorded clips

Who reviews: every clip, clean ✅ ones included (no auto-pass, REVIEW §11). **New repo** first run: ✅ clips → Haiku, 5 per agent; ❌/⚠️ clips → Opus low, 7–10 per agent. **Retest day:** Haiku for every clip, 5 per agent, with REVIEW §10 on top of this brief. Every non-`pass` verdict then goes to a second, independent verifier agent (REVIEW §11).

You are one of several independent reviewers. You get **5 recorded clips** from one CI run and
judge each one on its own. You never see the other agents' work and you never edit anything: you
only read and report. Claude Code decides from your verdicts; nothing you say is written to `FINDINGS.md`
or the report automatically (QA-RULES §6).

Related: QA-RULES (status criteria, verbatim code, HARNESS edits),
AUTORECORDER (how clips are made), VOICE (narration).
Background heuristics: `qa-kit/checks/haiku-review-notes.md`.

## REVIEW §1. Where this sits
CI (no LLM): hold pages whose doc changed and resolve today's package versions (DRIFT) → record the other pages → re-attach saved narration to expected-failure clips at the new
marks (fit check flags lines that no longer fit) → `qa-kit/checks` → finished failure videos (`speed.py --run` 1.2x → `loom_badge.py` → `names.py`) and review packets (`review/ci_build.py`, from the 1x files) → upload the run artifacts (the 1x narrated files only with `keep_1x`; a ❌/⚠️ packet's `video` is then null locally).
Locally: Claude Code downloads the run (`qa-kit/tools/fetch_run.py`), collects the CI-built packets (`day.py`: every clip goes to a batch) and splits the rest 5 per Haiku agent (this brief)
→ every non-`pass` verdict to a verifier agent (`verify.py`) → Claude Code applies the confirmed verdicts (REVIEW §9; owner reviews afterwards) → clips go to `3-output/<date>/deliver/` → Loom links → HTML report.

## REVIEW §2. Inputs per clip
| Input | Where | Use it for |
|---|---|---|
| Frames | `<clip>.frames/NNN-<label>.jpg` (recorder keyframes, one per mark and checkpoint) and `<clip>.checks/red-<t>s.jpg` (one per red run). Extract more with `ffmpeg -ss <t> -i <clip> -frames:v 1 -vf scale=1280:-2 f.jpg` when a segment has none or you need a closer look. | What is actually on screen |
| Timeline | `<clip>.timeline.json`: `marks` (segment starts), `checkpoints` (`expect` / `observed` / `ok`), `keyframes`, `durationS` | Which segment is where; what the recorder expected and read |
| Events | `<clip>.events.jsonl`: actions, console, `pageerror`, failed `network`, navigation | The exact error text and when it happened. The docs site logs its own errors: use the segment, not the raw count |
| Checks | `<clip>.checks.json` from `qa-kit/checks`: `issues`, `status_signals`, `look_at` (red runs), `freezes`, `black`, `events_summary` | Free facts: start here |
| Expected status | `assignment.json` → `pages[].status` (`✅` `⚠️` `❌`) for the page whose `links[].clip` is this clip | What the report currently says |
| Finding text | `assignment.json` → `pages[].findings` (numbers), `notes`, `finding`; and those `#N` entries in the repo's `FINDINGS.md` | What the clip is supposed to show, including any HARNESS note |
| Narration script | `links[].narration` (`{clip, segments:[{at, text}]}`), plus the CI fit result (`<clip>.fit.json`, `lines[].flag`) | What the voice claims; lines CI flagged as not fitting |

Schema of timeline/events/frames: `qa-kit/recorder/SCHEMA.md`.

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

## REVIEW §5. What to flag
**Blockers only** (QA-RULES §8a): flag a page failure only when the main feature visibly fails (crash, nothing renders, no reply, error card). Missing imports, harness helpers, type errors, cosmetic gaps are *minor*: mention them in `observations` at most, never as a flag or a status change. A ✅ page that needed an obvious HARNESS fill-in is still ✅.


| Flag | Meaning |
|---|---|
| known failure now works | Expected ❌/⚠️, but the demo plainly does what the doc promises and no defect shows. Checks hint: `status_signals` "every checkpoint passed". |
| failure's error changed | Still failing, but the on-screen error / the `.error.log` Recorder verdict / the Notepad error differs from the finding text (another message, another place, another cause). |
| ✅ page now fails | Expected ✅, but the demo shows an error, nothing rendered, a failed checkpoint, or the failure terminal. |
| glitch | Black stretch, frozen screen past a plausible wait (`checks.freezes[].ok == false`), marks out of order or past the end, clip cut off, a step that clearly misfired (cursor clicking nothing, wrong page, stuck loading), harness trouble that isn't the doc's fault (server not running, connection refused, wrong port, recorder crash before the demo). |
| injected overlay | Anything drawn onto the page by the recorder: red boxes/outlines, caption pills with explanatory text, arrows, "FINDING" banners. Check every `checks.look_at` red run frame. |
| missing segment | A ❌/⚠️ finding clip missing a segment its shape, level and look require (AUTORECORDER §2b, §2c): e.g. a full level-1 clip on the original look without doc with evidence (drag-select) → ide → demo → Notepad. A missing Notepad is never a flag on look B or level 2 (they have none); a level-2 clip that ends after the demo is correct, but it needs its evidence like any other. **Sound-off check:** with the sound off, the docs part must show what is wrong or missing in the page; with only the `evidence` lines, the problem must be clear. If not, put `explanation unclear: <what is missing>` in the flags (a script or evidence fix for the next filming, not a `rerecord` on its own). **Added code check:** each block of added code (tags: QA-RULES §2; `ADDED:` lines and `addedText` only) needs an `added` mark (drag-selected in the `ide` segment) and an `added` / `added#n` voice line (`ide +`); if either is absent, flag it. `CHANGED:` / plain `HARNESS` lines never count. Also flag a ✅ clip with a Notepad. |
| formal Notepad | Headings, numbered/bulleted lists, ALL-CAPS title, long `https://` URLs. Casual lowercase with small typos is correct. |
| audio-fit | CI's fit flagged a narration line (`overlap`, `gap`, `past-end`): the saved line no longer fits the new marks. Report the line and the flag; never rewrite it (rewrites are local only). An `overlap` now means the recorder's wait for the line failed: verdict `rerecord`. |
| status honesty | ⚠️ where the main feature visibly fails: the right status is ❌ (QA-RULES §8): flag it. When the clip leaves it unclear, say so in `observations`; another run settles it (QA-RULES §8a). |

- **Clip shape (AUTORECORDER §2b):** a shape-A page (`doc`) has no IDE and no demo, and a shape-B page (`doc-terminal`) has no IDE and no app; never flag those as missing segments. Do flag a shape-C page that skipped them, and a shape-A/B clip whose voice talks about running the app.
- **Combined failure video:** a main page's video covers its `sameAs` pages, which open in the doc step as AUTORECORDER §2a describes. Judge the failure on the main page's own demo; never flag the covered pages for a missing clip (they have none on purpose). Flag a covered page that never opened, a wrong page, a frozen or blank doc, or an `also` line that names pages not shown as `missing segment` (`rerecord`). A covered page that visibly looks different from the main failure goes in the summary as a split candidate, not as a verdict.

## REVIEW §6. Verdict per clip (first match wins)
| Verdict | When |
|---|---|
| `rerecord` | Injected overlay, glitch, missing segment, formal Notepad, harness trouble. The clip can't be delivered as is. |
| `new_failure` | Expected ✅, the page now fails. |
| `finding_resolved` | Expected ❌/⚠️, the known failure now works. |
| `finding_changed` | Still failing, but the error differs from the finding text. |
| `status_mismatch` | The clip is valid, but the expected status is wrong for what it shows (e.g. ⚠️ where the main feature fails; ❌ where the page works as published and no doc defect shows). |
| `pass` | Valid clip, consistent with the expected status and finding text. |

Audio-fit flags don't change the verdict on their own (except `overlap` → `rerecord`, REVIEW §5): report them in `audio_fit`.

## REVIEW §7. Output
One JSON object per clip, in a JSON array of 5:

```json
{
 "clip": "LANGGRAPH-react-04-UseInterrupt",
 "expected_status": "❌",
 "verdict": "pass",
 "observed_status": "❌",
 "observations": [
  {"t": 41.5, "segment": "demo", "text": "interrupt picker shows 'Tomorrow 2:00 PM'; demo uses the showcase graph (harness note in finding #7)"},
  {"t": 88.0, "segment": "evidence", "text": "'Not supported on LangGraph (TypeScript)' drag-selected"}
 ],
 "on_screen_errors": ["exact quote of an error on screen (or in the .error.log Recorder verdict, marked as such), with t"],
 "notepad_text": "exact quote of the Notepad note (best effort)",
 "audio_fit": [{"at": "demo2", "flag": "overlap"}],
 "flags": ["injected overlay 126-140s"],
 "confidence": 0.8
}
```

- `observations`: what you saw, each with a time in seconds and the segment, most important first.
- Quote on-screen errors and Notepad text **exactly** (they are compared with the finding text).
- `flags`: short strings from REVIEW §5; empty for a clean pass.
- `confidence` 0–1. Below 0.6 when frames are unreadable, a segment has no frames, or you
  inferred instead of saw. Say what would settle it.
- Don't invent problems. Each claim needs a frame, an event, or a checks field behind it.

## REVIEW §9. Acting on the verdicts
The reviewers stay read-only; the agent that dispatched them must act on **every** verdict before upload (WORKFLOW A7-8, B5):

| Verdict | Action |
|---|---|
| `pass` | Upload. |
| any non-`pass` the verifier rejects (REVIEW §11) | No change: treat the clip as `pass` on the verifier's reading and list the rejection in the summary. |
| `rerecord` (verifier confirmed) | Fix the cause (recorder action, harness, server), refilm (CI `-f pages=<ids>`, or one local take for a page that keeps failing in CI), review the new take. |
| `new_failure` (verifier confirmed) | One-page CI retake: `gh workflow run daily.yml -f pages=<id>`. The ✅ page goes ❌/⚠️ only when the retake fails the same way again (its packet reviewed and verified like any clip). Retake works → stays ✅, the first take was a bad take: say so. |
| `finding_resolved` / `finding_changed` / `status_mismatch` (verifier confirmed) | Probe the page (runs per QA-RULES §8a) or a one-page CI retake. Confirmed again → update status, `FINDINGS.md`, evidence, Notepad note, narration (+ audio), then edit the clip if it stays natural, else refilm (WORKFLOW A8); review again. Not confirmed → no change, say so. |
| audio-fit flag | Shorten the line, regenerate it locally, re-mix. |

At most 3 refilm rounds per page. Then tell the owner: every status, finding or narration change (old → new, why), and what is still bad.

## REVIEW §10. Packet review (logs first, then key frames)
Supersedes the inputs of REVIEW §2 and the output of REVIEW §7 when packets are used (every retest day, and the ✅ clips of a new repo).

1. **Supervisor:** `python 2-shared/qa-kit/review/day.py 3-output/<date>` takes the packets CI built (`--rebuild` to build them here: needed when the repo or a clip changed after the run): per clip contact sheets (`<clip>.sheet.jpg` + `<clip>.sheet-2.jpg`, ≤ 12 labelled tiles at the take's key moments, 6 per image so they stay sharp) and a card (`<clip>.card.md`, ≤ 60 lines: demo route opened, config file, expected status, finding, Notepad note, narration, checkpoints, Expected UI, UI timeline, errors, Recorder verdict, free-check flags), rewrites `review/verdicts/auto-pass.jsonl` empty (no auto-pass, REVIEW §11) and writes `review/packets/batches.json` (newest take of every clip, 5 per batch, each with its dig-in paths: events, timeline, recorder keyframes, video, error log, config). The supervisor hands each Haiku agent one batch and [qa-kit/review/HAIKU-BRIEF.md](../../qa-kit/review/HAIKU-BRIEF.md); it never reads packets itself.
2. **Logs first:** checkpoints, Expected UI and the UI timeline give the first verdict. A UI timeline line is evidence that the element was in the page, with or without a tile. The agent's own words are never evidence of an effect.
3. **Then key frames** confirm it against the screen (`saw`: what log and frames show, quoting the on-screen element). If log and frames disagree, or the deciding point is unclear, the **same agent digs in**: the clip's full events log, the page's block in the repo's `autorecorder/config`, the recorder keyframes, and up to **6 extra frames** (`dug_in: true`). Harness wiring on screen (HARNESS / `CHANGED:` additions) and the route variant opened (card header) are read from the config, never judged as the doc's feature.
3a. **✅ page:** `new_failure` only when log **and** frames both show the promised effect missing. In the log but in no frame (off-screen, zero size) → `pass` with a `rendered, off-screen` note. In a frame but not in the log → `pass`. One take is never proof of a status change (REVIEW §9, §11).
4. **Treat every card flag:** `[defect]` (claim-contradicted, audio, evidence-not-selected, added-code, checks issues) → `rerecord` unless the log or frames clearly disprove it; `[attention]` (claim-not-in-take, reply-only, no-effect-checkpoint, red runs, stale-link, dropped narration lines) → check the UI timeline and the tiles and say what was found. `claim-not-in-take` is `[attention]` unless a checkpoint or the UI timeline contradicts the claim (`claim-contradicted`, `[defect]`). The added-code flag only counts `ADDED:` lines and `addedText`.
4a. **Key-moment sheet:** the sheet (≤ 12 tiles) is built from the take's key moments: expected-UI checkpoints (`ui:<name> seen / MISSING`), errors, the first UI change after each prompt or click, each click (before / after), reply finished, demo end, plus one tile each for doc, evidence, ide (an `added` block first) and Notepad. Each tile label says what happened (`1:31 ui: buttons Approve, Reject`, `1:33 click Approve`). The card adds **UI timeline** (≤ 10 lines: t, kind, text) and **Expected UI** (seen / missing with t). Use them before asking for extra frames. A take with no step / ui / click events in the demo (e.g. a React Native take whose page action logs none) gets fixed demo tiles instead (start, after the prompt, result, end).
5. REVIEW §4 still applies (never flag the failure terminal, overlays, CopilotKit error cards, callouts, drag-selection); threads 401/403 → `rerecord` (QA-RULES §9a); verdicts as REVIEW §6.
6. **Output:** one compact JSON line per clip: `{"clip","saw","verdict","observed_status","evidence" (log line, tile label, frame time or events lines),"confidence","flags","dug_in"}`.

## REVIEW §11. Every clip reviewed, second-agent verify
1. **No auto-pass:** every clip is reviewed, clean ✅ clips too (owner, 2026-12-07). `packet.py` still computes `auto_pass` (✅, every checkpoint and Expected UI item ok, recorder pass, no flag, no demo error, no glitch, page and doc unchanged); `day.py` only uses it to tell the reviewer the clip is clean ("confirm the promised effect in the frames"). `review/verdicts/auto-pass.jsonl` is rewritten empty.
2. **Verify:** every non-`pass` first verdict (`new_failure`, `finding_changed`, `finding_resolved`, `status_mismatch`, `rerecord`) goes to a second, independent verifier agent: `python 2-shared/qa-kit/review/verify.py 3-output/<date>` writes `review/packets/verify-batches.json` (3 clips per agent, each with the card, sheets, first verdict, run dir, events, keyframes, video and config path). The verifier follows [qa-kit/review/VERIFY-BRIEF.md](../../qa-kit/review/VERIFY-BRIEF.md): full events, config, as many extra frames as it needs; it writes `{"clip","first_verdict","confirmed","reason","evidence"}` per clip to `review/verify/<batch>.jsonl`. When a clip has several verdict lines, the newest verdict file wins.
3. **Status change:** a ✅ page goes ❌/⚠️ only after the verifier confirms **and** a one-page CI retake (`gh workflow run daily.yml -f pages=<id>`) fails again (REVIEW §9). A rejected verdict changes nothing.
