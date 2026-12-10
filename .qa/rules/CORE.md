# Core rules (always loaded)

QA harnesses for CopilotKit docs: implement each doc page's snippets verbatim, record a clip per page, report where the docs break. The harness exists to show doc defects. Any fix that hides one defeats the purpose of QA.

## How the rules are organised

This file is the only one every job loads. Add the file for the job at hand:

| Job | Also read |
|---|---|
| A framework with no harness yet | [flows/new-framework.md](flows/new-framework.md) (steps A1–A11), then the packs each step names |
| A testing day on existing frameworks | [flows/testing-day.md](flows/testing-day.md) (steps B0–B7), [packs/drift.md](packs/drift.md) |
| Building pages, probing, writing findings | [packs/build.md](packs/build.md) |
| Preparing a ❌/⚠️ clip (evidence, Notepad note, recorder actions) | [packs/clip.md](packs/clip.md), [packs/voice.md](packs/voice.md) |
| Reviewing clips | [packs/review.md](packs/review.md) |
| Building the day's report | [packs/report.md](packs/report.md) |

- Section names such as `QA-RULES §8a`, `VOICE §5` or `Flow A8` are stable IDs, cited in rule text and code comments. [INDEX.md](INDEX.md) says which file holds each one.
- The rules state current behaviour only. When and why the owner decided something: [DECISIONS.md](DECISIONS.md) (history, not needed to do a job).
- Repos, ports, docs URLs and keys per repo: `registry.json` at the workspace root. `REPOS.md` and [PORTS.md](PORTS.md) are generated from it.
- Sub-agent briefs: `2-shared/briefs/` (one template per job). A brief points at these files and never contradicts them.
- `FINDING_EVIDENCE`, `FINDING_NOTES` and `KNOWN_ISSUE` in the rules name a page's `finding` record in the repo's `assignment.json` (`evidence`, `note`, `level: 2`). They are edited there, never in `autorecorder/actions/`; the recorder reads them through `core/findings.ts` (fields: `2-shared/qa-kit/report/SCHEMA.md`).

## QA-RULES §1. Verbatim code
- Put doc snippets in exactly as published. If a snippet fails as published, that failure is the finding. Never fix it.
- Broken pages stay broken, and their clips show the defect.
- **Never fix or hide a doc-caused error, even a cosmetic one.** No Suspense wrappers, no suppressed overlays, no silenced console errors.
- One exception: the Next.js dev "N Issues" badge is turned off (`devIndicators: false` in `next.config.ts`, marked `HARNESS`), and the recorder closes the remaining issues pill with its own close button when the demo loads (`dismissNextIssues` in `core/engine.ts`). `CopilotKitProvider`'s `Date.now()` put it on every clip, working ones too; it stays a minor note in `FINDINGS.md`.
- If a request sounds like "remove / fix this error" in a harness, ask what is meant first, or explain that the error stays visible and is logged in `FINDINGS.md`.

## QA-RULES §3. Ambiguity is a defect
Missing steps, undefined identifiers, unstated prerequisites, wrong-framework code, empty tabs: all findings.

## QA-RULES §8. Status criteria (be strict)
| Status | Use when |
|---|---|
| ✅ | The page works as documented (temperature-only case: see QA-RULES §7). |
| ⚠️ | **Only** when the page's main feature works but there is a minor defect. |
| ❌ | The page's main feature does not work as documented. |

Lesson learned: many rows were marked ⚠️ when the feature didn't work (e.g. the agent says it rendered a card and no card appears). That is ❌. If in doubt whether the main feature works, it is ❌.

