# qa-kit/review

The review every clip needs before upload: rules, steps and commands in [packs/review.md](../../rules/packs/review.md) (REVIEW §1, §2).

| File | Job |
|---|---|
| `sheets.py`, `SHEET-BRIEF.md` | answer sheets per doc page, saved in `2-shared/sheets/` |
| `hear.py` | what the voice really says (faster-whisper, local) |
| `cases.py`, `CASE-BRIEF.md` | key frames and strips from the finished file; the reviewer's brief |
| `ci_cases.py` | runs the slow part of `hear.py` and `cases.py` in CI (job `review-prep`); both reuse its output by sha256 |
| `results.py` | answers → `3-output/<date>/review/results.jsonl` |
| `../report/gate.py` | blocks an upload or link without an `ok` |
| `packet.py`, `ci_build.py`, `day.py` | log packets, built by CI. Extra help to look into a flagged clip; they decide nothing |
| `consistency.py` | same doc page, different status across frameworks |

The rest of this page describes the log packets.

## Per clip

| File | Contents |
|---|---|
| `<clip>.sheet.jpg`, `<clip>.sheet-2.jpg` | 2-column contact sheets, 800×450 tiles with a `m:ss what happened` strip, ≤ 12 tiles, **6 per image** (2×3, ~1600×1450: one 12-tile image got downscaled by the reviewer model and blurred; owner, 2026-11-25). Key moments by priority: `ui:<name>` expected-UI checkpoints (seen / MISSING), errors (demo errors, `ui` error events, `step-missing`, failure terminal), the first `ui` event after each prompt-sent / click, each click (just before / +0.8 s), reply finished, demo end; then one tile each for doc, evidence (+3 s, max 2), ide (the first `added` mark when there is one), notepad +4 s, and the final frame. Tiles within 1 s of a more important one are dropped. Takes without step/ui events (recorded before 2026-11-25) get the old fixed demo tiles (demo start, after prompt/click, demo result, demo end) |
| `<clip>.card.md` | ≤ 60 lines: header (run, page, doc, demo route opened, config file), expected status (to compare after the log and the frames), finding one-liners, report notes, Notepad note (`FINDING_NOTES`), narration lines, flags, tile list, checkpoints, Expected UI (seen / MISSING with t), UI timeline (≤ 10 lines of `ui` / `click` / `step` events), demo-segment errors (deduped, docs-site noise removed), `.error.log` Recorder verdict |
| `index.json` | per clip: `status`, `risk` (defect flags), `attention` flags, `auto_pass`, `review_why`, `ui_seen`, `dig_in` (paths), sheet size, seconds |

## Free checks (flags on the card)

| Flag | Tier | Rule |
|---|---|---|
| `reply-only` / `no-effect-checkpoint` | attention | ✅ page whose only deciding checkpoints are `reply` (or none): the reviewer must find the UI effect in the UI timeline or a frame; never auto-passed |
| `claim-contradicted` | defect | ❌/⚠️ (owner, 2026-11-25): the note/narration says nothing showed ("nothing renders", "no buttons", "just plain text" ...) but a `ui:` checkpoint passed or the UI timeline logged buttons / a surface / an iframe ... in the demo |
| `claim-not-in-take` | attention (was defect until 2026-11-25) | ❌/⚠️: quoted strings, error names (`RUN_ERROR`, `…Error`, 4xx/5xx) and "log/error says X" claims in the note or the demo/notepad narration that appear nowhere in events, `.error.log`, the error-terminal cast, checkpoints or the record log |
| `audio` | defect | narrated mp4: audio stream present, mp4 ≈ webm (±2.5 s), each narration line ends before the clip end, no ≥ 1.5 s silence (`silencedetect -42 dB`) inside a line's window (fit.json), CI fit flags. A line fit.json marks `dropped: no mark` (its mark isn't in the take, left out of the mix) is `[attention]` |
| `evidence-not-selected` | defect | record log says `Text not on screen, not selecting` for the page (whatever the evidence checkpoint says) |
| `added-code` | defect | ❌/⚠️ (owner, 2026-11-25): only `ADDED:`-tagged lines and legacy `addedText` count; `CHANGED:` / plain `HARNESS` never raise it. Flags: an `addedText` not found in its file; added blocks with no `added` (or legacy `ide +`) narration line; a take from the new recorder with ADDED code but no `added` mark. Attention: more `added` lines than blocks; an `ide +` line with no added code. Backend files not in the page's IDE tabs are not seen |
| `stale-link` | attention | `--post-upload` only: the page was filmed in this run but `links[].filmed` is older |
| `checks: …` | defect / attention | `qa-kit/checks` `issues` (defect), `status_signals` and red runs (attention) |

## Not done here (later, recorder core: REVIEW-BLINDSPOTS 2026-11-24 items 4–9)

- Keyframe after each drag-select hold and at "result settled"; `settled` mark; evidence checkpoint ok only when `getSelection()` holds the text (items 8, 9, 13).
- Log the successful agent run request (URL, agent id) and runtime `/info`, so a wrong agent/port can be flagged (item 4).
- Explicit `expect: fail` checkpoints on known-defect pages and an `effect` checkpoint on every UI-change page (items 1, 14).
