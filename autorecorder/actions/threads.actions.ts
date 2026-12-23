/**
 * Threads pages (Intelligence runtime): Threads Drawer and Headless Threads. Threads are per user and persist
 * between runs, so rows of earlier takes are listed too: each take opens only the threads it made itself.
 */
import { type Locator, type Page } from 'playwright';
import { type PageActionHandler } from '../core/types';
import { DEFAULT_ASSISTANT_MESSAGE_SELECTOR, runStandardAction } from '../core/actions';
import { sleep, smoothWheelBurst } from '../core/overlays/cursor';
import { glideClick, glideTo, visibleWithin } from '../core/glide-click';
import { checkpoint, mark, probeText } from '../core/timeline';
import { SELECTORS } from '../config/selectors.config';

const USER_MESSAGE = '[data-testid="copilot-user-message"]';
const userBubble = (page: Page, prompt: string) => page.locator(USER_MESSAGE).filter({ hasText: prompt }).first();
const lastReply = (page: Page) => page.locator(DEFAULT_ASSISTANT_MESSAGE_SELECTOR).filter({ hasText: /\S/ }).last();

/** Wheel the page until the element sits between the top edge and the taskbar. No move when it already does. */
async function wheelIntoView(page: Page, target: Locator): Promise<void> {
  for (let i = 0; i < 6; i++) {
    const box = await target.boundingBox().catch(() => null);
    if (!box || (box.y >= 0 && box.y + Math.min(box.height, 60) <= 980)) return;
    const by = box.y < 0 ? box.y - 60 : box.y - 700;
    await smoothWheelBurst(Math.sign(by) * Math.min(Math.abs(by), 900), (d) => page.mouse.wheel(0, d), 60);
    await sleep(300);
  }
}

const DRAWER_ROW = 'copilotkit-threads-drawer li[role="option"][data-thread-id]';

/** Threads Drawer: chat once, New Conversation clears the chat, the row replays it; the same with the page's own button. */
export const runThreadsDrawerAction: PageActionHandler = async (page, config, root, ctx) => {
  await page.locator('copilotkit-threads-drawer').first().waitFor({ state: 'attached', timeout: 30000 }).catch(() => {});
  await sleep(3000); // the drawer loads its list
  const ids = () => page.locator(DRAWER_ROW).evaluateAll((els) => els.map((el) => el.getAttribute('data-thread-id') ?? '')).catch(() => [] as string[]);
  const before = new Set(await ids());
  await runStandardAction(page, config, root, ctx);

  let mine: string | undefined;
  for (let i = 0; i < 60 && !mine; i++) {
    mine = (await ids()).find((id) => id && !before.has(id));
    if (!mine) await sleep(500);
  }
  void checkpoint('thread', 'the new conversation is listed in the drawer', () => Boolean(mine));
  if (!mine) {
    ctx.fail('The Threads Drawer did not list the new conversation.');
    return;
  }
  const row = page.locator(`copilotkit-threads-drawer li[data-thread-id="${mine}"]`).first();
  const bubble = userBubble(page, config.prompt);
  await sleep(1500); // the thread name fills in
  await glideTo(page, row, 1500);

  const newChat: [string, Locator][] = [
    ['New Conversation (drawer)', page.locator('copilotkit-threads-drawer').getByText('New Conversation', { exact: true }).first()],
    ['New conversation (the page\'s own button)', page.locator('main > header').getByRole('button', { name: 'New conversation', exact: true })],
  ];
  for (const [label, button] of newChat) {
    mark('click', label);
    await glideClick(page, button);
    const cleared = await bubble.waitFor({ state: 'hidden', timeout: 15000 }).then(() => true).catch(() => false);
    void checkpoint('new', `"${label}" clears the chat`, () => cleared);
    if (!cleared) {
      ctx.fail(`"${label}" did not clear the chat.`);
      return;
    }
    await sleep(2500);

    mark('click', 'reopen the earlier thread');
    await glideClick(page, row);
    const replayed = (await visibleWithin(bubble, 20000)) && (await visibleWithin(lastReply(page), 20000));
    void checkpoint('replay', 'selecting the thread replays its history', () => probeText(lastReply(page)), { ok: () => replayed });
    if (!replayed) {
      ctx.fail('Selecting the thread in the drawer did not replay its conversation.');
      return;
    }
    await sleep(3000);
  }
};

