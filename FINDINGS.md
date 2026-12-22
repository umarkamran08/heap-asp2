# FINDINGS: Agent Spec, Vue

Open doc defects on the Vue section of the Agent Spec docs (Vue 3 + Vite frontend, Agent Spec Python backend). Built 2026-12-02 without a local probe (owner): statuses are anchored on the QA team's testing doc; entries with no team row come from the doc and the published adapter source (`ag_ui_agentspec`), to be confirmed by the first CI run.

Stack: @copilotkit/vue 1.93.1, @copilotkit/runtime 1.93.1, @ag-ui/client 1.0.6, vue 3.5.48, vite 8.4.4, zod 4.6.7 · ag-ui-agent-spec 0.2.0, pyagentspec 26.3.1, langgraph 1.2.25, wayflowcore 26.1.2, fastapi 0.166.0, uvicorn 0.56.0 (backend/uv.lock) (CI run 2026-12-21) · Python 3.13.15, Node 26.7.0, npm 12.0.2 · Windows 11 Pro · docs https://docs.copilotkit.ai/vue/agent-spec, snapshot 2026-12-09 (run 48253651973)

## Dev blockers

### [Frontend Tools](https://docs.copilotkit.ai/vue/agent-spec/frontend-tools)

**#3 The frontend tool never reaches the Agent Spec agent, so the filter is never set (team ✅; owner decision 2026-12-03: ❌ level 1).**
- **Doc:** "Your agent discovers the name, description, and parameter schema through the runtime connection." / "Ask the agent to show only sev1 incidents. "Current filter" changes to sev1, and the agent replies after it reads the `{ applied: true }` result." No Agent Spec note; the LangGraph / WayFlow pages and the HITL Overview say an Agent Spec frontend tool is a `ClientTool` in the Agent Spec config, which this page never shows.
- **Result:** "Current filter" stays `all` and the agent replies in text that it has no incident list to filter (CI run 46874174785). `filter_incidents` goes out in `RunAgentInput.tools`, but `ag_ui_agentspec` runs the graph with the messages only (same cause as #2), so the model never sees the tool. No `ClientTool` is added in the harness.

### [Components as Tools](https://docs.copilotkit.ai/vue/agent-spec/generative-ui/tool-based)

**#19 `show_weather` never reaches the Agent Spec agent, so no weather card renders (team ✅; owner decision 2026-12-03: ❌ level 1).**
- **Doc:** "CopilotKit sends that schema to the agent when it registers the frontend tool" / "Ask the agent for the weather in Paris. A weather card with the city, temperature, and condition appears in the chat." No Agent Spec note and no `ClientTool` for the component.
- **Result:** no weather card; the agent answers in text that it can't access live weather (CI run 46874174785). The `useComponent` tool goes out in `RunAgentInput.tools`, which the Agent Spec adapter never reads (same cause as #2 and #3).

### [MCP Apps](https://docs.copilotkit.ai/vue/agent-spec/generative-ui/mcp-apps)

**#2 The MCP server's tools never reach the Agent Spec agent, so no MCP app renders.**
- **Doc:** "Add your servers to `mcpApps.servers` on the runtime. The runtime adds the MCP Apps middleware to every registered agent." / "Ask the agent to use a tool from your MCP server. The tool's UI appears in the chat as an iframe." No Agent Spec note on the page.
- **Result (expected):** the agent answers in text and no iframe shows. `MCPAppsMiddleware` adds the MCP tools to `RunAgentInput.tools` (`{...input, tools: [...input.tools, ...mcpTools]}`), but `ag_ui_agentspec` runs the Agent Spec graph with the messages only (`runtimes/langgraph_runner.py`: `agent.astream({"messages": input_messages}, ...)`); `tools`, `context` and `state` of the run input are never read. The model never sees the Excalidraw tools.

### [Render agent state in your app](https://docs.copilotkit.ai/vue/agent-spec/shared-state/rendering-in-app)

**#4 The agent does not act on the state the app writes (already reported by the team on the React Native page, ⚠️; their React row is ✅).**
- **Doc:** "A click handler can push a new value that the agent reads on its next turn"; "Ask the agent to mark the prototype item as done. The item's `data-done` changes to `true` on the canvas without a page reload." The page's in-content "Shared State" links go to the generic `/vue/shared-state`, which has no Agent Spec note; only the sidebar's Agent Spec Shared State page (the page before this one) says shared state is not available for Agent Spec. This page has no such note.
- **Result (expected):** the canvas renders, but `data-done` on "Build a prototype" stays `false`: the adapter never reads `RunAgentInput.state` and emits no state events.

### [Agent Read-Only Context](https://docs.copilotkit.ai/vue/agent-spec/shared-state/agent-readonly)

**#5 `useAgentContext` values never reach the Agent Spec agent (already reported by the team on the React and React Native pages, ❌).**
- **Doc:** "The agent sees them on every turn through the runtime's context injection" / "The Built-in Agent adds each entry to its system prompt. A Python LangChain agent adds the entries through `CopilotKitMiddleware`." Nothing for Agent Spec.
- **Result (expected):** asked "Which workspace am I in right now?", the agent does not know "northstar". The adapter forwards no `RunAgentInput.context`.

### [Governed Action Approval UI](https://docs.copilotkit.ai/vue/agent-spec/human-in-the-loop/governed-actions)

**#8 No Agent Spec agent code for the approval; the inline path needs an interrupt, which Agent Spec doesn't have (already reported by the team on the React and React Native pages, ❌).**
- **Doc:** "Ask the agent to send an email. The approval card shows the action, its reference, and its arguments." The inline path needs an interrupt ("If your runtime can pause an agent run, model the approval as an interrupt"); the HITL Overview says Agent Spec agents have no interrupts. The tool-call path registers `approve_governed_action` with `useHumanInTheLoop`, which an Agent Spec agent only sees as a `ClientTool` in its config; the page shows no agent at all.
- **Result:** the approval can't be set up on Agent Spec from this page. Doc-only clip: neither path was run, so no demo result is claimed.

### [WebMCP](https://docs.copilotkit.ai/vue/agent-spec/webmcp)

**#20 `searchOrders` never reaches the Agent Spec agent, so the CopilotKit agent never calls it (team ✅; owner decision 2026-12-03: ❌ level 1).**
- **Doc:** "That line is the full integration. Your agent calls the tool as before." / "Any browser agent that supports WebMCP can now call it too, with the same handler." (page rewritten 2026-12-09; `OrderSearch.vue` now sets `webmcp: true`). No Agent Spec note.
- **Result:** asked to use the searchOrders tool to find open orders, the agent replies that it can't access `searchOrders` and never calls it (CI run 46874174785). The frontend tool goes out in `RunAgentInput.tools`, which the Agent Spec adapter never reads (same cause as #2 and #3). The browser-agent (WebMCP) path was not tested.

## Minor notes

- [LangGraph](https://docs.copilotkit.ai/vue/agent-spec/langgraph) / [WayFlow](https://docs.copilotkit.ai/vue/agent-spec/wayflow): "Create the UI with `npx copilotkit@latest create`", but the command's framework list has no Agent Spec (CLI 5.1.0, 2026-12-21). The same step also offers the Agent Spec starter, so nobody is stuck.
- **#1** Quickstart: the page sets up `BuiltInAgent` only ("Already have an agent? Do not use BuiltInAgent ... use your framework's quickstart for the runtime wiring"), but it is the Agent Spec Vue quickstart: no Agent Spec agent, no `HttpAgent` wiring. The Agent Spec endpoint is on the LangGraph / WayFlow pages, which the quickstart never links.
- **#6** HITL Overview / Tool Call Rendering: the docs' model `gpt-6-luna` (Tool Call Rendering `agent.py`) rejects every run with a tool: OpenAI 400 "Function tools with reasoning_effort are not supported for gpt-6-luna in /v1/chat/completions". Owner decision 2026-12-03 (QA-RULES §7 style): both agents run on `gpt-4o-mini` (`FIX:` line); both pages then work (CI run 47102815681). HITL Overview never shows the `Agent` its `ClientTool` goes into, its Agent Spec frontend snippet is React (`page.tsx`), and the Vue Pattern 1 tool `schedule_meeting` has no `ClientTool`; harness: `backend/page_hitl/agent.py` (`ADDED:`).
- **#7** Pausing the Agent for Input / Headless Interrupts: no Agent Spec notice on either page; only the HITL Overview says "Agent Spec agents have no interrupts, so `useInterrupt` does not apply" (N/A here).
- **#9** LangGraph / WayFlow: `backend/app.py` reads `agent.json`, which neither page gives (harness: `backend/make_agent_json.py`, `ADDED:`); the UI step is Next.js only (`pnpm dev`, "open `http://localhost:3000`") and points to the Vue quickstart, which registers `BuiltInAgent`, not the Agent Spec endpoint; "Check out the WayFlow / LangGraph runtime" links `/agent-spec/...` outside the Vue section.
- **#10** Tool Call Rendering: the banner says "Not available for agent-spec yet" while the page gives an Agent Spec step; `WeatherToolCard` reads `parameters.city` but the Agent Spec tool argument is `location` (empty card heading).
- **#11** WebMCP: `searchOrders()` (the reader's own app function) is never defined; stubbed in the harness.
- **#12** Prebuilt Components / Threads Drawer: `agent-id` "my-agent" / "support" that nothing registers.
- **#13** Slots: two different snippets are both titled `SupportChat.vue`.
- **#14** Headless Threads: `server.ts` uses `agent` and `verifyAppSession` without defining them.
- **#15** All pages: `runtime-url="/api/copilotkit"` 404s on Vite (no proxy shown; the quickstart's runtime is on its own origin).
- **#16** State Rendering / Shared State / State Streaming / Sub-agents: not available for Agent Spec (the pages say so; N/A, not tested).
- **#17** MCP Apps: `agents: { default: agent }` uses an undefined `agent`; the server URL is the `mcp.example.com` placeholder.

## Build-only
- **#18** `vue-tsc --build`: Governed Actions `z.record(z.unknown())` (zod 4 wants key and value schemas: "Expected 2-3 arguments, but got 1"); the doc's Vue render components don't type-check as `render` for `useHumanInTheLoop` (MeetingApproval `TimePickerCard`, GovernedActionTool `GovernedActionCard`) or `useRenderTool` (Tool Call Rendering `WeatherToolCard`). Vite dev runs them.
