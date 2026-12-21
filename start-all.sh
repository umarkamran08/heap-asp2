#!/usr/bin/env bash
# HARNESS: starts every Agent Spec Vue server on its harness port (QA-RULES §4: never 3000/8000).
#   8361 Agent Spec agents (backend/main.py: the LangGraph / WayFlow pages' backend/app.py and the page
#        agents, one path per page; doc: uvicorn backend.app:app --reload --port 8000)
#   8360 the Vue quickstart's own server.ts (BuiltInAgent, doc: 8200 via its PORT override), quickstart route
#   8362 per-page Copilot Runtimes (my-copilot-app/server.pages.ts, /<page>/api/copilotkit, HttpAgents to 8361)
#   5360 Vite (doc: 5173)
# Keys: backend/.env (OPENAI_API_KEY), my-copilot-app/.env.intelligence (CPK key, threads pages). Names in .env.example.
cd "$(dirname "$0")"
mkdir -p logs
# Every server runs in a real terminal (.qa/tools/ptyrun.cjs): logs/<name>.log plus logs/<name>.log.pty,
# the raw terminal the recorder shows on a failed take.
PTYRUN="node $(pwd)/.qa/tools/ptyrun.cjs"

# ADDED: the LangGraph / WayFlow pages read agent.json but never give one (backend/make_agent_json.py writes it).
(cd backend && uv run python make_agent_json.py > ../logs/make-agent-json.log 2>&1)
(cd backend && $PTYRUN ../logs/backend-8361.log --name "uv run uvicorn main:app --port 8361" -- uv run --env-file .env uvicorn main:app --port 8361) &

cd my-copilot-app
# Doc: `export OPENAI_API_KEY=sk-...` then `npx tsx server.ts`; the key comes from backend/.env (gitignored).
($PTYRUN ../logs/runtime-8360.log --name "npx tsx server.ts" -- PORT=8360 npx tsx --env-file=../backend/.env server.ts) &
($PTYRUN ../logs/runtimes-8362.log --name "npx tsx server.pages.ts" -- PORT=8362 npx tsx server.pages.ts) &
($PTYRUN ../logs/vite-5360.log --name "npm run dev" -- npm run dev) &
wait
