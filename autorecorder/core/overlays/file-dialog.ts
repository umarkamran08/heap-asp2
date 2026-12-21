/**
 * The Windows 11 "Open" window a file button raises, drawn over the page.
 *
 * The real one is an OS window: Playwright intercepts it before it shows, and page video could not
 * contain it. Without it an attachment appears in the composer out of nowhere (owner, 2026-12-21).
 * Only the window is a prop. It is drawn after the app really asked for a file (`filechooser`), it
 * lists real files with their real type, date and size, and the picked file goes to that same
 * request (attach-file.ts). Dark, like the browser and VS Code around it.
 */
import { type Page } from 'playwright';
import { UI_FAMILY, UI_STACK, uiFontFace } from '../assets/fonts';
import { humanClick, humanGlide, sleep } from './cursor';
import { between } from './human';

export interface DialogFile {
  name: string;
  /** Type column, e.g. "PNG File". */
  kind: string;
  /** Size column, e.g. "21 KB". */
  size: string;
  /** Date modified column. */
  modified: string;
}

export interface FileDialogOptions {
  files: DialogFile[];
  /** Folder shown in the address bar, outermost first. */
  folder: string[];
  /** The type filter next to "File name:", e.g. "Image Files". */
  filter?: string;
}

const DIALOG_ID = 'ar-file-dialog';

