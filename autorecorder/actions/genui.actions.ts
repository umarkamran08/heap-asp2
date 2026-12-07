/** Page group "genui": per-page handlers (page id -> handler). Finding notes are added for every page in index.ts. */
import { type PageActionHandler } from '../core/types';
import { runStandardAction, sendPrompt } from '../core/actions';
import { isFlowV2 } from '../core/finding-flow';
import { mark } from '../core/timeline';
import { voiceGate, voiceHoldMs } from '../core/voice';

/** Wait for a rendered card (selector) instead of an assistant text message. */
const runCardReply =
  (selector: string, what: string, timeoutMs = 90_000): PageActionHandler =>
  async (page, config, _root, ctx) => {
    await sendPrompt(page, config.prompt ?? '', { timeoutMs: 20_000 });
    const ok = await page
      .locator(selector)
      .first()
      .waitFor({ state: 'visible', timeout: timeoutMs })
      .then(() => true)
      .catch(() => false);
    if (isFlowV2()) {
      // v2 only (AUTORECORDER §2c): the reply has been judged, so the `result` line attaches here and its hold replaces the fixed wait.
      await voiceGate('result');
      mark('result');
      if (!ok) ctx.fail(`No ${what} rendered for the prompt`);
      await page.waitForTimeout(Math.max(800, voiceHoldMs('result')));
      return;
    }
    if (!ok) ctx.fail(`No ${what} rendered for the prompt`);
    await page.waitForTimeout(8000);
  };

export const ACTIONS_GENUI: Record<string, PageActionHandler> = {
  // Components as Tools: the doc's WeatherCard.vue renders <article><strong>city</strong><p>21° · Sunny</p>.
  // FINDINGS.md #3: the agent answers in text, so wait for that reply (`result` mark), then look for the card.
  'tool-based': async (page, config, root, ctx) => {
    await runStandardAction(page, config, root, ctx);
    const card = await page.locator('article:has(strong):has(p:has-text("°"))').first().isVisible().catch(() => false);
    if (!card) ctx.fail('No weather card rendered for the prompt');
  },
  // MCP Apps: the MCPAppsActivityRenderer shows the app as a sandboxed iframe.
  'mcp-apps': runCardReply('iframe', 'MCP app iframe', 60_000),
};
