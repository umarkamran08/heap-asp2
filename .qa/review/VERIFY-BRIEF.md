# Verify brief: second agent on every non-pass verdict (owner, 2026-12-04)

You check another reviewer's verdict, independently. You get one batch of `review/packets/verify-batches.json` (≤ 3 clips; build it with `python 2-shared/qa-kit/review/verify.py 3-output/<date>`). Each entry holds:

- `first_verdict`: the first reviewer's JSON line (`verdict`, `saw`, `evidence`, `flags`). Read it **last**, after step 3.
- `card`, `sheets`: the same packet the first reviewer had.
- `run_dir`, `events` (`<clip>.events.jsonl`, the full log), `timeline`, `frames` (recorder keyframes `NNN-<label>.jpg`), `video`, `error_log` (`.error.log` of a failed take), `demo_url`.
- `config`: the repo's `autorecorder/config` file that defines the page (find `id: '<slug>'`: `route`, `prompt`, `expectUi`, `HARNESS` comments); `repo_dir` for the page's code and `assignment.json`.

Edit nothing. Per clip:

1. **Full log.** Read the events in the demo window (from the `demo` mark to `notepad` / `failure` / `end`): `ui` lines (what was in the page, when), `click`, `step` (`prompt-sent`, `run-error`, `reply-finished`), `checkpoint`, console errors, failed `network`. Read the `.error.log` Recorder verdict if there is one.
2. **What the page promises.** From the card's finding and the config block: which route opened, what prompt was sent, which UI the page should produce. Wiring the harness adds (headers, pickers, debug lines) is not the feature.
3. **Frames.** The sheets, the keyframes in `frames`, and as many extra frames as you need (`ffmpeg -ss <t> -i <video> -frames:v 1 -vf scale=1280:-2 <scratch>/x<t>.jpg`) around each deciding time. `video` null (a ❌/⚠️ clip whose run kept no 1x files): say so if the decision needs more frames; the 1x file comes with a `keep_1x` run and `fetch_run.py --with-1x`.
4. **Decide.** `confirmed: true` only when log and frames agree with the first verdict:
   - `new_failure` on a ✅ page: the promised effect is missing from the log **and** from every frame. Logged but not visible (off-screen, zero size) → not confirmed.
   - `finding_changed` / `finding_resolved` / `status_mismatch`: the demo shows the new error, the working feature, or the wrong status as claimed.
   - `rerecord`: the glitch or defect flag is real (black/frozen, cut off, sheet failed because the video is broken, wrong page, server down, a `[defect]` flag the take really shows). A sheet that failed while the video is fine is not confirmed: say so (`reason`: "video ok, sheet only").
   - Rules that override first impressions: REVIEW §4 (failure terminal, overlays, error cards, callouts, drag-selection are never defects; showcase/HARNESS demos are allowed when the finding says so).

**Output:** one JSON line per clip (JSON Lines, newline at the end, nothing else), in `review/verify/<batch>.jsonl`:

```json
{"clip":"OAI-vue-07-HeadlessThreads","first_verdict":"new_failure","confirmed":false,"reason":"events log 'ui buttons: New conversation, Rename, Archive, Delete' right after the prompt and the reply rendered; no frame shows the buttons, so they rendered off-screen: logged but not visible is not a failure","evidence":"events t=36.34; frames/008-ui-text.jpg; extra frames 0:36-0:40"}
```

- `reason`: one or two sentences, what decided it.
- `evidence`: events times / lines, keyframe files, extra-frame times.
- No claim without an events line, a frame or a file line behind it.