/** Built here, not in the page: tsx wraps named helpers in a `__name` the page lacks. */
function dialogHtml(id: string, opts: FileDialogOptions): string {
  const { files, folder } = opts;
  const filter = opts.filter ?? 'All Files';
  const face = uiFontFace();
  const font = `'Segoe UI Variable Text','Segoe UI','${UI_FAMILY}',${UI_STACK}`.replace(/"/g, "'");
  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const svg = (size: number, body: string, box = 16): string => `<svg width="${size}" height="${size}" viewBox="0 0 ${box} ${box}" fill="none" style="flex:none;display:block">${body}</svg>`;
  const line = (d: string, c = '#d6d6d6', w = 1.1): string => `<path d="${d}" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const folderIcon = svg(16, '<path d="M1 4a1.4 1.4 0 0 1 1.4-1.4h3.3l1.5 1.5h6.4A1.4 1.4 0 0 1 15 5.5V6H1z" fill="#d9a21b"/><rect x="1" y="5" width="14" height="8.8" rx="1.3" fill="#f7cf5c"/>');
  const imageIcon = svg(16, '<rect x="1" y="2" width="14" height="12" rx="1.6" fill="#2f86d6"/><circle cx="5" cy="5.8" r="1.3" fill="#ffe58a"/><path d="M1.6 12.6 6 8.4l2.6 2.4 2-1.9 3.8 3.7a1.6 1.6 0 0 1-1 .4H2.6a1.6 1.6 0 0 1-1-.4z" fill="#d8efff"/>');
  const pageIcon = svg(16, '<path d="M3 1.5h6.5L13 5v9.5H3z" fill="#f4f4f4"/><path d="M9.5 1.5V5H13z" fill="#bdbdbd"/>');
  const pdfIcon = svg(16, '<path d="M3 1.5h6.5L13 5v9.5H3z" fill="#f4f4f4"/><path d="M9.5 1.5V5H13z" fill="#bdbdbd"/><rect x="1.5" y="7.5" width="9" height="4.6" rx=".8" fill="#d13438"/>');
  const chev = svg(10, line('M3.5 2 6.5 5l-3 3', '#a0a0a0'), 10);
  const down = svg(10, line('M2 3.5 5 6.5l3-3', '#c8c8c8'), 10);
  const cols = 'display:grid;grid-template-columns:minmax(0,1fr) 170px 130px 84px;align-items:center;column-gap:10px;';
  const iconFor = (f: { name: string }): string => (/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(f.name) ? imageIcon : /\.pdf$/i.test(f.name) ? pdfIcon : pageIcon);
  const rows = files
    .map(
      (f, i) =>
        `<div class="row" data-i="${i}" id="${id}-row-${i}" style="${cols}"><span class="nm">${iconFor(f)}<span>${esc(f.name)}</span></span><span>${esc(f.modified)}</span><span>${esc(f.kind)}</span><span style="text-align:right">${esc(f.size)}</span></div>`,
    )
    .join('');
  const nav = (label: string, icon: string, on = false): string => `<div class="nav${on ? ' on' : ''}">${icon}<span>${esc(label)}</span></div>`;
  const here = folder[folder.length - 1] ?? 'Pictures';
  const homeIcon = svg(16, '<path d="M2 7.2 8 2l6 5.2V14H9.8v-4H6.2v4H2z" fill="#4aa3ef"/>');
  const galleryIcon = svg(16, '<rect x="1.5" y="2.5" width="13" height="11" rx="1.6" fill="#4aa3ef"/><path d="M3 12l3.4-3.8 2.4 2.3 1.6-1.5L13 12z" fill="#fff"/>');
  const pcIcon = svg(16, '<rect x="1.5" y="2.5" width="13" height="8.6" rx="1" fill="#4aa3ef"/><path d="M5.5 13.5h5M8 11v2.5" stroke="#cfcfcf" stroke-width="1.2"/>');
  const deskIcon = svg(16, '<rect x="1.5" y="2.8" width="13" height="10.4" rx="1.4" fill="#2aa7c9"/><rect x="1.5" y="10.8" width="13" height="2.4" rx="1" fill="#187d99"/>');
  const downIcon = svg(16, '<rect x="2" y="12" width="12" height="2" rx="1" fill="#35b27a"/><path d="M8 2v7.4M4.8 6.6 8 9.8l3.2-3.2" stroke="#35b27a" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>');
  const docIcon = svg(16, '<path d="M3.2 1.5h9.6v13H3.2z" fill="#7a9cc6"/><path d="M5.2 5h5.6M5.2 7.6h5.6M5.2 10.2h3.6" stroke="#fff"/>');

  return `<style>${face}
#${id} .win{position:absolute;left:50%;top:46%;width:960px;height:586px;max-width:92vw;max-height:84vh;transform:translate(-50%,-50%) scale(.97);opacity:0;transition:opacity .14s ease-out,transform .16s cubic-bezier(.2,0,0,1);background:#202020;color:#fff;border-radius:8px;overflow:hidden;box-shadow:0 24px 64px rgba(0,0,0,.6),0 0 0 1px rgba(255,255,255,.16);display:flex;flex-direction:column;font:12px/16px ${font};text-align:left;letter-spacing:normal;user-select:none}
#${id} .win *{box-sizing:border-box}
#${id} .bar{height:32px;display:flex;align-items:center;padding-left:11px;gap:8px;flex:none}
#${id} .addr{height:44px;display:flex;align-items:center;gap:4px;padding:0 12px 0 8px;flex:none}
#${id} .ib{width:32px;height:30px;display:flex;align-items:center;justify-content:center;border-radius:4px;flex:none}
#${id} .box{height:30px;background:#2d2d2d;border:1px solid #3d3d3d;border-radius:4px;display:flex;align-items:center;gap:7px;padding:0 9px;white-space:nowrap;overflow:hidden}
#${id} .cmd{height:42px;display:flex;align-items:center;gap:22px;padding:0 16px;border-top:1px solid #2f2f2f;border-bottom:1px solid #2f2f2f;flex:none}
#${id} .body{flex:1;min-height:0;display:flex}
#${id} .side{width:196px;border-right:1px solid #2f2f2f;padding:8px 6px;flex:none}
#${id} .nav{height:30px;display:flex;align-items:center;gap:9px;padding:0 10px 0 16px;border-radius:4px}
#${id} .nav.on{background:#373737}
#${id} .hr{height:1px;background:#333;margin:6px 8px}
#${id} .list{flex:1;min-width:0;background:#191919;padding:0 10px}
#${id} .head{height:28px;color:#cfcfcf;padding:0 8px}
#${id} .row{height:28px;padding:0 8px;border-radius:3px;color:#c4c4c4}
#${id} .row .nm{display:flex;align-items:center;gap:8px;color:#fff;min-width:0;white-space:nowrap}
#${id} .row.sel{background:#1f4a66;box-shadow:inset 0 0 0 1px #3f7ea5}
#${id} .foot{height:92px;border-top:1px solid #2f2f2f;padding:12px 16px 0;flex:none}
#${id} .btn{width:92px;height:28px;border-radius:4px;display:flex;align-items:center;justify-content:center;background:#333;border:1px solid #434343}
#${id} .btn.go{background:#4cc2ff;border-color:#4cc2ff;color:#000}
#${id} .btn.go.down{background:#42a7dc}
</style>
<div class="win">
  <div class="bar">${folderIcon}<span>Open</span><span style="flex:1"></span><span style="width:46px;height:32px;display:flex;align-items:center;justify-content:center">${svg(10, line('M1 1l8 8M9 1 1 9', '#fff', 1), 10)}</span></div>
  <div class="addr">
    <span class="ib">${svg(16, line('M13 8H3M7 4 3 8l4 4'))}</span><span class="ib">${svg(16, line('M3 8h10M9 4l4 4-4 4', '#6d6d6d'))}</span><span class="ib">${svg(16, line('M8 13V3M4 7l4-4 4 4'))}</span>
    <span class="box" style="flex:1;min-width:0">${folderIcon}${chev}${folder.map((f) => `<span>${esc(f)}</span>`).join(chev)}<span style="flex:1"></span>${down}</span>
    <span class="ib">${svg(16, line('M13 8a5 5 0 1 1-1.6-3.7M13 2.6v2.6h-2.6'))}</span>
    <span class="box" style="width:226px;color:#a8a8a8"><span style="flex:1;overflow:hidden;text-overflow:ellipsis">Search ${esc(here)}</span>${svg(14, `<circle cx="7" cy="7" r="4.2" stroke="#d6d6d6" stroke-width="1.1"/>${line('m10.2 10.2 3.3 3.3')}`)}</span>
  </div>
  <div class="cmd"><span style="display:flex;align-items:center;gap:6px">Organize ${down}</span><span>New folder</span><span style="flex:1"></span>${svg(16, line('M2 4h12M2 8h12M2 12h12'))}${svg(16, '<rect x="2" y="3" width="12" height="10" rx="1.2" stroke="#d6d6d6"/><path d="M10 3v10" stroke="#d6d6d6"/>')}${svg(16, `<circle cx="8" cy="8" r="6" stroke="#4cc2ff"/>${line('M6.3 6.3a1.8 1.8 0 1 1 2.5 1.7c-.5.2-.8.5-.8 1.1M8 11.2v.1', '#4cc2ff')}`)}</div>
  <div class="body">
    <div class="side">${nav('Home', homeIcon)}${nav('Gallery', galleryIcon)}<div class="hr"></div>${nav('Desktop', deskIcon)}${nav('Downloads', downIcon)}${nav('Documents', docIcon)}${nav('Pictures', imageIcon, here === 'Pictures')}${here === 'Pictures' ? '' : nav(here, folderIcon, true)}<div class="hr"></div>${nav('This PC', pcIcon)}</div>
    <div class="list"><div class="head" style="${cols}"><span>Name</span><span>Date modified</span><span>Type</span><span style="text-align:right">Size</span></div>${rows}</div>
  </div>
  <div class="foot">
    <div style="display:flex;align-items:center;gap:10px"><span style="width:104px;text-align:right">File name:</span><span class="box" style="flex:1;height:28px"><span id="${id}-name" style="flex:1"></span>${down}</span><span class="box" style="width:194px;height:28px"><span style="flex:1">${esc(filter)}</span>${down}</span></div>
    <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:11px"><span class="btn go" id="${id}-open">Open</span><span class="btn">Cancel</span></div>
  </div>
</div>`;
}

export async function openFileDialog(page: Page, opts: FileDialogOptions): Promise<void> {
  await page.evaluate(
    ({ id, html, names }) => {
      document.getElementById(id)?.remove();
      const el = document.createElement('div');
      el.id = id;
      // The layer takes every click: with a file window open, nothing behind it reacts.
      el.style.cssText = 'position:fixed!important;inset:0!important;z-index:2147483646!important;background:transparent!important;cursor:none;';
      el.innerHTML = html;
      // Inline callbacks only (`__name`, see dialogHtml).
      for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click']) {
        el.addEventListener(t, (e) => {
          e.stopPropagation();
          // Keeps the composer's focus, as an OS window does. Not on pointerdown: that cancels the mousedown.
          if (t === 'mousedown') e.preventDefault();
        });
      }
      // Selecting works as in Windows: the row lights up and its name fills the box, on the real click.
      el.querySelectorAll<HTMLElement>('.row').forEach((row) =>
        row.addEventListener('mousedown', () => {
          el.querySelectorAll('.row').forEach((r) => r.classList.remove('sel'));
          row.classList.add('sel');
          el.querySelector(`#${id}-name`)!.textContent = names[Number(row.dataset.i)];
        }),
      );
      const go = el.querySelector(`#${id}-open`)!;
      go.addEventListener('mousedown', () => go.classList.add('down'));

      document.documentElement.appendChild(el);
      const cursor = document.getElementById('playwright-virtual-mouse');
      if (cursor) document.documentElement.appendChild(cursor); // the hand stays on top of the window
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const win = el.querySelector<HTMLElement>('.win')!;
          win.style.opacity = '1';
          win.style.transform = 'translate(-50%,-50%) scale(1)';
        }),
      );
    },
    { id: DIALOG_ID, html: dialogHtml(DIALOG_ID, opts), names: opts.files.map((f) => f.name) },
  );
  await sleep(between(500, 800));
}

