# Core rules (always loaded)

QA harnesses for CopilotKit docs: implement each doc page's snippets verbatim, record a clip per page, report where the docs break. The harness exists to show doc defects. Any fix that hides one defeats the purpose of QA.

## How the rules are organised

This file is the only one every job loads. Add the file for the job at hand:

| Job | Also read |
|---|---|
| A framework with no harness yet | [flows/new-framework.md](flows/new-framework.md) (steps A1–A11), then the packs each step names |
| A testing day on existing frameworks | [flows/testing-day.md](flows/testing-day.md) (steps B1–B7), [packs/drift.md](packs/drift.md) |
| Porting an improvement to the shared pipeline repo | [flows/port.md](flows/port.md) |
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
- One exception: the Next.js dev "N Issues" pill is kept off every clip (`devIndicators: false` in `next.config.ts`, marked `HARNESS`; the recorder closes any remaining pill with its own close button when the demo loads, `dismissNextIssues` in `core/engine.ts`). Before closing it, the recorder writes what it lists to the take's event log (`next-issue` events: the pill's own count, plus each browser error captured up to then, since the collapsed pill shows no texts). Those errors are read from the log and judged like any other error (QA-RULES §8a): only the pill is hidden, never the error.
- If a request sounds like "remove / fix this error" in a harness, ask what is meant first, or explain that the error stays visible and is logged in `FINDINGS.md`.

## QA-RULES §3. Ambiguity is a defect
Missing steps, undefined identifiers, unstated prerequisites, wrong-framework code, empty tabs: all findings.

## QA-RULES §8. Status criteria (be strict)
| Status | Use when |
|---|---|
| ✅ | The page works as documented. |
| ⚠️ | **Only** where the team doc used ⚠️ for the same problem (level 2, QA-RULES §8a): the main feature works, with a defect the team already flagged. Nowhere else. |
| ❌ | The page's main feature does not work as documented. |

- When the main feature visibly does not work (e.g. the agent says it rendered a card and no card appears), the page is ❌, never ⚠️.
- **✅ needs the promised result on screen.** Before setting or recommending ✅, open the clip's end frame and compare it with what the page promises. A card, reply or list that appears without the promised data (raw HTML, empty values, the agent saying it couldn't get it) is ❌. A note, a checkpoint or "a card appeared" is never proof on its own.
- Doubt is settled by another run, not by a default status (runs: QA-RULES §8a).

