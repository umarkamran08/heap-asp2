/**
 * Attach a real file in the chat, on camera, the way a person does: the + button, "Add attachments",
 * the Open window, click the file, Open, and the preview shows above the input. The one copy every
 * web repo uses (owner, 2026-12-21). React Native uses Android's own picker instead.
 *
 * Real: the app's own file request (`filechooser`), the file, its upload. Drawn: the Open window
 * (overlays/file-dialog.ts), because an OS window cannot be filmed; it opens only after the app asked.
 */
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { type FileChooser, type Locator, type Page } from 'playwright';
import { isFast } from './fast';
import { glideClick } from './glide-click';
import { beat, humanGlide, sleep } from './overlays/cursor';
import { type DialogFile, closeFileDialog, openFileDialog, pickFileInDialog } from './overlays/file-dialog';
import { describe, tracked } from './timeline';

const KIND: Record<string, string> = {
  '.jpg': 'JPG File', '.jpeg': 'JPEG File', '.txt': 'Text Document', '.pdf': 'PDF Document', '.md': 'Markdown Source File',
};
const IMAGE = /^\.(png|jpe?g|gif|webp|bmp|svg)$/;

/** Does Chrome's window list this file under the input's `accept`? (`.png`, `image/png`, `image/*`) */
export function accepted(name: string, accept: string): boolean {
  const rules = accept.split(',').map((r) => r.trim().toLowerCase()).filter(Boolean);
  if (!rules.length || rules.includes('*/*') || rules.includes('*')) return true;
  const ext = extname(name).toLowerCase();
  const mime = ext === '.pdf' ? 'application/pdf' : ext === '.md' ? 'text/markdown' : ext === '.txt' ? 'text/plain'
    : IMAGE.test(ext) ? `image/${ext === '.jpg' ? 'jpeg' : ext === '.svg' ? 'svg+xml' : ext.slice(1)}` : '';
  return rules.some((r) => r === ext || r === mime || (r.endsWith('/*') && !!mime && mime.startsWith(r.slice(0, -1))));
}

/** The files of a folder as Explorer's Details view shows them: real name, date, type and size. */
export function listFolder(dir: string, accept = ''): DialogFile[] {
  return readdirSync(dir)
    .filter((n) => !n.startsWith('.') && statSync(join(dir, n)).isFile() && accepted(n, accept))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .map((name) => {
      const st = statSync(join(dir, name));
      const ext = extname(name).toLowerCase();
      return {
        name,
        kind: KIND[ext] ?? (ext ? `${ext.slice(1).toUpperCase()} File` : 'File'),
        size: `${Math.max(1, Math.ceil(st.size / 1024)).toLocaleString('en-US')} KB`,
        modified: st.mtime.toLocaleString('en-US', { month: 'numeric', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(',', ''),
      };
    });
}

export interface AttachFileOptions {
  /** Absolute path, or relative to the repo root. */
  file: string;
  rootPath: string;
  /** The composer's + button. */
  addButton: Locator;
  /** The menu entry that opens the file window. */
  menuItem: Locator;
  /** The menu entry sits under its own tooltip, which swallows a real click (Angular): click it directly. */
  forceMenuClick?: boolean;
  /** Address bar text, outermost folder first (default: the file's real folder inside the repo). */
  folder?: string[];
  /** The queued attachment; waited for and rested on. */
  preview: Locator;
}

/**
 * Drives the whole path. Throws when the control is missing or the app never asked for a file, so a
 * clip can't pass on an image the agent never got. Returns whether the preview showed.
 */
export async function attachFile(page: Page, opts: AttachFileOptions): Promise<boolean> {
  const path = isAbsolute(opts.file) ? opts.file : join(opts.rootPath, opts.file);
  const name = basename(path);
  if (!(await opts.addButton.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false))) {
    throw new Error('Attachment control not found: the composer has no + button.');
  }
  await glideClick(page, opts.addButton);
  await sleep(700);

  const asked = page.waitForEvent('filechooser', { timeout: 15000 }).catch(() => null);
  if (opts.forceMenuClick) {
    const box = await opts.menuItem.boundingBox().catch(() => null);
    if (box) await humanGlide(page, box.x + box.width / 2, box.y + box.height / 2, 20);
    await sleep(300);
    await tracked('click', describe(opts.menuItem), () => opts.menuItem.click({ force: true }));
  } else {
    await glideClick(page, opts.menuItem);
  }
  const chooser: FileChooser | null = await asked;
  if (!chooser) throw new Error('No file window was requested: the attachment menu opened no picker, so nothing could be attached.');

  if (!isFast()) {
    const accept = (await chooser.element().getAttribute('accept').catch(() => null)) ?? '';
    await openFileDialog(page, {
      files: listFolder(dirname(path), accept),
      folder: opts.folder ?? [basename(opts.rootPath), ...relative(opts.rootPath, dirname(path)).split(sep).filter((p) => p && p !== '..')],
      filter: accept && !/\*\/\*/.test(accept) ? 'Custom Files' : 'All Files',
    });
    try {
      await pickFileInDialog(page, name);
    } finally {
      await closeFileDialog(page);
    }
  }
  await tracked('attach', name, () => chooser.setFiles(path));
  const shown = await opts.preview.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
  if (shown) {
    const box = await opts.preview.boundingBox().catch(() => null);
    if (box) await humanGlide(page, box.x + box.width / 2, box.y + box.height / 2, 22);
  }
  return shown;
}

export const FIXTURE_NAME = 'quarterly_revenue.png';

/**
 * Draws the chart the Angular pages attach and saves it. Drawn, not committed, so the values the
 * prompts ask about (120, 180, 240, 300) sit next to the code; a 1x1 image would prove nothing.
 */
export async function renderFixture(page: Page, rootPath: string): Promise<string> {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 400;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 640, 400);
    g.fillStyle = '#111827';
    g.font = 'bold 30px sans-serif';
    g.fillText('Quarterly revenue', 30, 52);
    [120, 180, 240, 300].forEach((v, i) => {
      g.fillStyle = '#2563eb';
      g.fillRect(40 + i * 150, 380 - v, 100, v);
      g.fillStyle = '#111827';
      g.font = '20px sans-serif';
      g.fillText(`Q${i + 1} ${v}`, 44 + i * 150, 372 - v);
    });
    return canvas.toDataURL('image/png');
  });
  const dir = join(rootPath, 'autorecorder', 'assets');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, FIXTURE_NAME);
  writeFileSync(file, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return file;
}

/** The Angular chat's attach path, with the drawn chart. */
export async function attachImage(page: Page, rootPath: string): Promise<void> {
  const file = await renderFixture(page, rootPath);
  const shown = await attachFile(page, {
    file,
    rootPath,
    folder: ['Pictures'],
    addButton: page.locator('button[aria-label*="Add photos or files" i], .cdk-menu-trigger').first(),
    menuItem: page.locator('[role="menuitem"], .cdk-menu-item').first(),
    forceMenuClick: true,
    preview: page.locator('copilot-chat-attachment-queue, [data-testid="copilot-attachment-queue"]').first(),
  });
  if (!shown) console.warn('   ⚠️ nothing rendered in the attachment queue.');
  await beat(1400);
}
