/** Page group "chat": recorder entries (same shape as PAGES in pages.config.ts). */
import { type PageDefinition } from '../core/types';

const RT = 'my-copilot-app/server.pages.ts';
const AGENT = { filePath: 'backend/page_langgraph/app.py', startLine: 1, endLine: 16 };

export const PAGES_CHAT: PageDefinition[] = [
  {
    id: 'prebuilt-components',
    name: 'Prebuilt Components (Vue)',
    videoName: 'PrebuiltComponents',
    videoFile: '02-PrebuiltComponents',
    docPath: 'prebuilt-components',
    route: '/prebuilt-components',
    ideFile: 'my-copilot-app/src/pages/PrebuiltComponentsApp.vue',
    startLine: 1,
    endLine: 14,
    extraTabs: [
      { filePath: 'my-copilot-app/src/components/chat/StarterSuggestions.vue', startLine: 1, endLine: 11 },
      { filePath: RT, startLine: 28, endLine: 38 },
      AGENT,
    ],
    prompt: 'Tell me in one sentence what you can help with.',
  },
  {
    id: 'slots',
    name: 'Slots (Vue)',
    videoName: 'Slots',
    videoFile: '03-Slots',
    docPath: 'custom-look-and-feel/slots',
    route: '/slots',
    ideFile: 'my-copilot-app/src/components/chat/SupportChatWelcome.vue',
    startLine: 1,
    endLine: 16,
    extraTabs: [
      { filePath: 'my-copilot-app/src/components/chat/SupportChat.vue', startLine: 1, endLine: 27 },
      { filePath: 'my-copilot-app/src/components/chat/SupportChatDisclaimer.vue', startLine: 1, endLine: 21 },
    ],
    prompt: 'Show my open tickets',
  },
  {
    id: 'headless-ui',
    name: 'Headless UI (Vue)',
    videoName: 'HeadlessUi',
    videoFile: '04-HeadlessUi',
    docPath: 'custom-look-and-feel/headless-ui',
    route: '/headless-ui',
    ideFile: 'my-copilot-app/src/components/chat/HeadlessChat.vue',
    startLine: 1,
    endLine: 37,
    extraTabs: [{ filePath: 'my-copilot-app/src/pages/HeadlessUiApp.vue', startLine: 1, endLine: 14 }],
    prompt: 'Say hello in one short sentence.',
  },
  {
    id: 'threads-drawer',
    name: 'Threads Drawer (Vue)',
    videoName: 'ThreadsDrawer',
    videoFile: '05-ThreadsDrawer',
    docPath: 'prebuilt-components/copilot-threads-drawer',
    route: '/threads-drawer',
    ideFile: 'my-copilot-app/src/pages/ThreadsDrawerApp.vue',
    startLine: 1,
    endLine: 29,
    extraTabs: [{ filePath: 'my-copilot-app/src/components/chat/NewConversationButton.vue', startLine: 1, endLine: 13 }],
    prompt: 'Which colour goes well with teal? Answer in one short sentence.',
    // The Intelligence runtime closes /run about 1 s after the send; the reply streams over the realtime channel.
    timeouts: { runQuietMs: 60000 },
  },
  {
    id: 'headless-threads',
    name: 'Headless Threads (Vue)',
    videoName: 'HeadlessThreads',
    videoFile: '06-HeadlessThreads',
    docPath: 'headless-threads',
    route: '/headless-threads',
    ideFile: 'my-copilot-app/src/components/chat/ThreadSidebar.vue',
    startLine: 1,
    endLine: 31,
    extraTabs: [
      { filePath: 'my-copilot-app/src/pages/HeadlessThreadsApp.vue', startLine: 1, endLine: 20 },
      { filePath: RT, startLine: 60, endLine: 93 },
    ],
    prompt: 'Tell me about tide pools in one sentence.',
    // The Intelligence runtime closes /run about 1 s after the send; the reply streams over the realtime channel.
    timeouts: { runQuietMs: 60000 },
  },
];
