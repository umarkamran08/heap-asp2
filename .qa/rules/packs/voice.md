# Voice pack: narration for finding clips

Applies to every clip that reports a broken doc page: level 1 (blocker, full script) and level 2 (already reported ⚠️/❌, short script) of QA-RULES §8a. Working and minor-issue clips have none. The narration covers the whole video, in the owner's cloned voice, as if recorded live.

## VOICE §1. Voice
- Service: **Fish Audio**, free model `s2.1-pro-free` (header `model: s2.1-pro-free`).
  Key: `FISH_API_KEY` in the workspace `4-private/.env` locally, a GitHub secret in CI. **Never print or commit it.**
- No saved voice on the free tier: each request sends the reference clip + its transcript.
  - Reference: `4-private/voice-private/reference-new.wav` (102 s of the owner talking naturally through a testing script, recorded 2026-11-08; cleaned: high-pass, levelled, mono 44.1 kHz).
  - Transcript: `4-private/voice-private/reference-new.txt` (faster-whisper, technical terms corrected by hand).
  - Tool: `qa-kit/narrate/narrate.py` (tts, fit, mix, rewrite; see its README).
- Known limit: tone stays fairly even through a clip. Accepted as good enough (2026-11-07).

## VOICE §2. What may be public
- Generated narration audio **may** be committed to the public repos.
- The raw voice reference samples (`4-private/voice-private/*.wav`, `*.mp4`) and all API keys **must never** be committed. CI never needs them: it only reuses saved mp3 lines.

## VOICE §3. Video
- **Cuts only to remove a contradiction.** Normally the video stays as recorded and the narration fits the real timing. When a clip's error differs from its note/narration, it may be trimmed or cut so the clip and the voice report the same, real error, only if it stays natural (few cuts) and the demo still shows the real error. Otherwise refilm (WORKFLOW A8).
- **Silences are fine**: one short `sent`/`waiting` reaction is enough, no need to fill the rest of an agent wait with talk. During a silence the room tone keeps playing, so it never sounds dead.
- **No click or typing sounds**: voice + room tone only (`narrate.py mix` adds clicks only with `--foley`).
- **Background:** constant room tone (low fan hum + faint hiss), **steady at one fixed level for the whole clip** (no fades or ducking), slightly audible, at 60% of its original level (`BG_LEVEL` in `narrate.py`; about 24–28 dB below the voice). Gaps never sound digital.

## VOICE §4. Lines and slots
- Each script line is attached to a timeline mark label: `label` (first occurrence) or `label#n` (nth occurrence, 1-based), e.g. `doc`, `ide`, `demo`, `evidence#2`, `result`. Labels: AUTORECORDER §4. A second line in the same segment uses `at: "+"` (starts right after the previous line), never an invented label like `demo2`.
- A line's slot runs from its mark to the next line's mark. Each line is generated separately and placed at the start of its slot.
- `evidence` sits inside the `doc` segment, so the `doc` line's slot ends at the first `evidence` mark, not at `ide`. A `+` line shares its slot with the line before it.
- The recorder waits for each line to finish before the next narrated mark (`voiceGate`), so a line can't overlap it. Still keep lines short: a long line only makes the clip wait. Size each line at **~2.5 words/second** of its slot (`narrate.py fit` prints `targetWords` per line).
- Gaps between lines are allowed (the fit check reports them but never flags them).
- Avoid big silences when writing the script (size each line to cover the movement after it), never by cutting the finished video: a cut makes the hand and scroll jump, puts the timeline, checks and review frames out of step, can break the room tone or clip a line, and means redoing the badge. Short leftover pauses stay. Only the long agent wait in demos is cut (`speed.py`).
- A line whose mark is missing in the take is dropped from the mix (`<clip>.fit.json`: `dropped: no mark`), never played over another segment. So hang the closing `+` line on `result`, never on `waiting` (which only fires on a slow reply).

Demo marks the voice can follow (emitted by the standard flows: `sendPrompt` / `waitForAgentResponseCompletion` on web, `runAndroidChat` on React Native; a page action of its own may emit none, and a React Native page with no prompt has no `action#2`, so check the latest timeline):

| Mark | When it fires |
|---|---|
| `demo` | the demo segment starts; the app is still loading |
| `action` | web: right before the prompt is typed. React Native: the engine's own `action` comes first, so the prompt line is **`action#2`** (fires when the prompt is pasted) |
| `sent` | right after the prompt went out (`sent#2` for a second prompt) |
| `waiting` | Once, only while no reply is on screen (optional line; dropped when the reply is quick): ~7 s after the send on the v2 flow, web and React Native (AUTORECORDER §2c, plus an optional `waiting#2`); on the old flow React Native only, ~8 s |
| `result` | the reply has been judged: finished, given up on, or never came (`result#2` for a second prompt). On React Native, and on web when no reply came, the demo stays on screen until the `result` line and its `+` lines end; on a web reply that finished, only the reading pause follows |