## QA-RULES §8a. Report as little as possible: 4 levels
Every explained error costs the owner work (explaining it, keeping it known every day). Report only what a reader of the page would really be stopped by, stay consistent with the previous tester (the QA team's testing doc, see REPORT), and never miss a big bug.

| Level | When | Report row | Clip | Voice-over | FINDINGS.md |
|---|---|---|---|---|---|
| **1. Blocker** ❌ | The page's main feature does not work when you follow the page: crash / won't compile or start with no obvious fix, nothing renders, the agent never replies, an error on every run, wrong-framework code, a missing piece that needs guesswork (frontend, backend, graph) | ❌ + one `Issue:` line | Full finding clip, shape and look per AUTORECORDER §2b / §2c | Yes, full script | Dev blockers entry |
| **2. Already reported** ⚠️/❌ | The team doc already flags the page and ours fails the same way | The team's emoji; the same problem in **our own short wording** when theirs is unclear or sloppy | Short finding clip, ends after the demo (AUTORECORDER §2b / §2c). `finding.level: 2` in `assignment.json` | Yes, short script (VOICE §5a) | Dev blockers entry |
| **3. Minor** ✅ | A developer fixes it in seconds: missing import / `"use client"` / obvious helper, wrong `runtime-url`, `.env` not loaded, a missing install step | ✅; a `Note:` only when a reader really hits it (REPORT §3) | Plain working clip (obvious fix as a `HARNESS` line) | No | One line under *Minor notes* |
| **4. Ignore** | Type or build-only errors, the Next.js issues pill itself (the errors it lists are judged on their own, QA-RULES §1), cosmetic gaps, wrong comments, harness-only trouble | Nothing | Nothing | No | One line at most |

- **Runs:** a new ❌/⚠️, any status change and a new big bug need 2 agreeing runs (probe, CI take or one-page CI retake; a run that never sent the prompt or clicked doesn't count). ✅ on a new page, or keeping the current status, needs 1 run that agrees. Runs that disagree: run again. One take is never proof on its own.
- **Team ✅ but ours is a level-1 blocker** → a *new big bug*: confirm it (runs above), record the full clip, and call it out in the summary to the owner.
- **Team ⚠️/❌ but ours works** → ✅ ("now working").
- **Same reason, one video:** AUTORECORDER §2a.
- Anything that needs guesswork to fix stays level 1, even if a harness workaround exists.
- When unsure between levels 1 and 3, ask: would a reader following the page get stuck? Yes → 1. A minute of fixing → 3.

## QA-RULES §9. Scope: reachable pages only
We test as the human reviewer the company asked for: we were given the docs link for a framework and told to test it the way a reader uses it. Scope is what a person can reach by clicking through the docs, not every URL that exists.

| `reachable` (in `assignment.json`) | What it means | Tested? |
|---|---|---|
| `sidebar` | In the framework's sidebar section | **Yes, main focus.** Every one is recorded and reported. |
| `in-content` | Not in the sidebar, but linked from the text of a reachable doc page (a "see X" link, a card on the quickstart) | **Yes, secondary.** Recorded and reported. Note which page links to it. |
| `none` | Exists at a real URL, but nothing in the docs links to it: found only by guessing URLs, the `.md` export, `llms.txt`, a sitemap or automated crawling | **No.** Don't record, don't report, don't log findings for it. |

- **Out of scope by the owner's decision (2026-11-08), even when in the sidebar:** Intelligence pages (`intelligence/*`), Backend pages (`backend/*`), Deploy pages (`deploy/*`, `deploy-*`) and the per-component Standard catalog pages (`generative-ui/components/standard-catalog/<component>`, owner 2026-12-14: reference pages with nothing to build; the Standard catalog page itself stays in scope). Don't add them to `assignment.json`, don't record, don't report.
- **Exception, the team's split of the Standard catalog (owner 2026-12-14):** the owner's share (Part 3: Code, Markdown, Math, ShimmerText, Link, Tooltip, Button, Pressable, Form, TextField) is tested on the Built-in Agent (the docs' default framework, URLs with no framework prefix), hosted in `openai-agents-python/react` behind a `HARNESS` Built-in Agent route. The other 49 component pages stay out of scope.
- **Backend = the sidebar's Backend section, not just the URL.** Any page under the **Backend** heading of the live docs sidebar (`doc-snapshot/sidebar-order.json`) is out of scope, even when its URL doesn't start with `backend/` (e.g. Inspector, VS Code Extension, Authentication). Mark it `excluded` in `assignment.json`: no CI recording, no report row, no findings. `build.py` also skips any row whose sidebar group starts with Backend.
- Doc changes and new package versions: DRIFT. CI holds pages whose doc changed and installs what a new reader gets today.
- Automated fetching (drift check, `.md` export) is an internal tool only. A page it discovers counts only once it is in the sidebar or linked from a reachable page's content.
- CI records only `sidebar` + `in-content` pages that are not `excluded`, in parallel shards (shards per repo: `ci.shards` in `registry.json`). Shards are balanced by each page's recording time from the previous run (`page-durations.json`, kept in the Actions cache).
- Check by hand: new pages with no route or recorder entry, removed pages whose stale route still records a green clip, legacy code left beside new code, silent failures, React vs Vue/Angular divergence.

## QA-RULES §4. Ports
- **Never run a harness on 3000 or 8000**, even when the snippet hardcodes them. They stay free for other apps (port 8000 runs the owner's own app), and per-repo ports let all harnesses run side by side.
- Use the doc's own override when it has one (`AGENT_URL`, `PORT`, `--port`). Otherwise change the port and mark the line `HARNESS`.
- A port change is not a finding unless the doc gives no way to change it.

Ports per repo: [PORTS.md](PORTS.md), generated from `registry.json` (never edited by hand).

Each Vue repo runs its own backend; none depends on a React repo's servers at runtime.

## QA-RULES §10. Secrets
- Never print, log, paste or commit API keys, `.env` files or key files (`4-private/.env`, any `*.env` / `*.env.txt`).
- The repos are public. The raw voice reference sample and API keys never go in them (see VOICE).

## WORKFLOW repos. One GitHub repo per framework, improvements ported by hand
- Each harness is one public repo named `heap-<code><digit>`: a deliberately vague, software-sounding name so it isn't obviously CopilotKit. Code = framework (`repoCodes` in `registry.json`; new framework → a new 3-letter code), digit = UI (1 React, 2 Vue, 3 Angular, 4 React Native). It holds the whole project: harness, `.github/workflows` CI/CD, narration, recorder, `.qa/`, review tooling. Agents commit and push here.
- **GitHub login (owner 2026-12-22):** the `heap-*` repos use `umarkamran08`, set in each repo's own git config (commit name, private email, login). Prefix every `gh` command, and every tool that calls it (`fetch_run.py`, `day.py`), with `GH_TOKEN=$(gh auth token --user umarkamran08)`. Never print the token, run `gh auth switch`, push to the old private mirrors, or add another account as a collaborator (it shows in that account's public activity). Never name the owner's other GitHub account in these rules or in a harness repo: they are public.
- The shared pipeline repo (`C:\Users\QS\Desktop\CopilotkitPeer`, GitHub `Copilotkit-Automation-Pipeline`) is a separate workspace the employees use: its own registry, qa-kit and harnesses, CI for working clips only (no voice, Notepad, error terminal, event logs, review or report). Nothing here writes to it. Never edit or push it from this workspace.
- Porting an improvement there, when the owner wants to: [flows/port.md](flows/port.md) (WORKFLOW port).

## WORKFLOW permissions. Standing permissions
Agents may: create the repo above, set the main repo's CI secrets with `python 4-private/set-secrets.py <repo>` (prints only ok/FAIL), push, dispatch CI, upload clips to Loom and build the Google Docs. No owner OK is needed for findings, statuses or narration (QA-RULES §6). Report what changed afterwards. Note: helper agents get blocked by the safety check on `gh repo create` even with this rule; then the main session creates the repo (the owner approved it) and hands the rest back.

## WORKFLOW both. Rules that apply everywhere
- Keys and `.env`: QA-RULES §10. Ports: QA-RULES §4.
- Never hide or fix a doc defect (QA-RULES §1).
- Don't kill processes you didn't start. A helper agent that is denied a permission reports it to the owner; nobody does it for them.
- Briefs given to sub-agents must point at this file and must not contradict it (no local full filming, no `ignore_drift` on a normal day).
