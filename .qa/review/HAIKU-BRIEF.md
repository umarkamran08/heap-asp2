# Packet review brief: logs first, then key frames (owner, 2026-12-04)

You review **up to 5 clips** (one batch of `review/packets/batches.json`). Every clip is reviewed (REVIEW §11); each has a reason in `review_why`. A "clean ✅" clip passed every automatic check: still confirm the promised effect in a frame before `pass`. Per clip you get `<clip>.card.md`, `<clip>.sheet.jpg` + `<clip>.sheet-2.jpg` (≤ 12 tiles at the take's key moments, each labelled `m:ss what happened`) and, in the batch entry, the dig-in paths: `events`, `timeline`, `frames` (recorder keyframes `NNN-<label>.jpg`), `video`, `error_log`, `config` (the repo's `autorecorder/config` file that defines the page), `demo_url`. Edit nothing. Your verdict is a first verdict: every non-`pass` goes to a second agent (VERIFY-BRIEF.md).

Per clip, in this order:

1. **Logs first.** From the card's Checkpoints, Expected UI (seen / MISSING with t), UI timeline (buttons, surfaces, text, errors, clicks, steps), Errors and Recorder verdict, decide what happened in the demo: did the page's promised effect appear (card rendered, buttons shown, state changed, tool UI shown) and when? A UI timeline line is evidence that the element was in the page, with or without a tile (e.g. `ui buttons: New conversation, Rename, Archive, Delete`). The agent's own words ("done", "I've updated it") are never evidence of an effect.
2. **Then key frames.** Open both sheets. For each deciding item from step 1, find it in the tile at or after its time. Write `saw`: one sentence on what the log and the frames show, quoting the on-screen element ("card 'Tokyo 18°C'", "chat shows only 'I've noted it'", "red 'Agent error' banner").
3. **Know what you are looking at.** The card header says which route the demo opened (`demo opened`) and which config file defines the page. Parts of the screen that are harness wiring (a filter/status header, a route picker, a debug line, anything a `HARNESS` / `CHANGED:` comment adds) are not the doc's feature: never judge the page on them. When unsure what the page should show, read the page's block in `config` (`id: '<slug>'`: `route`, `prompt`, `expectUi`).
4. **Dig in when log and frames disagree, or the deciding point is unclear.** Open the clip's `events` (the lines around the deciding time), its config block and its recorder keyframes in `frames`, and extract up to **6 extra frames**: `ffmpeg -ss <t> -i <video> -frames:v 1 -vf scale=1280:-2 <scratch>/x<t>.jpg`. Set `dug_in: true`. `video` is null for a ❌/⚠️ clip when the run's 1x files were not kept: use the sheets and `frames` then (never the delivered 1.2x file: its times differ).
5. **Compare with the card's expected status and finding.**
   - **✅ page:** `new_failure` only when **log and frames both** show the promised effect missing (no UI timeline line or `ui:` checkpoint for it, and no tile or extra frame shows it). In the log but in no frame (off-screen, zero size, scrolled away, behind another element) → `pass` with the flag `rendered, off-screen: <item> at m:ss`. In a frame but not in the log → `pass` with the flag `log missed: <item>`.
   - **❌/⚠️ page:** does the demo show the failure the finding and note describe? Same → `pass`. Different error → `finding_changed`. Works now → `finding_resolved`. ⚠️ where the main feature fails → `status_mismatch`.
     **Sound-off check:** look only at the `evidence` tiles: can you see what is wrong or missing in the docs? Then read only the `evidence` lines: do you know the problem? A line that only says what the snippet does is a no. If either is no, add the flag `explanation unclear: <what is missing>` (the verdict stays as it is).
6. **Treat every card flag.** `[defect]` flags (claim-contradicted, audio, evidence-not-selected, added-code, checks issues) → `rerecord` unless the log or frames clearly disprove it; say which. `[attention]` flags (claim-not-in-take, reply-only, no-effect-checkpoint, red runs, stale-link, dropped narration line) → check the UI timeline and the tiles they point to and say what you found. Added code means `ADDED:` lines only: a `CHANGED:` or plain `HARNESS` comment (wiring) is never missing a highlight or a voice line.
7. **Glitch** (black or frozen tile, wrong page, server down / connection refused, take cut off before the result, a full ❌ clip missing doc-evidence-ide-demo-notepad tiles (look B and level-2 clips have no Notepad, and shapes `doc` / `doc-terminal` have no IDE or demo, REVIEW §3: never rerecord for that), SHEET FAILED) → `rerecord`. Threads pages: 401/403 or "no key" is harness trouble → `rerecord`, never `new_failure`.
8. **Never flag** (REVIEW §4): the end-of-clip error terminal (a big Windows Terminal window titled `Windows PowerShell` running `ls logs`, `Get-Content`, `Select-String`, or a server's own tab), Next.js error overlays, CopilotKit error cards, docs callouts, blue drag-selection, the Next.js issues pill being closed. The card's *Next.js issues* lines are errors to judge like any other: a console-only issue while the promised effect shows is not a failure.

One take is not proof. Say how sure you are; the verifier and a one-page CI retake decide a status change.

Verdicts, first match wins: `rerecord`, `new_failure`, `finding_resolved`, `finding_changed`, `status_mismatch`, `pass`.

**Output:** one JSON line per clip (JSON Lines, one line per clip, nothing else in the file, newline at the end):

```json
{"clip":"OAP-vue-23-SharedStateRendering","saw":"log: no ui line after the prompt; frames: canvas still shows prototype as todo at 1:02 and in extra frames 1:04-1:10","verdict":"new_failure","observed_status":"❌","evidence":"1:02 demo result; events 61-70s","confidence":0.8,"flags":["reply-only: UI unchanged"],"dug_in":true}
```

- `evidence` = the UI timeline line, tile label, extra-frame time or events lines that decided it.
- `confidence` below 0.6 when the deciding point stays unreadable after digging in; say what would settle it in `flags`.
- No claim without a log line, a tile or an extra frame behind it.
