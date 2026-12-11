import { type Page } from 'playwright';
import { PROJECT } from '../../config/project.config';
import { isLookB } from '../look';

/**
 * Look B on React Native (owner, 2026-12-11): the Android emulator as its own desktop window. Opt-in per
 * repo: `demoWindow: 'android-emulator'` in config/project.config.ts; every other repo and every
 * take without look B opens the demo in the browser as before.
 *
 * VS Code (the simulated IDE) stays on screen; a click on the emulator's taskbar tile opens the window
 * over it: dark title bar, the live device screen (the mirror's /frame, same origin as the IDE page)
 * and the emulator's white toolbar. `#screen` keeps the mirror page's contract (data-live, the whole
 * device screen fills its box), so the selectors, taps and cursor mapping stay as they are.
 */
export function emulatorDemo(): boolean {
  return isLookB() && (PROJECT as { demoWindow?: string }).demoWindow === 'android-emulator';
}

const HOST = '__autorecord_emulator';
const TITLE = 'Android Emulator - Small_Phone:5554';

/** Window geometry at 1920x1080, taskbar from y 1032. Left of x 60 stays free (the recording badge sits there). */
const LEFT = 84;
const TOP = 50;
const TITLE_H = 40;
const SCREEN_H = 884;
const TOOL_W = 66;
const TOOL_H = 632;

/** The taskbar icon: a white disc with the green-and-blue phone. Own drawing. */
export const EMULATOR_ICON =
  '<svg width="30" height="30" viewBox="0 0 30 30"><defs><linearGradient id="arEmG" x1="0" x2="1"><stop offset="0" stop-color="#27b9a4"/><stop offset=".45" stop-color="#3fd07c"/><stop offset="1" stop-color="#58d873"/></linearGradient></defs>' +
  '<circle cx="15" cy="15" r="14.6" fill="#fff"/><rect x="9.8" y="6.4" width="10.8" height="17.4" rx="1.1" fill="#eef6ff" stroke="#5a83d8" stroke-width="1.5"/>' +
  '<path d="M10.5 9.1c3.5.4 5.9 2.8 5.9 6s-2.400 5.600-5.900 6z" fill="url(#arEmG)"/></svg>';

const INK = '#647f8c';
/** The toolbar's icons, top to bottom, on a 28 px grid. */
const TOOLS = [
  '<path d="M9.300 6.200a9.600 9.600 0 1 0 9.400 0M14 3.400v10"/>', // power
  '<path d="M3 10.500h4.200L14 5v18l-6.800-5.500H3z"/><path d="M17 10.200a5 5 0 0 1 0 7.600M19.500 5.800a10.500 10.500 0 0 1 0 16.400"/>', // volume up
  '<path d="M3 10.500h4.200L14 5v18l-6.800-5.500H3z"/><path d="M17 8.600a7.200 7.200 0 0 1 0 10.800"/>', // volume down
  '<path d="M4.500 7.500h4l2-3h7l2 3h4a2 2 0 0 1 2 2v12.500a2 2 0 0 1-2 2h-19a2 2 0 0 1-2-2V9.500a2 2 0 0 1 2-2z"/><circle cx="14" cy="15.300" r="5"/><path d="M22 11.300h.1"/>', // camera
  '<circle cx="11.500" cy="11.500" r="9"/><path d="m18 18 7 7M11.500 7.500v8M7.500 11.500h8"/>', // zoom
  '<rect x="2.500" y="3.500" width="13" height="21" rx="1.500"/><path d="M8 7.500h2M18 24c7-1.500 10-13 2.500-19.500M19.800 9.500l-.2-6 5.800.8"/>', // rotate left
  '<rect x="12.500" y="3.500" width="13" height="21" rx="1.500"/><path d="M18 7.500h2M10 24C3 22.500 0 11 7.500 4.500M8.200 9.500l.2-6-5.800.8"/>', // rotate right
  '<path d="M20.500 7.300v13.400a.9.900 0 0 1-1.400.800L8 14.800a1 1 0 0 1 0-1.600l11.100-6.700a.9.900 0 0 1 1.400.800z"/>', // back
  '<circle cx="14" cy="14" r="9"/>', // home
  '<rect x="6.700" y="6.700" width="14.600" height="14.600" rx="1.600"/>', // overview
  `<g fill="${INK}" stroke="none"><circle cx="6.500" cy="14" r="2.600"/><circle cx="14" cy="14" r="2.600"/><circle cx="21.500" cy="14" r="2.600"/></g>`, // more
];