Finding clip shape, ~7-9 lines (level 1; level 2 in VOICE §5a):

| Mark | What the line says |
|---|---|
| `doc` | which page, which framework, that I'm reporting a problem on it (rule 1) |
| `evidence` / `evidence#n` | what is wrong or missing at the highlighted doc text, one line per highlight (rule 1) |
| `ide` | my project, the doc's code in it (rule 3) |
| `added` / `added#n` | each added block, when the clip voices it (rule 3) |
| `versions` | as the IDE opens the versions file: a short, casual "these are the versions I'm on" in varied words. Never read a version out (rule 3). The recorder marks it only when the script has this line |
| `demo` | "let's run it" style. **Never the problem here**: the app is still loading |
| `action` (`action#2` on React Native) | what I'm asking the agent |
| `sent` or `waiting` | one short, natural reaction while it works ("hm, it's thinking", "taking a sec"). Never a stock narrator line such as "ok, it's going, let's watch the progress" (rule 2) |
| `result` | what's wrong, as seen on screen, in general terms (rule 4) |
| `also`, `also#n` (combined failure video only, AUTORECORDER §2a) | one per covered page, while its evidence is highlighted: that page has the same issue (rule 8) |
| `notepad` | recap (full clips only, rule 5) |
| `+` | polite close, last line of the clip (rule 6) |

## VOICE §5. Script rules (owner's instructions)
**Write each script fresh for its page.** Read the page's `finding`, its evidence, its prompt (`tools/probe-prompts.json` or the page config) and the latest timeline (which marks the clip has), then write lines for this clip. The lines below are examples of tone, not templates. A sentence may repeat in one or two clips, never in most of them; `narrate.py lint <repo>` warns when one sentence is in more than 3 scripts.

1. **Doc page (`doc`):** don't explain what the page or feature is. Only say which page we're on and for which framework, and that we're reporting a problem (⚠️: a small issue). Vary the wording, e.g.:
   - "Ok so this is the Components page for Google ADK, and there's a problem here I want to show."
   - "Alright, I'm on the frontend tools page for Agno, umm, reporting an issue with this one."
   - "So this one's the state rendering page, Deep Agents on React Native, and it's not working right."
   - **Four things every finding script says, each while it is on screen** (owner, 2026-12-21; full clips and doc-only clips, both levels): (1) what the page promises, (2) what is there instead, (3) where the missing piece should be, (4) what happens because of it. On a full clip 1-3 are `evidence` lines in the docs and 4 is `result`. A viewer who hears only the `evidence` lines must know the problem.
   - **Evidence line (`evidence`, while the faulty doc text is drag-selected and held):** what is wrong or missing at the highlighted text, in plain words. A line that only says what the snippet does ("this line should let the agent answer with cards") is not allowed. Use two highlights when the promise and the gap are in different places.
   - **The docs look right and only the run fails:** highlight the promise and the code it gives, say the page gives no warning, and show the real error or result. Never guess a cause: a cause is spoken only when it is in `FINDINGS.md` and was tested.
2. **No timing-specific lines.** The voice can't be synced to an exact click or moment, so never say "let me click it", "now I'm typing", "there it is". React to a mark loosely, as a person would while it happens: "ok, it's working on it", "taking a bit", "and that's done". **No robotic narrator lines** (owner, 2026-12-03): never announce what the viewer already sees ("ok, it's going, let's watch the progress", "now let's observe the result"); sound like someone talking while they test.
3. **IDE part (`ide`):** that this is my project with the doc's code in it, in varied words ("so here's my project, the code's straight from the page", "this is the app, I just copied the doc's code in"). If the tester had to add code to make the page run at all (`ADDED:` blocks), one line per block says it wasn't on the page and what it is (e.g. "the ADK agent"). Each such line attaches to its block's own mark, `added` (first block), `added#2` (second) ... (a bare `added` written again counts as the next block: the k-th bare line is `added#k`, any label), so the voice plays while that block is selected (the recorder holds the selection until the line ends). Without added code, the IDE holds on the lines the finding is about (AUTORECORDER §2 item 2) and the `ide` line can name them. Wiring changes (agent ids, runtime URLs, ports) get no line. Nothing added → no added line. `ide +` is only the fallback for added code without an `ADDED:` tag: it plays at a fixed time after the `ide` line, not on the highlight. **Never say a version number** anywhere in the narration: versions change often and every mention would need new audio. The versions file on screen shows them.
4. **Demo (`demo` → `result`):** `demo` only starts it ("let's run it", "ok, let's try it out"). `action` says what I'm asking for, `sent`/`waiting` reacts while it works, and `result` says what went wrong, as a result (rule 2): ❌ what should have happened and what you see instead; ⚠️ the main part works, then the small defect. `result` ties what you see to the doc text that was highlighted ("so that tool never reaches the agent, and the background stays the same"). Never state a cause the viewer has not been shown. **Describe what's visible in general terms**: no exact numbers, counts, error codes or quoted wording that could differ between takes ("the progress never moves", not "it stays at 0 of 2").
5. **Notepad (`notepad`, full ❌/⚠️ clips):** the note has three parts in this order: what the doc says should happen → what happened instead → why it broke / what's missing. The voice recaps those in plain words while Notepad stays open (the recorder holds Notepad until these lines end). Same content as the note, not word-for-word.
6. **Ending:** a short, polite ask to look into it, the last line of the clip (the `notepad` `+` line on full clips, the `result` `+` line on level-2 clips). Different wording per clip; "kindly fix it" is overused. Examples (not a list to cycle through):
   - "That's the one, could you have a look?"
   - "So yeah, that needs looking at."
   - "Anyway, that's what I found here, please take a look."
   - "So, umm, worth a look when you get a chance."
   - "That's it for this page, it needs a fix."