/** The take's second conversation on Headless Threads (the first is the page's own prompt). */
const SECOND_THREAD_PROMPT = 'tell me about coral reefs in one sentence';

/**
 * Headless Threads: two short conversations made in this take (the page has no "new thread" button, so the second
 * starts after a page reload), then switch to the first and back; each must show its own messages. The doc's list sits
 * above a full-height chat and leaves the screen when a message is sent: the page is wheeled back up to it.
 * An "Agent run failed" popup is never closed or hidden: it fails the take.
 */
export const runHeadlessThreadsAction: PageActionHandler = async (page, config, root, ctx) => {
  // The doc's ThreadSidebar: <li><button>{name}</button><button>Rename</button><button>Archive</button><button>Delete</button></li>
  const rows = page.locator('li:has(> button:text-is("Rename")) > button:first-child');
  const head = (prompt: string) => prompt.slice(0, 20);
  const row = (prompt: string) => rows.filter({ hasText: head(prompt) }).first();
  const runFailed = async (when: string) => {
    const shown = await page.getByText('Agent run failed').first().isVisible().catch(() => false);
    void checkpoint('no-run-error', `no "Agent run failed" popup ${when}`, () => !shown);
    if (shown) ctx.fail(`"Agent run failed" popup ${when}.`);
  };
  /** Send, then show the list. It is sorted by recent activity: this take's thread is the top row. */
  const converse = async (prompt: string, label: string): Promise<boolean> => {
    await wheelIntoView(page, page.locator(SELECTORS.chatInput).first());
    await runStandardAction(page, { ...config, prompt }, root, ctx);
    let listed = false;
    for (let i = 0; i < 90 && !listed; i++) {
      const top = (await rows.first().textContent({ timeout: 1000 }).catch(() => '')) ?? '';
      listed = top.toLowerCase().includes(head(prompt));
      if (!listed) await sleep(500);
    }
    await wheelIntoView(page, rows.first());
    void checkpoint(`thread-${label}`, `the useThreads list shows the ${label} conversation on top`, () => listed);
    if (!listed) ctx.fail(`The useThreads list does not show the ${label} conversation.`);
    await runFailed(`after the ${label} conversation`);
    await sleep(2000);
    return listed;
  };

  if (!(await converse(config.prompt, 'first'))) return;
  mark('click', 'reload the page (new thread)');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await visibleWithin(rows.first(), 45000);
  await sleep(2000);
  if (!(await converse(SECOND_THREAD_PROMPT, 'second'))) return;

  for (const [prompt, other, label] of [[config.prompt, SECOND_THREAD_PROMPT, 'first'], [SECOND_THREAD_PROMPT, config.prompt, 'second']]) {
    mark('click', `${label} thread`);
    await wheelIntoView(page, row(prompt));
    await glideClick(page, row(prompt));
    const shown = (await visibleWithin(userBubble(page, prompt), 20000)) && (await visibleWithin(lastReply(page), 20000));
    const left = await userBubble(page, other).isHidden().catch(() => true);
    void checkpoint(`replay-${label}`, `clicking the ${label} thread shows its own messages`, () => probeText(lastReply(page)), { ok: () => shown && left });
    if (!shown || !left) ctx.fail(`Clicking the ${label} thread did not show its messages.`);
    await wheelIntoView(page, lastReply(page)); // only moves when a long list pushes the messages off screen
    await sleep(3500);
    await runFailed(`on the ${label} thread`);
  }
};