/** Clicks the file's row, then Open. Throws when the row did not light up. */
export async function pickFileInDialog(page: Page, name: string): Promise<void> {
  const row = page.locator(`#${DIALOG_ID} .row`).filter({ has: page.getByText(name, { exact: true }) }).first();
  const rowBox = await row.boundingBox();
  if (!rowBox) throw new Error(`"${name}" is not listed in the Open window.`);
  await humanGlide(page, rowBox.x + between(60, 170), rowBox.y + rowBox.height / 2, 22);
  await humanClick(page);
  await sleep(between(350, 600));
  const picked = (await page.locator(`#${DIALOG_ID}-name`).textContent()) ?? '';
  if (picked !== name) throw new Error(`Clicking "${name}" in the Open window did not select it.`);
  const open = await page.locator(`#${DIALOG_ID}-open`).boundingBox();
  if (!open) throw new Error('The Open window has no Open button on screen.');
  await humanGlide(page, open.x + open.width / 2 + between(-14, 14), open.y + open.height / 2, 22);
  await humanClick(page);
}

export async function closeFileDialog(page: Page): Promise<void> {
  await page
    .evaluate((id) => {
      const el = document.getElementById(id);
      const win = el?.querySelector<HTMLElement>('.win');
      if (!el || !win) return;
      win.style.opacity = '0';
      win.style.transform = 'translate(-50%,-50%) scale(.98)';
      setTimeout(() => el.remove(), 160);
    }, DIALOG_ID)
    .catch(() => {});
  await sleep(180);
}