## QA-RULES §8a. Report as little as possible: 4 levels
Every explained error costs the owner work (explaining it, keeping it known every day). Report only what a reader of the page would really be stopped by, stay consistent with the previous tester (the QA team's testing doc, see REPORT), and never miss a big bug.

| Level | When | Report row | Clip | Voice-over | FINDINGS.md |
|---|---|---|---|---|---|
| **1. Blocker** ❌ | The page's main feature does not work when you follow the page: crash / won't compile or start with no obvious fix, nothing renders, the agent never replies, an error on every run, wrong-framework code, a missing piece that needs guesswork (frontend, backend, graph) | ❌ + one `Issue:` line (or the hard-failure block) | Full: doc → IDE → demo → doc highlight → Notepad (shape by failure type: AUTORECORDER §2b) | Yes, full script | Dev blockers entry |
| **2. Already reported** ⚠️/❌ | The team doc already flags the page and ours fails the same way | The team's emoji; the same problem in **our own short wording** when theirs is unclear or sloppy | Short: doc → IDE → demo, ends there (no highlight, no Notepad; doc-only pages keep the highlight; shape: AUTORECORDER §2b). `KNOWN_ISSUE` in the repo's actions | Yes, short script (VOICE §5a) | Dev blockers entry |
| **3. Minor** ✅ | A developer fixes it in seconds: missing import / `"use client"` / obvious helper, wrong `runtime-url`, `.env` not loaded, `temperature`, a missing install step | ✅ `Working` + one short `Note:` | Plain working clip (obvious fix as a `HARNESS` line) | No | One line under *Minor notes* |
| **4. Ignore** | Type or build-only errors, the Next.js "N Issues" badge, cosmetic gaps, wrong comments, harness-only trouble | Nothing | Nothing | No | One line at most |

- **Team ✅ but ours is a level-1 blocker** → a *new big bug*: confirm it with the probe (several runs), record the full clip, and call it out in the summary to the owner.
- **Team ⚠️/❌ but ours works** → ✅ ("now working").
- `⚠️` only where the team used ⚠️ for the same problem.
- **Same reason, one video** (owner, 2026-12-09): pages that fail for exactly the same reason (same findings, same status, same visible failure) share the main page's video; the others get `sameAs` and point to it. Conservative: anything unique keeps its own video. AUTORECORDER §2a.
- Anything that needs guesswork to fix stays level 1, even if a harness workaround exists.
- When unsure between levels 1 and 3, ask: would a reader following the page get stuck? Yes → 1. A minute of fixing → 3.

## QA-RULES §9. Scope: reachable pages only
We test as the human reviewer the company asked for: we were given the docs link for a framework and told to test it the way a reader uses it. Scope is what a person can reach by clicking through the docs, not every URL that exists.

| `reachable` (in `assignment.json`) | What it means | Tested? |
|---|---|---|
| `sidebar` | In the framework's sidebar section | **Yes, main focus.** Every one is recorded and reported. |
| `in-content` | Not in the sidebar, but linked from the text of a reachable doc page (a "see X" link, a card on the quickstart) | **Yes, secondary.** Recorded and reported. Note which page links to it. |
| `none` | Exists at a real URL, but nothing in the docs links to it: found only by guessing URLs, the `.md` export, `llms.txt`, a sitemap or automated crawling | **No.** Don't record, don't report, don't log findings for it. |

- **Out of scope by the owner's decision (2026-11-08), even when in the sidebar:** Intelligence pages (`intelligence/*`), Backend pages (`backend/*`) and Deploy pages (`deploy/*`, `deploy-*`). Don't add them to `assignment.json`, don't record, don't report.
- **Backend = the sidebar's Backend section, not just the URL.** Any page under the **Backend** heading of the live docs sidebar (`doc-snapshot/sidebar-order.json`) is out of scope, even when its URL doesn't start with `backend/` (e.g. Inspector, VS Code Extension, Authentication). Mark it `excluded` in `assignment.json`: no CI recording, no report row, no findings. `build.py` also skips any row whose sidebar group starts with Backend.
- Doc changes and new package versions: DRIFT. CI holds pages whose doc changed and installs what a new reader gets today.
- Automated fetching (drift check, `.md` export) is an internal tool only. A page it discovers counts only once it is in the sidebar or linked from a reachable page's content.
- CI records only `sidebar` + `in-content` pages that are not `excluded`, in parallel shards: 5 by default, 15 for LangGraph React (public repos: Actions minutes are free, up to 20 jobs at once). Shards are balanced by each page's recording time from the previous run (`page-durations.json`, kept in the Actions cache).
- Check by hand: new pages with no route or recorder entry, removed pages whose stale route still records a green clip, legacy code left beside new code, silent failures, React vs Vue/Angular divergence.

## QA-RULES §4. Ports
- **Never run a harness on 3000 or 8000**, even when the snippet hardcodes them. They stay free for other apps, and per-repo ports let all harnesses run side by side.
- Use the doc's own override when it has one (`AGENT_URL`, `PORT`, `--port`). Otherwise change the port and mark the line `HARNESS`.
- A port change is not a finding unless the doc gives no way to change it.

Ports per repo: [PORTS.md](PORTS.md), generated from `registry.json` (never edited by hand).

Each Vue repo runs its own backend; none depends on a React repo's servers at runtime.

## QA-RULES §10. Secrets
- Never print, log, paste or commit API keys, `.env` files or key files (`4-private/.env`, any `*.env` / `*.env.txt`).
- The repos are public. The raw voice reference sample and API keys never go in them (see VOICE).

## WORKFLOW repos. One GitHub repo per framework, improvements ported by hand
- Each harness is one public repo named `heap-<code><digit>`: a deliberately vague, software-sounding name so it isn't obviously CopilotKit. Code = framework (`repoCodes` in `registry.json`; new framework → a new 3-letter code), digit = UI (1 React, 2 Vue, 3 Angular, 4 React Native). It holds the whole project: harness, `.github/workflows` CI/CD, narration, recorder, `.qa/`, review tooling. Agents commit and push here.
- The shared pipeline repo (`C:\Users\QS\Desktop\CopilotkitPeer`, GitHub `Copilotkit-Automation-Pipeline`) is a separate workspace the employees use: its own registry, qa-kit and harnesses, CI for working clips only (no voice, Notepad, error terminal, event logs, review or report). Nothing here writes to it. Never edit or push it from this workspace.
- To port an improvement there, when the owner wants to:
  1. Commit the improvement here on its own (one improvement per commit, no voice/Notepad/review work mixed in).
  2. `git show <commit> > C:/Users/QS/Desktop/port.diff` (inside the harness folder for a harness change).
  3. In a session in `CopilotkitPeer`, give its agent the diff with: port the change, not whole files (its files are cut-down versions); skip voice/narration, Notepad, the failure terminal, event/UI logs, review, report, Loom, findings evidence, `briefs/`, `DECISIONS.md`; never touch `pages/`, `working.ts`, `expect-ui.ts`, `smoke.mts`, README, `CLAUDE.md`; no commit message or mention of where it came from; run `sync.sh`, `doctor.py`, `tsc --noEmit` and `npm test`; don't push.
  4. The owner reviews and pushes there.

## WORKFLOW permissions. Standing permissions
Agents may: create the repo above, set the main repo's CI secrets with `python 4-private/set-secrets.py <repo>` (prints only ok/FAIL), push, dispatch CI, upload clips to Loom and build the Google Docs. No owner OK is needed for findings, statuses or narration (QA-RULES §6). Report what changed afterwards. Note: helper agents get blocked by the safety check on `gh repo create` even with this rule; then the main session creates the repo (the owner approved it) and hands the rest back.

## WORKFLOW both. Rules that apply everywhere
- Never print or commit keys or `.env`. Never ports 3000/8000; port 8000 runs the owner's own app.
- Never hide or fix a doc defect (QA-RULES §1).
- Don't kill processes you didn't start. A helper agent that is denied a permission reports it to the owner; nobody does it for them.
- Briefs given to sub-agents must point at this file and must not contradict it (no local full filming, no `ignore_drift` on a normal day).