7. Style: casual, short sentences, natural fillers ("ok so", "basically", "yeah"), plus **a few "umm" / "uh" / "ahh"** (one or two per segment, at natural hesitation points, not every sentence). Don't over-explain. Spell out what TTS would misread ("example dot com").
8. **Also lines (`also`, `also#2` …, combined failure video, AUTORECORDER §2a; owner 2026-12-10):** exactly one short line per covered page (~3-5 s, names only is fine for repeats), on its own `also#n` mark in the doc step: it starts as the hand goes to that page's sidebar link and plays through the highlight ("Same on catalogs, the agent never gets the components"). True whatever the demo shows later; no reasons beyond the main page's. On look B the line starts when its page opens (the hand goes to the sidebar under the end of the line before), and a `+` after the last `evidence` can introduce the covered pages. On a look-B `docsAfterDemo` page these lines come after `result`: the demo first, then the `evidence#n` line with the reason, an optional `+` that introduces the covered pages, the `also` lines, and the closing `+`. Otherwise the doc step before it explains the main page's problem in detail, one `evidence` line per highlight (what is wrong and why it breaks, ~35 s in all), and the `result` lines say the covered pages fail for the same reason.

## VOICE §5a. Short script (level 2: already reported)
The clip is doc → evidence → IDE → demo and ends there, with no Notepad. Short, but it still says the four things of rule 1. About 7-9 lines: `doc` (page + framework, rule 1), one or two `evidence` lines (what is wrong at the highlighted text), `ide` (+ `added` lines when the clip shows added code, rule 3), `versions` (optional, short), `demo`, `action` (`action#2` on React Native), `sent` or `waiting`, `result` (same problem as the report row, in one or two sentences, tied to the highlighted text), then `+` with the close (rule 6). One sentence of cause at most: the team already reported it.

## VOICE §5c. Doc-only and doc-terminal clips (AUTORECORDER §2b shapes A and B)
About 4-6 lines: `doc` (page + framework, a problem on it), one `evidence` line per highlight saying what is missing or wrong there, then the reason the page can't work as written (`evidence +`). A `dead-link` line (shape A with `docLink`) says the link the page points to is dead. Say what goes wrong for the reader ("you change a task and the agent never knows about it"), not only what is missing. The closing ask names the missing piece and where it goes ("put that same warning on this page"), never just "add that" or "make the two match". A line about another docs page plays while that page is open. Shape B adds a `terminal` line on the error, in general terms. Level 1 continues with `notepad` (recap) and `+` (close); level 2 closes on the last line before. Never mention VS Code, "my project" or running the app.

