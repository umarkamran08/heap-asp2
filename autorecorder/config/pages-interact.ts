/** Page group "interact": recorder entries (same shape as PAGES in pages.config.ts). */
import { type PageDefinition } from '../core/types';

const C = 'my-copilot-app/src/components/interact';
const P = 'my-copilot-app/src/pages';
const AGENT = { filePath: 'backend/page_langgraph/app.py', startLine: 1, endLine: 16 };

export const PAGES_INTERACT: PageDefinition[] = [
  {
    id: 'shared-state-rendering', findingFlow: 'v2' as const /* owner rollout 2026-12-07, AUTORECORDER §2c */, name: 'Render agent state in your app (Vue)', videoName: 'SharedStateRendering', videoFile: '11-SharedStateRendering',
    docPath: 'shared-state/rendering-in-app', route: '/shared-state-rendering',
    ideFile: `${C}/rendering/Canvas.vue`, startLine: 1, endLine: 53,
    extraTabs: [{ filePath: `${P}/RenderingInAppApp.vue`, startLine: 1, endLine: 14 }, AGENT],
    prompt: 'Mark the prototype item as done.', // the doc's own check step (FINDINGS.md #4)
    waitAfterPromptMs: 8000,
    // The doc promises the prototype item's data-done flips to true on the canvas.
    expectUi: [{ name: 'prototype-done', selector: 'li[data-done="true"]', text: 'Build a prototype' }],
  },
  {
    id: 'shared-state-readonly', findingFlow: 'v2' as const /* owner rollout 2026-12-07, AUTORECORDER §2c */, name: 'Agent Read-Only Context (Vue)', videoName: 'SharedStateReadonly', videoFile: '12-SharedStateReadonly',
    docPath: 'shared-state/agent-readonly', route: '/shared-state-readonly',
    ideFile: `${C}/readonly/WorkspaceContext.vue`, startLine: 1, endLine: 15,
    extraTabs: [{ filePath: `${P}/AgentReadonlyApp.vue`, startLine: 1, endLine: 12 }, AGENT],
    prompt: 'Which workspace am I in right now?',
    waitAfterPromptMs: 3000,
  },
  {
    id: 'hitl', name: 'HITL Overview (Vue)', videoName: 'HumanInTheLoop', videoFile: '13-HumanInTheLoop',
    docPath: 'human-in-the-loop', route: '/hitl',
    ideFile: `${C}/hitl/MeetingApproval.vue`, startLine: 1, endLine: 17,
    extraTabs: [
      { filePath: `${C}/hitl/TimePickerCard.vue`, startLine: 1, endLine: 18 },
      { filePath: 'backend/page_hitl/agent.py', startLine: 1, endLine: 45 },
      { filePath: `${P}/HitlApp.vue`, startLine: 1, endLine: 13 },
    ],
    prompt: 'Please book an onboarding call with the sales team, my name is Sam.',
    waitAfterPromptMs: 5000,
  },
  {
    id: 'governed-actions', look: 'b', findingFlow: 'v2' as const /* owner run 2 2026-12-08, AUTORECORDER §2c doc shape */, name: 'Governed Actions (Vue)', videoName: 'GovernedActions', videoFile: '14-GovernedActions',
    docPath: 'human-in-the-loop/governed-actions', route: '/governed-actions',
    // AUTORECORDER §2b shape A: Vue frontend only, no Agent Spec agent for the approval anywhere on the page (FINDINGS.md #8).
    shape: 'doc',
    ideFile: `${C}/governed/GovernedActionTool.vue`, startLine: 1, endLine: 24,
    extraTabs: [
      { filePath: `${C}/governed/GovernedActionCard.vue`, startLine: 1, endLine: 44 },
      { filePath: `${C}/governed/GovernedActionApproval.vue`, startLine: 1, endLine: 58 },
      { filePath: `${P}/GovernedActionsApp.vue`, startLine: 1, endLine: 14 },
      AGENT,
    ],
    prompt: 'Send an email to bob at example dot com saying hi. Before sending, call approve_governed_action with id a1, summary Send email to Bob, tool send_email, reference POL-7, verdict require_approval.',
    waitAfterPromptMs: 5000,
  },
  {
    id: 'webmcp', findingFlow: 'v2' as const /* owner rollout 2026-12-07, AUTORECORDER §2c */, name: 'WebMCP (Vue)', videoName: 'WebMcp', videoFile: '15-WebMcp',
    docPath: 'webmcp', route: '/webmcp',
    ideFile: `${C}/webmcp/OrderSearch.vue`, startLine: 1, endLine: 19,
    extraTabs: [{ filePath: `${P}/WebmcpApp.vue`, startLine: 1, endLine: 13 }],
    prompt: 'Use the searchOrders tool to find my open orders.',
    waitAfterPromptMs: 5000,
  },
  {
    id: 'langgraph', name: 'Agent Spec LangGraph (Vue)', videoName: 'LangGraph', videoFile: '16-LangGraph',
    docPath: 'langgraph', route: '/langgraph',
    ideFile: 'backend/page_langgraph/app.py', startLine: 1, endLine: 16,
    extraTabs: [
      { filePath: 'backend/make_agent_json.py', startLine: 1, endLine: 24 },
      { filePath: `${P}/LanggraphApp.vue`, startLine: 1, endLine: 18 },
    ],
    prompt: 'Say hello in one short sentence.',
    waitAfterPromptMs: 3000,
  },
  {
    id: 'wayflow', name: 'Agent Spec WayFlow (Vue)', videoName: 'WayFlow', videoFile: '17-WayFlow',
    docPath: 'wayflow', route: '/wayflow',
    ideFile: 'backend/page_wayflow/app.py', startLine: 1, endLine: 16,
    extraTabs: [
      { filePath: 'backend/make_agent_json.py', startLine: 1, endLine: 24 },
      { filePath: `${P}/WayflowApp.vue`, startLine: 1, endLine: 18 },
    ],
    prompt: 'Say hello in one short sentence.',
    waitAfterPromptMs: 3000,
  },
];