const CSS = `
#${HOST}{position:fixed;left:${LEFT}px;top:${TOP}px;z-index:2147483000;visibility:hidden;font-family:"Segoe UI","AR Selawik",system-ui,sans-serif;user-select:none;-webkit-user-select:none;cursor:default}
#${HOST} *{box-sizing:border-box;margin:0}
#${HOST} .win{position:relative;width:${SCREEN_H / 2}px;transform-origin:50% 100%}
#${HOST} .shade{position:absolute;inset:0;border-radius:9px;box-shadow:0 0 0 1px #3d3e3f,0 14px 34px rgba(0,0,0,.5)}
#${HOST} .bar{position:relative;height:${TITLE_H}px;background:#202121;border-radius:9px 9px 0 0;padding:0 0 1px 10px;display:flex;align-items:center;color:#fff;font-size:15.500px;line-height:1;white-space:nowrap}
#${HOST} .dev{position:relative;z-index:1;height:${SCREEN_H}px;background:#000;border-radius:0 0 9px 9px;overflow:hidden}
#${HOST} #screen{display:block;width:100%;height:100%;object-fit:fill;-webkit-user-drag:none}
#${HOST} .tools{position:absolute;left:calc(100% + 2px);top:${TITLE_H + 2}px;width:${TOOL_W}px;height:${TOOL_H}px;background:#f0f0f0;box-shadow:0 8px 22px rgba(0,0,0,.35)}
#${HOST} .tools svg{position:absolute;fill:none;stroke:${INK};stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;overflow:visible}
#${HOST}.open{visibility:visible}
#${HOST}.open .win{animation:__arEmuOpen .2s cubic-bezier(.16,1,.3,1) both}
@keyframes __arEmuOpen{from{opacity:0;transform:translateY(14px) scale(.95)}to{opacity:1;transform:none}}`;

function windowHtml(): string {
  const tools = TOOLS.map(
    (t, i) => `<svg style="left:19px;top:${35 + i * 55}px" width="28" height="28" viewBox="0 0 28 28">${t}</svg>`,
  ).join('');
  const head =
    '<svg style="left:14px;top:9px" width="10" height="10" viewBox="0 0 10 10"><path d="M1 5.500h8"/></svg>' +
    '<svg style="left:40px;top:9px" width="10" height="10" viewBox="0 0 10 10"><path d="m1 1 8 8M9 1 1 9"/></svg>';
  return (
    `<style>${CSS}</style><div class="win"><div class="shade"></div><div class="bar">${TITLE}</div>` +
    `<div class="dev"><img id="screen" alt="" draggable="false"></div><div class="tools">${head}${tools}</div></div>`
  );
}

/**
 * Puts the (still hidden) window on the IDE page and starts polling the device, so it already shows the
 * live screen when it opens. Returns whether a first frame came in.
 */
export async function prepareEmulatorWindow(page: Page, timeoutMs = 15_000): Promise<boolean> {
  await page.evaluate(`(function () {
    if (document.getElementById('${HOST}')) return;
    var host = document.createElement('div');
    host.id = '${HOST}';
    host.innerHTML = ${JSON.stringify(windowHtml())};
    ['mousedown', 'mouseup', 'click', 'dblclick', 'wheel'].forEach(function (t) {
      host.addEventListener(t, function (e) { e.stopPropagation(); e.preventDefault(); }, { passive: false });
    });
    document.body.appendChild(host);
    var img = host.querySelector('#screen'), busy = false, sized = false;
    var tick = async function () {
      if (busy) return;
      busy = true;
      try {
        var r = await fetch('/frame?ts=' + Date.now(), { cache: 'no-store' });
        if (r.status === 200) {
          var url = URL.createObjectURL(await r.blob());
          var next = new Image();
          next.onload = function () {
            if (!sized) {
              sized = true; // the first frame is a full still: later ones are rounded to the encoder's grid
              host.querySelector('.win').style.width = Math.round(${SCREEN_H} * next.naturalWidth / next.naturalHeight) + 'px';
            }
            var old = img.src;
            img.src = url;
            if (old.indexOf('blob:') === 0) URL.revokeObjectURL(old);
            img.dataset.w = next.naturalWidth;
            img.dataset.h = next.naturalHeight;
            img.dataset.live = '1';
          };
          next.src = url;
        }
      } catch (e) {}
      busy = false;
    };
    setInterval(tick, 100);
    tick();
  })()`).catch(() => {});
  return page
    .waitForSelector('#screen[data-live="1"]', { state: 'attached', timeout: timeoutMs })
    .then(() => true)
    .catch(() => false);
}

/** Opens the prepared window (call it on the taskbar click). */
export async function showEmulatorWindow(page: Page): Promise<void> {
  await page.evaluate(`document.getElementById('${HOST}')?.classList.add('open')`);
}
