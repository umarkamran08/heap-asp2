/** Page group "genui": recorder entries (same shape as PAGES in pages.config.ts). */
import { type PageDefinition } from '../core/types';

const G = 'my-copilot-app/src/pages/genui';
const AGENT = { filePath: 'backend/page_langgraph/app.py', startLine: 1, endLine: 16 };

export const PAGES_GENUI: PageDefinition[] = [
  {
    id: 'frontend-tools', findingFlow: 'v2' as const /* owner rollout 2026-12-07, AUTORECORDER §2c */, name: 'Frontend Tools (Vue)', videoName: 'FrontendTools', videoFile: '07-FrontendTools',
    docPath: 'frontend-tools', route: '/frontend-tools',
    ideFile: `${G}/frontend-tools/components/DashboardAgent.vue`, startLine: 1, endLine: 27,
    extraTabs: [{ filePath: `${G}/frontend-tools/App.vue`, startLine: 1, endLine: 11 }, AGENT],
    prompt: 'Show only sev1 incidents.',
    waitAfterPromptMs: 3000,
    // The doc's own check: "Current filter" changes to sev1.
    expectUi: [{ name: 'filter-sev1', text: 'Current filter: sev1' }],
  },
  {
    id: 'tool-based', findingFlow: 'v2' as const /* owner rollout 2026-12-07, AUTORECORDER §2c */, name: 'Components as Tools (Vue)', videoName: 'ToolBased', videoFile: '08-ToolBased',
    docPath: 'generative-ui/tool-based', route: '/tool-based',
    ideFile: `${G}/tool-based/components/AgentExperience.vue`, startLine: 1, endLine: 18,
    extraTabs: [
      { filePath: `${G}/tool-based/components/WeatherCard.vue`, startLine: 1, endLine: 10 },
      { filePath: `${G}/tool-based/App.vue`, startLine: 1, endLine: 11 },
      AGENT,
    ],
    prompt: 'What is the weather in Paris?',
    waitAfterPromptMs: 3000,
  },
  {
    id: 'tool-rendering', name: 'Tool Call Rendering (Vue)', videoName: 'ToolRendering', videoFile: '09-ToolRendering',
    docPath: 'generative-ui/tool-rendering', route: '/tool-rendering',
    ideFile: `${G}/tool-rendering/components/AgentExperience.vue`, startLine: 1, endLine: 15,
    extraTabs: [
      { filePath: `${G}/tool-rendering/components/WeatherToolCard.vue`, startLine: 1, endLine: 15 },
      { filePath: 'backend/page_tool_rendering/agent.py', startLine: 1, endLine: 57 },
    ],
    prompt: 'What is the weather in Tokyo?',
    waitAfterPromptMs: 3000,
  },
  {
    id: 'mcp-apps', findingFlow: 'v2' as const /* owner rollout 2026-12-07, AUTORECORDER §2c */, name: 'MCP Apps (Vue)', videoName: 'McpApps', videoFile: '10-McpApps',
    docPath: 'generative-ui/mcp-apps', route: '/mcp-apps',
    ideFile: 'my-copilot-app/server.pages.ts', startLine: 40, endLine: 58,
    extraTabs: [{ filePath: `${G}/mcp-apps/App.vue`, startLine: 1, endLine: 10 }, AGENT],
    prompt: 'Use Excalidraw to draw a simple flowchart with three boxes: Start, Process, End.',
    waitAfterPromptMs: 25000,
  },
];
