# heap-asp2: Agent Spec + vue

<!-- GENERATED from registry.json by 2-shared/qa-kit/registry.py. Do not edit: change the registry entry. -->

Docs QA harness for CopilotKit + Agent Spec (vue): https://docs.copilotkit.ai/vue/agent-spec. One route per doc page, doc code verbatim, one clip per page. The goal is to show doc defects; fixes that hide one are banned. Overview: [README.md](README.md).

## Rules

`.qa/` is the vendored copy of the shared tooling and rules (written by the sync script; never edit it here). Only the core is always loaded; open the pack for the job at hand.

@.qa/rules/CORE.md

- Building or changing a page, probing, findings: [.qa/rules/packs/build.md](.qa/rules/packs/build.md)
- Recorder actions, evidence, Notepad note: [.qa/rules/packs/clip.md](.qa/rules/packs/clip.md)
- Narration: [.qa/rules/packs/voice.md](.qa/rules/packs/voice.md)
- Doc drift and versions: [.qa/rules/packs/drift.md](.qa/rules/packs/drift.md)
- Report rows: [.qa/rules/packs/report.md](.qa/rules/packs/report.md)
- Reviewing clips: [.qa/rules/packs/review.md](.qa/rules/packs/review.md)

## This repo

- GitHub: `umarkamran08/heap-asp2` (branch `main`).
- Ports (never 3000 / 8000):
  - **5360**: frontend (Vite)
  - **8360**: the Vue quickstart's own server.ts (BuiltInAgent, quickstart route)
  - **8361**: Agent Spec agent server (backend/), one AG-UI path per page agent
  - **8362**: per-page Copilot Runtimes (my-copilot-app/server.pages.ts, /<page>/api/copilotkit)
- Keys: `OPENAI_API_KEY`, `CPK_INTELLIGENCE_API_KEY`. Names in `.env.example`; values in gitignored env files locally and GitHub secrets in CI. Never print or commit them.
- Built 2026-12-02 without a local probe (owner): statuses anchored on the team testing doc, every page `probed: false` until its first CI run.
- `vite` dev never type-checks: `vue-tsc` / `vite build` errors are build-only findings.
- Env files: `backend/.env` (`OPENAI_API_KEY`), `my-copilot-app/.env.intelligence` (`CPK_INTELLIGENCE_API_KEY`); `ci/write-env.sh` writes both.
- Start everything: `bash start-all.sh`. Recorder: `autorecorder/` (`npm run record -- --pages=<id>`, `doctor`); `autorecorder/core/` is generated, never edited here.
- `assignment.json` is the single record per page: status, findings, clip and Loom link, and for a finding clip its doc evidence, Notepad note and level (`finding`).