## VOICE §5d. Scripts for the v2 finding flow
For pages on the v2 flow (AUTORECORDER §2c: look B or `findingFlow: 'v2'`). Same voice and style as VOICE §4-§7: casual, a few "umm"/"uh", no version numbers, no timing-specific lines. What changes is how each line is sized: **it has to cover the movement or wait that follows its mark**. The video waits for the voice, never the reverse. Short natural pauses (≤ 1-2 s) are fine. Longer silences are reported but never fail the take or get flagged in review (owner, 2026-12-16): only a voice-over that is wrong (doesn't match the screen) or weird (garbled, cut off) is flagged.

- `doc`: covers the doc settling (~5-8 s).
- `evidence` (one per spot, level 2 too): starts **before** the travel, so it covers the travel (≤ ~3 s), the drag and the hold (~8-10 s). Say what's wrong there (VOICE §5 rule 1). On a full clip the docs part takes about 20-25 s in all.
- `evidence` on another docs page (`page`): the line starts when that page opens and covers the way to the spot (~4-7 s, more with tabs to click), so it names the page first and the fact last. With `endAt` the closing `+` covers the hand's last move (~2-5 s).
- `ide` + `ide +`: together cover the code tabs (~12-14 s on a three-tab page on CI). Then a short `versions` line ("and these are the versions it installed today"): VERSIONS.md opens on it. Without it, the switch and the taskbar click run after the voice, in silence.
- React Native demo: `demo` (short), then `action` (the engine's own mark when the mirror is up). It covers the app opening (~10 s): what's on the screen. Then `action#2` covers paste + send (~8 s): what I'm asking and what should happen.
- `click` (optional): a tap before the prompt (RN suggestion chip), what's tapped.
- `sent` (short reaction), `waiting` (optional: dropped when the reply comes quickly, which is fine), `waiting#2` (optional, only on pages whose agent takes 40 s or more: a second short "still going" line ~30 s later), `result` + `+`.
- `terminal` (optional): one short line while the server terminal is up, right before `demo`: the app is already running. If the terminal shows an error, say it is a separate one only when that was checked; otherwise leave the line out.
- `server-error` (only when a server prints an error): what the terminal shows, in general terms.
- `also`, `also#2` … (only when the page's video covers `sameAs` pages, AUTORECORDER §2a): rule 8, one per covered page; after the last `evidence`, before `ide` (look B `docsAfterDemo`: after `result`).
- `notepad` + closing `+`.
- Level 2: the closing `+` follows `result`; the clip stops right after it, so nothing needs to cover a tail. On React Native the phone screen is still under these lines: keep the closing lines (after `result`) under ~25 s; the clip checks don't count that still tail as a frozen video.
- If VERSIONS.md is the page's main IDE file: `ide` (short), then `versions` straight after it, then the `added` / `+` lines over the other tabs.
- Doc-only shape (`shape: 'doc'`): `doc`, one `evidence` per spot (say what's missing or wrong), `dead-link` if the page links to a 404, `also` when the page covers others, `notepad` + closing `+` (level 2: the closing `+` follows the last `evidence`, or `also`).
- Build-error shape (`shape: 'build'`): as the full flow up to `demo`; then optional `sent` ("putting the page's line back, it rebuilds"), `build-error` (what the compile error says, in general terms), optional `server-error`, `notepad` + closing `+` (level 2: after `build-error`).

Allowed labels, required lines per level, the optional ones and the closing `+` rule: `narrate/v2-marks.json`, checked before the run (plan job) and after it (`narrate.py fit` → `voiceSync`).

## VOICE §5e. Scripts for look B (AUTORECORDER §2c)
As VOICE §5d, with no `notepad` line. The script file carries `"mix": "b", "speed": 0.9` (near-silent room, slightly slower speech; the speed is part of the saved audio's key, so changing it means new audio).

Full clip: `doc`, `evidence` (one per spot), `ide`, `versions`, `demo`, `action`, `result`, then the closing `+`. One optional `added` line, only when the tester had to add code. A `+` whose line was dropped follows the last line that plays. Required and forbidden lines: `narrate/v2-marks.json` `looks.b`.

## VOICE §5b. Worked example (Google ADK React, Components page)
Problem: the section has agent code for other frameworks only, no Google ADK agent. The tester added the ADK agent (`ADDED:`). Demo: asked for a component, nothing renders, the reply is plain text. Full ❌ clip, one way to write it:

| Mark | Line |
|---|---|
| `doc` | Ok so this is the Components page for Google ADK, and there's a problem on it I want to show. |
| `evidence` | So, umm, this section only has agent code for other frameworks, nothing for ADK. |
| `ide` | Here's my project, the frontend part is straight from the doc. |
| `added` | And this bit, the ADK agent, I had to write myself since the page doesn't give one. |
| `demo` | Ok, let's run it. |
| `action` | I'm asking it to show me a component in the chat. |
| `sent` | Alright, it's working on it. |
| `result` | And yeah, no component, it just answers in plain text. |
| `notepad` | So basically, the page needs an ADK agent but never gives you one, so nothing renders. |
| `+` | Anyway, that's what I found here, please take a look. |

## VOICE §6. Reuse
- Audio is saved per finding (by finding number + exact script text).
- Same error the next day, same script → reuse the saved audio. New or changed error → generate only that finding's lines.
- Lines that would change every run (e.g. wait filler) are separate short pieces, regenerated cheaply. Versions are never spoken (VOICE §5 rule 3).

## VOICE §7. Review and checks before handing a clip over
- **No script approval needed:** Claude Code writes the script and generates the audio locally (never in CI), then lists new scripts in its summary.
- No voice cut off by the next segment. Silences are fine; the room tone must be audible through them.
- Background level steady; transitions listened to.
