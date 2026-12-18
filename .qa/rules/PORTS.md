# Ports

Generated from `registry.json` (`python 2-shared/qa-kit/registry.py gen`). Do not edit.

Never 3000 / 8000 (QA-RULES §4). A new repo takes a free block and is added to the registry first.

| Repo | Port | Role |
|---|---|---|
| heap-oap1 (`openai-agents-python/react`) | 3090 | frontend (Next.js; Copilot Runtime at /api/copilotkit) |
|  | 8091 | quickstart agent (backend/main.py) |
|  | 8092 | page agents group A: chat, look and feel, threads, frontend tools |
|  | 8093 | page agents group B: generative UI |
|  | 8094 | page agents group C: shared state, HITL, WebMCP, sub-agents |
| heap-oap2 (`openai-agents-python/vue`) | 5130 | frontend (Vite) |
|  | 8130 | runtime (my-copilot-app/server.openai.ts, one runtime per path prefix) |
|  | 8131 | agent for the guide pages (backend/main.py) |
|  | 8132 | page agents |
|  | 8134 | page agents |
|  | 8135 | the Vue quickstart's own server.ts (quickstart route only) |
|  | 8136 | page agents |
| heap-oap3 (`openai-agents-python/angular`) | 4290 | frontend (ng serve) |
|  | 4291 | ng serve for frontend-headless/ (Headless UI page only) |
|  | 8290 | Copilot Runtime (frontend/server.ts), /threads mount |
|  | 8291 | agent server (backend/agent_server.py), one AG-UI endpoint per agent |
| heap-ntg1 (`antigravity/react`) | 3040 | frontend (Next.js; runtime at /api/copilotkit) |
|  | 8040 | quickstart agent (main.py) |
|  | 8041 | experimental_interrupt agent |
|  | 8042 | shared-state agent |
|  | 8043 | sub-agents supervisor |
|  | 8044 | tool-rendering agent |
|  | 8045 | state-rendering agent |
|  | 8049 | Gemini key/model pool |
|  | 8060 | declarative gen-UI agents (r5_main.py) |
|  | 8061 | tool-based + app-context agents (r6_main.py) |
| heap-ntg2 (`antigravity/vue`) | 5140 | frontend (Vite) |
|  | 8140 | runtime (server.antigravity.ts) |
|  | 8141 | own Antigravity quickstart agent (backend/main.py) |
|  | 8142 | page agents |
|  | 8143 | page agents |
|  | 8144 | page agents |
|  | 8145 | page agents |
|  | 8146 | page runtime |
|  | 8147 | page runtime |
|  | 8148 | page runtime |
|  | 8149 | page runtime |
|  | 8164 | Threads runtime (my-copilot-app/server.threads.ts, Intelligence) |
|  | 8165 | Gemini key/model pool |
| heap-ntg3 (`antigravity/angular`) | 4280 | frontend (ng serve) |
|  | 8280 | Copilot Runtime (frontend/server.ts) |
|  | 8281 | agent server (backend/agent_server.py), one AG-UI endpoint per agent |
|  | 8284 | interrupt and sub-agents server (backend/interrupts_server.py) |
|  | 8285 | Gemini key/model pool |
|  | 8286 | MCP Apps runtime |
|  | 8287 | Threads runtime (frontend/server.pages.ts; only up with CPK_INTELLIGENCE_API_KEY) |
|  | 8288 | Voice runtime |
| heap-ntg4 (`antigravity/react-native`) | 8150 | Metro bundler |
|  | 8151 | Copilot Runtime (doc's server.ts) |
|  | 8152 | Antigravity quickstart agent (backend/main.py) |
|  | 8153 | per-page Copilot Runtimes (harness-runtime.ts) |
|  | 8154 | page agents |
|  | 8155 | page agents |
|  | 8156 | page agents |
|  | 8157 | page agents |
|  | 8158 | page agents |
|  | 8159 | Gemini key/model pool |
|  | 8160 | emulator screen mirror (recorder frontendUrl) |
| heap-lgp4 (`langgraph-python/react-native`) | 8310 | Metro (React Native dev server); the debug app reaches it at 10.0.2.2:8310 |
|  | 8311 | quickstart Copilot Runtime (MyCopilotApp/server.ts) |
|  | 8312 | page runtimes (MyCopilotApp/runtime/pages-server.ts), one per guide page with an agent |
|  | 8313 | Python agent server (backend/agent_server.py) |
|  | 8319 | emulator screen mirror (recorder frontendUrl) |
| heap-dpg4 (`deepagents/react-native`) | 8320 | Metro (React Native dev server); the debug app reaches it at 10.0.2.2:8320 |
|  | 8321 | quickstart Copilot Runtime (MyCopilotApp/server.ts) |
|  | 8322 | page runtimes (MyCopilotApp/runtime/pages-server.ts), one per guide page with an agent |
|  | 8323 | Deep Agents server (langgraph dev, backend/langgraph.json) |
|  | 8329 | emulator screen mirror (recorder frontendUrl) |
| heap-asp4 (`agent-spec/react-native`) | 8330 | Metro (React Native dev server); the debug app reaches it at 10.0.2.2:8330 |
|  | 8331 | quickstart Copilot Runtime (MyCopilotApp/server.ts) |
|  | 8332 | page runtimes (MyCopilotApp/runtime/pages-server.ts), one per guide page with an agent |
|  | 8333 | Agent Spec agent server (backend/) |
|  | 8339 | emulator screen mirror (recorder frontendUrl) |
| heap-asp1 (`agent-spec/react`) | 3350 | frontend (Next.js; Copilot Runtime at /api/copilotkit) |
|  | 3353 | CI: the Quickstart starter's UI (with-agent-spec, dev:ui --port, HARNESS) |
|  | 8351 | Agent Spec agent server (backend/), one AG-UI path per page agent |
|  | 8352 | spare page agents server; CI: the Quickstart starter's agent (with-agent-spec, PORT in agent/.env) |
| heap-asp2 (`agent-spec/vue`) | 5360 | frontend (Vite) |
|  | 8360 | the Vue quickstart's own server.ts (BuiltInAgent, quickstart route) |
|  | 8361 | Agent Spec agent server (backend/), one AG-UI path per page agent |
|  | 8362 | per-page Copilot Runtimes (my-copilot-app/server.pages.ts, /<page>/api/copilotkit) |
| heap-asp3 (`agent-spec/angular`) | 4370 | frontend (ng serve) |
|  | 8370 | Copilot Runtime (frontend/server.ts) |
|  | 8371 | Agent Spec agent server (backend/), one AG-UI path per page agent |
|  | 8372 | spare page agents server |
| heap-gaj4 (`google-adk-js/react-native`) | 8380 | Metro bundler |
|  | 8381 | Copilot Runtime (doc's server.ts) |
|  | 8382 | emulator screen mirror (recorder frontendUrl) |
