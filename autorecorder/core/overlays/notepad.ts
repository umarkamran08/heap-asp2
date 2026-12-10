import { type Page } from 'playwright';
import { isFast } from '../fast';
import { isLookB } from '../look';
import { humanClick, humanGlide, sleep, visualClick } from './cursor';
import { between } from './human';
import { keystrokeDelay, type TypeRhythm } from './human';
import { keyframe, logAction, logInput } from '../timeline';
import { loadVoicePlan, notepadVoiceMs } from '../voice';

/**
 * A Windows 11 Notepad window, drawn inside the page.
 *
 * Same trick as the taskbar: video capture only ever sees page content, so any
 * "other app" in a recording has to be DOM. Used by pages that report a defect
 * -- the tester opens Notepad from the taskbar and writes the issue down while
 * the bad response is still on screen behind it.
 */

const WINDOW_ID = '__autorecord_notepad';
const TEXT_ID = '__autorecord_notepad_text';
const CARET_ID = '__autorecord_notepad_caret';
const POS_ID = '__autorecord_notepad_pos';

/** Clicks Notepad on the simulated taskbar, then opens the window. */
export async function openNotepad(
  page: Page,
  fileName = 'Untitled',
): Promise<void> {
  if (isFast() || isLookB()) return; // probe: no Notepad; look B (core/look.ts): no Notepad either
  openedAt = Date.now(); // the `notepad` mark is set just before this; the voice-over starts there
  const coords = await page.evaluate(() => {
    const el = document.getElementById('win11-taskbar-notepad');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });

  if (coords) {
    await humanGlide(page, coords.x, coords.y);
    await humanClick(page, { hoverMs: [60, 120], log: false });
    await page.evaluate(() => {
      const tile = document.getElementById('win11-taskbar-notepad');
      const ind = document.getElementById('win11-notepad-indicator');
      if (tile) tile.style.backgroundColor = 'rgba(255,255,255,0.06)';
      if (ind) {
        ind.style.background = '#4cc2ff';
        ind.style.width = '16px';
      }
    });
    await sleep(120);
  }

  await page.evaluate(
    (ids: { windowId: string; textId: string; posId: string; caretId: string; name: string }) => {
      document.getElementById(ids.windowId)?.remove();

      const win = document.createElement('div');
      win.id = ids.windowId;
      win.style.cssText = [
        'position:fixed',
        'left:50%',
        'top:50%',
        'transform:translate(-50%,-50%) scale(.96)',
        'width:min(880px,62vw)',
        'height:min(540px,60vh)',
        'background:#ffffff',
        'border-radius:8px',
        'box-shadow:0 18px 60px rgba(0,0,0,.42),0 0 0 1px rgba(0,0,0,.16)',
        // Top of the stack, like a real window over the browser: Next's build-error overlay (nextjs-portal,
        // 2147483647) covered the note on ADK clips 27/32/38 (review 2026-11-16). The overlay stays under it.
        'z-index:2147483647',
        'display:flex',
        'flex-direction:column',
        'overflow:hidden',
        'font-family:"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif',
        'opacity:0',
        'transition:opacity .15s ease-out,transform .15s cubic-bezier(.2,0,0,1)',
        'pointer-events:none',
      ].join(';');

      const icon =
        '<svg width="15" height="15" viewBox="0 0 24 24"><rect width="20" height="20" x="2" y="2" rx="3" fill="#0284c7"/><path fill="#fff" d="M6 7h12v1.5H6V7zm0 4h12v1.5H6V11zm0 4h8v1.5H6V15z"/></svg>';

      win.innerHTML = [
        // Title bar with the Win11 tab strip
        '<div style="height:40px;background:#f3f3f3;display:flex;align-items:flex-end;border-bottom:1px solid #e5e5e5;">',
        '  <div style="display:flex;align-items:center;gap:8px;height:32px;margin-left:8px;padding:0 10px;background:#ffffff;border-radius:8px 8px 0 0;">',
        '    ' + icon,
        '    <span style="font-size:12.5px;color:#1a1a1a;">' + ids.name + '</span>',
        '    <span style="font-size:13px;color:#6b6b6b;margin-left:4px;">&#10005;</span>',
        '  </div>',
        '  <div style="font-size:16px;color:#6b6b6b;margin:0 0 6px 8px;">+</div>',
        '  <div style="margin-left:auto;display:flex;height:40px;">',
        '    <div style="width:46px;display:flex;align-items:center;justify-content:center;color:#1a1a1a;font-size:12px;">&#8212;</div>',
        '    <div style="width:46px;display:flex;align-items:center;justify-content:center;color:#1a1a1a;font-size:11px;">&#9633;</div>',
        '    <div style="width:46px;display:flex;align-items:center;justify-content:center;color:#1a1a1a;font-size:13px;">&#10005;</div>',
        '  </div>',
        '</div>',
        // Menu bar
        '<div style="height:34px;background:#ffffff;display:flex;align-items:center;gap:18px;padding:0 14px;font-size:12.5px;color:#1a1a1a;border-bottom:1px solid #ededed;">',
        '  <span>File</span><span>Edit</span><span>View</span>',
        '</div>',
        // Text area
        '<div id="' +
          ids.textId +
          '" style="flex:1;padding:14px 18px;font-family:Consolas,monospace;font-size:14.5px;line-height:1.6;color:#1a1a1a;white-space:pre-wrap;word-break:break-word;overflow:hidden;"></div>',
        // Status bar
        '<div style="height:26px;background:#f8f8f8;border-top:1px solid #ededed;display:flex;align-items:center;justify-content:flex-end;gap:18px;padding:0 14px;font-size:11.5px;color:#5f5f5f;">',
        '  <span id="' + ids.posId + '">Ln 1, Col 1</span><span>100%</span><span>Windows (CRLF)</span><span>UTF-8</span>',
        '</div>',
      ].join('');

      const caretStyle = document.createElement('style');
      caretStyle.textContent =
        '@keyframes __autorecordCaret{0%,49%{opacity:1}50%,100%{opacity:0}}' +
        '#' +
        ids.caretId +
        '{display:inline-block;width:1px;height:1.05em;background:#1a1a1a;vertical-align:text-bottom;animation:__autorecordCaret 1.06s step-end infinite;}';
      win.appendChild(caretStyle);

      document.documentElement.appendChild(win);
      const cur0 = document.getElementById('playwright-virtual-mouse');
      if (cur0) document.documentElement.appendChild(cur0);
      // Equal z-index: the later element paints on top. Keep the window after any portal Next adds later.
      const keepOnTop = window.setInterval(() => {
        if (!win.isConnected) return window.clearInterval(keepOnTop);
        // Window on top of the page, cursor on top of the window.
        const cur = document.getElementById('playwright-virtual-mouse');
        const last = document.documentElement.lastElementChild;
        if (last !== cur || cur?.previousElementSibling !== win) {
          document.documentElement.appendChild(win);
          if (cur) document.documentElement.appendChild(cur);
        }
      }, 400);
      requestAnimationFrame(() => {
        win.style.opacity = '1';
        win.style.transform = 'translate(-50%,-50%) scale(1)';
      });
    },
    { windowId: WINDOW_ID, textId: TEXT_ID, posId: POS_ID, caretId: CARET_ID, name: fileName },
  );

  await sleep(250);
}

export type TypeOptions = TypeRhythm & {
  /** Type it key by key (old behaviour). Default: paste the whole note at once (owner, 2026-11-09). */
  typed?: boolean;
};

// ---------------------------------------------------------------------------------------------
// How long Notepad stays up: until the clip's Notepad voice-over has finished (owner, 2026-11-09).
// The engine loads the take's voice plan (core/voice.ts); the hold is the `notepad` line plus
// the `+` lines after it.
// ---------------------------------------------------------------------------------------------
let openedAt = 0;

/** Back-compat: repos may still call this. Loads the take's voice plan (see core/voice.ts). */
export function setNotepadClip(root: string, clip: string, pageId = clip): void {
  loadVoicePlan(root, pageId, clip);
}

export { notepadVoiceMs };

/**
 * Puts the note into the Notepad window: pasted in one go by default (owner, 2026-11-09), or typed
 * one character at a time with the human rhythm from `overlays/human.ts` when `opts.typed`.
 * `'\b'` (backspace) is resolved before pasting.
 */
export async function typeInNotepad(
  page: Page,
  text: string,
  opts: TypeOptions = {},
): Promise<void> {
  if (isFast() || isLookB()) return; // probe: no Notepad; look B (core/look.ts): no Notepad either
  await page.evaluate(
    (ids: { textId: string; caretId: string }) => {
      const el = document.getElementById(ids.textId);
      if (el) el.innerHTML = '<span id="' + ids.caretId + '"></span>';
    },
    { textId: TEXT_ID, caretId: CARET_ID },
  );

  if (!opts.typed) {
    const shown: string[] = [];
    for (const ch of text) {
      if (ch === '\b') shown.pop();
      else shown.push(ch);
    }
    const note = shown.join('');
    const rows = note.split('\n');
    // A person clicks into the text area first, then pastes: glide to the
    // first line, click, a short beat, Ctrl+V.
    const area = await page
      .evaluate((id: string) => {
        const el = document.getElementById(id);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width };
      }, TEXT_ID)
      .catch(() => null);
    if (area) {
      await humanGlide(page, area.x + 30 + between(0, Math.min(200, area.w / 3)), area.y + 18 + between(0, 10));
      await visualClick(page);
    }
    await sleep(between(80, 200));
    logInput('paste'); // Ctrl+V: the page is drawn, so no real key event fires
    await page.evaluate(
      (a: { textId: string; caretId: string; posId: string; t: string; l: number; col: number }) => {
        const el = document.getElementById(a.textId);
        if (el) {
          el.innerHTML = '';
          el.appendChild(document.createTextNode(a.t));
          const caret = document.createElement('span');
          caret.id = a.caretId;
          el.appendChild(caret);
        }
        const pos = document.getElementById(a.posId);
        if (pos) pos.textContent = 'Ln ' + a.l + ', Col ' + a.col;
      },
      { textId: TEXT_ID, caretId: CARET_ID, posId: POS_ID, t: note, l: rows.length, col: rows[rows.length - 1].length + 1 },
    );
    logAction('paste', 'notepad', 'ok', { text: note.slice(0, 400) });
    keyframe('notepad-typed');
    return;
  }

  let line = 1;
  let col = 1;

  for (const ch of text) {
    // '\b' is a backspace: remove the character before the caret (lets callers type a typo and fix it).
    if (ch === '\b') {
      logInput('backspace'); // Notepad text is written into the page, so no real key event fires
      col = Math.max(1, col - 1);
      await page.evaluate(
        (a: { textId: string; caretId: string; posId: string; l: number; col: number }) => {
          const caret = document.getElementById(a.caretId);
          const prev = caret?.previousSibling;
          if (prev && prev.parentNode) prev.parentNode.removeChild(prev);
          const pos = document.getElementById(a.posId);
          if (pos) pos.textContent = 'Ln ' + a.l + ', Col ' + a.col;
        },
        { textId: TEXT_ID, caretId: CARET_ID, posId: POS_ID, l: line, col },
      );
      await sleep(90 + Math.random() * 70);
      continue;
    }
    if (ch === '\n') {
      line += 1;
      col = 1;
    } else {
      col += 1;
    }
    logInput(ch === '\n' ? 'enter' : 'key');

    await page.evaluate(
      (a: { textId: string; caretId: string; posId: string; c: string; l: number; col: number }) => {
        const el = document.getElementById(a.textId);
        if (el) {
          const caret = document.getElementById(a.caretId);
          const node = document.createTextNode(a.c);
          if (caret) el.insertBefore(node, caret);
          else el.appendChild(node);
        }
        const pos = document.getElementById(a.posId);
        if (pos) pos.textContent = 'Ln ' + a.l + ', Col ' + a.col;
      },
      { textId: TEXT_ID, caretId: CARET_ID, posId: POS_ID, c: ch, l: line, col },
    );

    await sleep(keystrokeDelay(ch, opts));
  }
  // The text as it ends up on screen (typos and their backspaces resolved), for events.jsonl.
  const typed: string[] = [];
  for (const ch of text) {
    if (ch === '\b') typed.pop();
    else typed.push(ch);
  }
  logAction('type', 'notepad', 'ok', { text: typed.join('').slice(0, 400) });
  keyframe('notepad-typed');
}

/**
 * Leaves the window up long enough to read, and at least until the clip's Notepad voice-over has
 * finished (counted from when the window opened), then closes it.
 */
export async function closeNotepad(page: Page, dwellMs = 2600): Promise<void> {
  if (isFast() || isLookB()) return; // probe: no Notepad; look B (core/look.ts): no Notepad either
  const voiceLeft = openedAt ? notepadVoiceMs() - (Date.now() - openedAt) : 0;
  await sleep(Math.max(dwellMs, voiceLeft));
  openedAt = 0;
  await page.evaluate(
    (ids: { windowId: string }) => {
      const win = document.getElementById(ids.windowId);
      if (!win) return;
      win.style.opacity = '0';
      win.style.transform = 'translate(-50%,-50%) scale(.97)';
      setTimeout(() => win.remove(), 220);
    },
    { windowId: WINDOW_ID },
  );
  await sleep(400);
}
