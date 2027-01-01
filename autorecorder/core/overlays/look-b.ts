import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type BrowserContext, type Page } from 'playwright';
import { DOCS_HOST, FRAME_HEIGHT, isLookB } from '../look';
import { logAction } from '../timeline';
import { humanClick, humanGlide, sleep } from './cursor';
import { between } from './human';
import { EMULATOR_ICON, emulatorDemo } from './emulator-window';
import { FRAME_HOST_ID, FRAME_TAB_IDS, frameBuilderJs } from './browser-frame';

/**
 * Look B (core/look.ts), the desktop style of a take: a second context init script, added only for a
 * look-B take (the default overlay script in taskbar.ts is untouched). On every navigation it
 *  - restyles the taskbar (same element and tile ids, so clickTaskbarApp / TASKBAR_APPS still work)
 *    and the drawn cursor (a little smaller, lighter shadow; same hotspot);
 *  - on browser pages (doc, demo, dead link: anything not served at /__autorecord*), draws the
 *    window frame (overlays/browser-frame.ts, FRAME_HEIGHT px) over the top and lays the page out in
 *    the band below it: `body { zoom; transform }` from an adopted stylesheet (not in the DOM, so React
 *    never sees it). The zoom (band height / 1080, ~82%) keeps a `100vh` app whole between
 *    the frame and the taskbar; the transform puts it under the frame. Coordinates stay viewport
 *    true (getBoundingClientRect, elementFromPoint and the mouse agree), so no caller changes maths.
 *    The root scrollbar is hidden there (a viewport scrollbar paints over fixed elements, so it ran
 *    through the frame); the page still scrolls as before.
 *    The docs site gets its own, larger zoom (DOCS_ZOOM) in the same band; the app under test keeps ~82%.
 *    Known cost: the app under test is shown at ~82% and its fixed elements are positioned inside
 *    <body>; a library that mixes zoomed and unzoomed coordinates could misplace a popover.
 *    Three of those distortions are undone (2026-12-11, agent-spec webmcp filmed blank): a short
 *    <body> gets the band's height, a side margin on <body> (CopilotSidebar's) becomes padding, so
 *    fixed elements keep the window's edges, and CopilotSidebar measures itself in unzoomed px (it
 *    feeds its measured width back to itself: under the zoom it shrank to 1 px).
 * The IDE and terminal windows get neither the frame nor the zoom.
 */

const HERE = dirname(fileURLToPath(import.meta.url));

/** Page band under the frame and above the taskbar (of the 1080 px viewport). */
const BAND = 1080 - FRAME_HEIGHT - 48;
const ZOOM = BAND / 1080;
/** The docs site is laid out at this zoom instead, as with the browser's own zoom: its text is read on the clip. */
const DOCS_ZOOM = 1.1;

const CONDITIONS = ['Partly sunny', 'Mostly cloudy', 'Sunny', 'Cloudy', 'Light rain', 'Haze', 'Mostly sunny'];
/** Profile chip in the frame, as on the owner's desktop (a constant). */
const PROFILE = { letter: 'M', color: '#00569f', label: 'Work' };

/** FNV-1a of a calendar date, for the per-day weather. */
function dayHash(day: string): number {
  let x = 2166136261;
  for (const ch of `weather|${day}`) {
    x ^= ch.charCodeAt(0);
    x = Math.imul(x, 16777619);
  }
  return x >>> 0;
}

/** A vendored icon (core/assets/icons, sources and licences in LICENSES.txt there) at `size` px. */
function icon(name: string, size = 28): string {
  try {
    const svg = readFileSync(join(HERE, '..', 'assets', 'icons', `${name}.svg`), 'utf8').replace(/<\?xml[^>]*\?>/, '').trim();
    return svg.replace(/^<svg\b/, `<svg width="${size}" height="${size}"`);
  } catch {
    return '';
  }
}

function assetDataUrl(file: string, mime: string): string {
  try {
    return `data:${mime};base64,${readFileSync(join(HERE, '..', 'assets', 'icons', file)).toString('base64')}`;
  } catch {
    return '';
  }
}

/**
 * The demo tab's icon: a Next app gets create-next-app's triangle (owner, 2026-12-10), a Vue or
 * Angular app the favicon it serves; '' if it has none (Chrome's globe then).
 */
function appFavicon(): string {
  const root = join(HERE, '..', '..', '..');
  if (['frontend/app', 'frontend/src/app'].some((d) => existsSync(join(root, d, 'layout.tsx')))) {
    return assetDataUrl('next-favicon.ico', 'image/x-icon');
  }
  for (const f of ['frontend/public/favicon.ico', 'my-copilot-app/public/favicon.ico']) {
    try {
      return `data:image/x-icon;base64,${readFileSync(join(root, f)).toString('base64')}`;
    } catch {}
  }
  return '';
}

function fontB64(file: string): string {
  try {
    return readFileSync(join(HERE, '..', 'assets', file)).toString('base64');
  } catch {
    return '';
  }
}

/* Tray / weather / search glyphs: simple outlines drawn for this recorder. App icons: core/assets/icons. */
const I = {
  search:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#e8e8e8" stroke-width="2.2" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.6-4.6"/></svg>',
  up: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#e0e0e0" stroke-width="2.4" stroke-linecap="round"><path d="m6 15 6-6 6 6"/></svg>',
  mic: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f0f0f0" stroke-width="1.9" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>',
  wifi: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f0f0f0" stroke-width="2" stroke-linecap="round"><path d="M5 12.55a11 11 0 0 1 14.08 0M1.42 9a16 16 0 0 1 21.16 0M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01"/></svg>',
  vol: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f0f0f0" stroke-width="2" stroke-linecap="round"><path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>',
  bat: '<svg width="20" height="16" viewBox="0 0 28 20" fill="none" stroke="#f0f0f0" stroke-width="1.6"><rect x="2" y="4" width="21" height="12" rx="2.5"/><path d="M25.5 8.5v3" stroke-linecap="round"/><rect x="4.2" y="6.2" width="13" height="7.6" rx="1" fill="#f0f0f0" stroke="none"/></svg>',
  bell: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#e8e8e8" stroke-width="1.9" stroke-linecap="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
  sun: '<svg width="26" height="26" viewBox="0 0 26 26"><circle cx="10" cy="10" r="5" fill="#f7b731"/><path d="M8.5 21h11a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.5 1.5A3.3 3.3 0 0 0 8.5 21z" fill="#dfe6ee"/></svg>',
  rain: '<svg width="26" height="26" viewBox="0 0 26 26"><path d="M7.5 16h12a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.5 1.5A3.3 3.3 0 0 0 7.5 16z" fill="#c9d3de"/><path d="M10 19l-1 3M14 19l-1 3M18 19l-1 3" stroke="#5aa7f0" stroke-width="1.6" stroke-linecap="round"/></svg>',
  cloud: '<svg width="26" height="26" viewBox="0 0 26 26"><path d="M7 19h13a4.5 4.5 0 0 0 0-9 6 6 0 0 0-11.5 1.6A3.7 3.7 0 0 0 7 19z" fill="#d5dce4"/></svg>',
  clear: '<svg width="26" height="26" viewBox="0 0 26 26"><circle cx="13" cy="13" r="5.5" fill="#f7b731"/><path d="M13 3.5v2.5M13 20v2.5M3.5 13H6M20 13h2.5M6.3 6.3l1.8 1.8M17.9 17.9l1.8 1.8M6.3 19.7l1.8-1.8M17.9 8.1l1.8-1.8" stroke="#f7c948" stroke-width="1.7" stroke-linecap="round"/></svg>',
};

/** The drawn cursor, look B: ~15% smaller around the same hotspot (4,2), lighter shadow. */
const CURSOR_SVG =
  '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" style="filter:drop-shadow(0 1px 0.6px rgba(0,0,0,0.16));"><g transform="translate(4 2) scale(.85) translate(-4 -2)"><path d="M4 2 L4 19.1 L8.4 15.1 L11.2 21.2 L14 19.9 L11.3 14.1 L17.2 14.1 Z" fill="#ffffff" stroke="#2b2b2b" stroke-width="1.05" stroke-linejoin="round"/></g></svg>';

interface TaskbarB {
  temp: number;
  condition: string;
}

function taskbarHtml(w: TaskbarB): string {
  const ind = (id: string, run = false): string =>
    id
      ? `<div id="${id}" style="position:absolute;bottom:2px;width:6px;height:3px;background:rgba(255,255,255,0.45);border-radius:2px;transition:width .2s ease,background .2s ease;"></div>`
      : run
        ? '<div style="position:absolute;bottom:2px;width:6px;height:3px;background:rgba(255,255,255,0.45);border-radius:2px;"></div>'
        : '';
  const tile = (id: string, icon: string, indId = '', run = false): string =>
    `<div ${id ? `id="${id}" ` : ''}style="width:44px;height:44px;display:flex;align-items:center;justify-content:center;position:relative;border-radius:6px;">${icon}${ind(indId, run)}</div>`;
  const wIcon = /rain/i.test(w.condition) ? I.rain : /cloud|haze/i.test(w.condition) ? I.cloud : /^sunny/i.test(w.condition) ? I.clear : I.sun;
  return [
    `<div style="display:flex;align-items:center;gap:8px;padding:0 10px;height:40px;">${wIcon}<div style="display:flex;flex-direction:column;line-height:1.2;"><span style="font-size:12px;color:#f3f3f3;">${w.temp}°C</span><span style="font-size:12px;color:#b9b9b9;">${w.condition}</span></div></div>`,
    '<div id="win11-taskbar-center-icons" style="display:flex;align-items:center;gap:2px;position:absolute;left:50%;transform:translateX(-50%);">',
    tile('win11-taskbar-start', icon('windows11', 24)),
    `<div style="width:220px;height:34px;margin:0 8px 0 4px;border-radius:17px;background:#2b2b2b;border:1px solid #3a3a3a;box-sizing:border-box;display:flex;align-items:center;gap:10px;padding:0 14px;color:#cfcfcf;font-size:14px;">${I.search}<span>Search</span></div>`,
    tile('', icon('vlc')),
    tile('win11-taskbar-vscode', icon('vscode', 28), 'win11-vscode-indicator'),
    tile('win11-taskbar-chrome', icon('chrome', 28), 'win11-chrome-indicator'),
    tile('win11-taskbar-explorer', icon('explorer', 30), '', true),
    tile('win11-taskbar-terminal', icon('terminal', 27), 'win11-terminal-indicator'),
    tile('', icon('edge', 27)),
    ...(emulatorDemo() ? [tile('win11-taskbar-emulator', EMULATOR_ICON, 'win11-emulator-indicator')] : []),
    '</div>',
    '<div style="display:flex;align-items:center;gap:2px;font-size:12px;color:#f3f3f3;height:40px;">',
    `<div style="width:26px;height:40px;display:flex;align-items:center;justify-content:center;">${I.up}</div>`,
    `<div style="display:flex;align-items:center;gap:13px;padding:0 9px;height:40px;">${I.mic}${I.wifi}${I.vol}${I.bat}</div>`,
    '<div style="display:flex;flex-direction:column;align-items:flex-end;line-height:1.25;padding:0 6px 0 4px;">',
    '<span id="ar-b-time" style="font-size:12px;color:#f3f3f3;"></span><span id="ar-b-date" style="font-size:12px;color:#f3f3f3;"></span></div>',
    `<div style="width:32px;height:40px;display:flex;align-items:center;justify-content:center;">${I.bell}</div>`,
    '</div>',
  ].join('');
}

/** The look-B init script for one take. */
export function lookBInitScript(opts: { demoOrigin: string; docOnly?: boolean }): string {
  // One desk for every clip of a day (owner, 2026-12-10): the weather follows the local (UTC+5) date,
  // the profile circle is a constant.
  const day = new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10);
  const h = dayHash(day);
  const w: TaskbarB = { condition: CONDITIONS[h % CONDITIONS.length], temp: 9 + ((h >>> 8) % 16) };
  const frame = frameBuilderJs({
    demoOrigin: opts.demoOrigin,
    docOnly: opts.docOnly,
    favicon: assetDataUrl('copilotkit-favicon.png', 'image/png'),
    demoFavicon: appFavicon(),
    profile: PROFILE,
  });
  const r400 = fontB64('Selawik-Regular.woff2');
  const r600 = fontB64('Selawik-Semibold.woff2');
  const barCss =
    'position:fixed!important;bottom:0!important;left:0!important;width:100vw!important;height:48px!important;background:#1f1f1f!important;border-top:1px solid #2a2a2a!important;box-shadow:none!important;z-index:2147483645!important;display:flex!important;align-items:center!important;justify-content:space-between!important;padding:0 4px 0 6px!important;box-sizing:border-box!important;font-family:"AR Selawik","Segoe UI Variable Small","Segoe UI",system-ui,sans-serif!important;user-select:none!important;pointer-events:auto!important;';
  return `(function () {
    try {
      if (window.top !== window) return;
      if (!window.__arLookBFonts && window.FontFace && document.fonts) {
        window.__arLookBFonts = true;
        try {
          ${r400 ? `document.fonts.add(new FontFace('AR Selawik', 'url(data:font/woff2;base64,${r400})', { weight: '400' }));` : ''}
          ${r600 ? `document.fonts.add(new FontFace('AR Selawik', 'url(data:font/woff2;base64,${r600})', { weight: '600' }));` : ''}
        } catch (e) {}
      }
      ${frame}
      var path = location.pathname || '';
      var browserPage = /^https?:$/.test(location.protocol) && path.indexOf('/__autorecord') !== 0;
      window.__arTopInset = browserPage ? ${FRAME_HEIGHT} : 0;
      var app = path.indexOf('/__autorecord_ide__') === 0 ? 'vscode' : path.indexOf('/__autorecord_terminal__') === 0 ? 'terminal' : 'chrome';
      if (document.adoptedStyleSheets !== undefined && window.CSSStyleSheet) {
        try {
          // The taskbar's running / active app pills, as on the owner's desktop (accent colour); the
          // default painter (taskbar.ts) still sets them inline, these rules only restyle them.
          var tb = new CSSStyleSheet();
          tb.replaceSync('#win11-taskbar-overlay [id$="-indicator"]{height:3px!important;bottom:2px!important;border-radius:2px!important}#win11-taskbar-overlay [id$="-indicator"][style*="width: 16px"]{background:#f38064!important}#win11-taskbar-overlay [id$="-indicator"][style*="width: 6px"]{background:#9a9a9a!important}#win11-taskbar-center-icons > div[style*="rgba(255, 255, 255, 0.06)"]{background-color:#2e2e2e!important}');
          document.adoptedStyleSheets = document.adoptedStyleSheets.concat([tb]);
        } catch (e) {}
      }
      var fitBody = function () {};
      var fitted = {};
      var fittedBody = null;
      if (browserPage && document.adoptedStyleSheets !== undefined && window.CSSStyleSheet) {
        try {
          var sh = new CSSStyleSheet();
          var docs = location.hostname === '${DOCS_HOST}';
          var css = function (z) { return 'body{zoom:' + z.toFixed(5) + '!important;transform:translateY(' + (${FRAME_HEIGHT} / z).toFixed(3) + 'px)!important;transform-origin:0 0!important}html{scrollbar-width:none!important}'; };
          // The docs lay themselves out over 100dvh, which only fills the band at the ${ZOOM.toFixed(2)} zoom: they get the
          // band's height in zoomed px instead, so their inner scroller still ends above the taskbar.
          var bandPx = '${(BAND / DOCS_ZOOM).toFixed(3)}px';
          sh.replaceSync(':where(body){min-height:100vh}' + (docs
            ? css(${DOCS_ZOOM}) + 'body{min-height:' + bandPx + '!important}[class*="--fd-layout-height"],#fd-spacious-layout{--fd-layout-height:' + bandPx + '!important}'
            : css(${ZOOM.toFixed(5)})));
          document.adoptedStyleSheets = document.adoptedStyleSheets.concat([sh]);
          var minRule = sh.cssRules[0].style;
          var bodyRule = sh.cssRules[1].style;
          fitBody = function () {
            var b = document.body;
            if (!b) return;
            // Leave the height alone where more of it would show: a flex / grid body stretches its children,
            // a body background over <html>'s own would be painted further down.
            var clear = function (e) { return /^rgba\\(.*, 0\\)$/.test(getComputedStyle(e).backgroundColor); };
            var min = /^(block|flow-root)$/.test(getComputedStyle(b).display) && (clear(b) || clear(document.documentElement)) ? '100vh' : '';
            if (minRule.minHeight !== min) minRule.minHeight = min;
            ['Start', 'End'].forEach(function (side) {
              var m = b.style['marginInline' + side];
              if (m === (fitted[side] || '')) return;
              fitted[side] = m;
              var prop = '-inline-' + side.toLowerCase();
              bodyRule.removeProperty('padding' + prop);
              if (!m) return bodyRule.removeProperty('margin' + prop);
              bodyRule.setProperty('margin' + prop, '0px', 'important');
              bodyRule.setProperty('padding' + prop, 'calc(' + getComputedStyle(b)['paddingInline' + side] + ' + ' + m + ')', 'important');
            });
            if (b !== fittedBody && window.MutationObserver) {
              fittedBody = b;
              new MutationObserver(function () { fitBody(); }).observe(b, { attributes: true, attributeFilter: ['style', 'class'] });
            }
          };
          var rectOf = Element.prototype.getBoundingClientRect;
          Element.prototype.getBoundingClientRect = function () {
            var r = rectOf.call(this);
            if (!this.hasAttribute('data-copilot-sidebar')) return r;
            return new DOMRect(r.x, r.y, r.width / (this.currentCSSZoom || ${ZOOM.toFixed(5)}), r.height);
          };
        } catch (e) {}
      }
      // The docs site scrolls an inner box. An "On this page" jump also scrolls the window (or a clipped
      // wrapper) by the frame's and taskbar's heights, which pulled the page up and left an empty strip
      // above the taskbar (doc-only trial, 2026-12-11): put those back; the inner box keeps its scroll.
      if (location.hostname === '${DOCS_HOST}') {
        document.addEventListener('scroll', function (e) {
          var t = e.target === document ? document.scrollingElement : e.target;
          if (!t || !(t.scrollTop > 0)) return;
          var root = t === document.documentElement || t === document.body;
          if (root || /hidden|clip/.test(getComputedStyle(t).overflowY)) t.scrollTop = 0;
        }, true);
      }
      var pad2 = function (n) { return (n < 10 ? '0' : '') + n; };
      var tick = function () {
        // Local desk time: a fixed +5 h from UTC, applied here only (the page's own Date is untouched).
        var d = new Date(Date.now() + 5 * 3600 * 1000);
        var hh = d.getUTCHours();
        var te = document.getElementById('ar-b-time');
        var de = document.getElementById('ar-b-date');
        if (te) te.textContent = ((hh % 12) || 12) + ':' + pad2(d.getUTCMinutes()) + ' ' + (hh < 12 ? 'am' : 'pm');
        if (de) de.textContent = pad2(d.getUTCDate()) + '/' + pad2(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear();
      };
      var skin = function () {
        var bar = document.getElementById('win11-taskbar-overlay') || window.__autorecordBar;
        if (bar && bar.getAttribute('data-ar-look') !== 'b') {
          bar.setAttribute('data-ar-look', 'b');
          bar.style.cssText = ${JSON.stringify(barCss)};
          bar.innerHTML = ${JSON.stringify(taskbarHtml(w))};
          if (window.__arPaintActive) window.__arPaintActive(app);
          tick();
        }
        var c = document.getElementById('playwright-virtual-mouse') || window.__autorecordCursor;
        if (c && c.getAttribute('data-ar-look') !== 'b') {
          c.setAttribute('data-ar-look', 'b');
          c.innerHTML = ${JSON.stringify(CURSOR_SVG)};
        }
        if (browserPage) window.__arFrame(true);
        fitBody();
      };
      window.__arLookBSkin = skin;
      document.addEventListener('DOMContentLoaded', skin);
      setInterval(function () { skin(); tick(); if (browserPage && window.__arFramePaint) window.__arFramePaint(); }, 500);
      // Re-skin / re-attach as soon as anything (the default overlay script, a React render) changes
      // <html>'s children. <html> may not exist yet when this runs: watch the document until it does.
      var watched = null;
      var watch = function () {
        var root = document.documentElement;
        if (!root || root === watched || !window.MutationObserver) return;
        watched = root;
        new MutationObserver(function () { skin(); }).observe(root, { childList: true });
      };
      if (window.MutationObserver) new MutationObserver(function () { watch(); skin(); }).observe(document, { childList: true });
      watch();
      try { skin(); } catch (e) {}
    } catch (e) {}
  })();`;
}

const installed = new WeakSet<BrowserContext>();
let navSeq = 0;
const carry: { docTitle?: string; demoTitle?: string } = {};
let demoOrigin = '';

/** Engine (openStage): the look-B init script on a recording context, once. Resets the carried tab titles. */
export async function installLookB(context: BrowserContext, opts: { demoOrigin: string; docOnly?: boolean }): Promise<void> {
  if (!isLookB() || installed.has(context)) return;
  installed.add(context);
  carry.docTitle = undefined;
  carry.demoTitle = undefined;
  try {
    demoOrigin = new URL(opts.demoOrigin).origin;
  } catch {
    demoOrigin = opts.demoOrigin;
  }
  await context.addInitScript({ content: lookBInitScript({ demoOrigin, docOnly: opts.docOnly }) });
}

/**
 * Before a navigation (called from taskbar.ts carryCursorToNextPage): remembers the title of the page
 * being left (docs tab or demo tab) and hands both to the next document, so the background tab keeps
 * its title. No-op outside look B.
 */
export async function carryLookBState(page: Page): Promise<void> {
  if (!isLookB()) return;
  const cur = (await page
    .evaluate(() => ({ origin: location.origin, path: location.pathname, title: document.title }))
    .catch(() => null)) as { origin: string; path: string; title: string } | null;
  if (cur && /^https?:/.test(cur.origin) && !cur.path.startsWith('/__autorecord') && cur.title.trim()) {
    if (cur.origin === demoOrigin) carry.demoTitle = cur.title.trim();
    else carry.docTitle = cur.title.trim();
  }
  const seq = ++navSeq;
  await page
    .addInitScript({
      content: `(function(){var c=window.__arFrameCarry;if(c&&c.seq>${seq})return;window.__arFrameCarry=${JSON.stringify({ ...carry, seq })};})();`,
    })
    .catch(() => {});
}

/** Whether the page on screen shows the look-B frame (a browser page). */
export async function frameShown(page: Page): Promise<boolean> {
  if (!isLookB()) return false;
  return page.evaluate((id) => !!document.getElementById(id)?.shadowRoot, FRAME_HOST_ID).catch(() => false);
}

/**
 * Look B: the hand clicks a tab in the frame's strip (`demo` = "localhost:<port>", `docs` = the docs
 * tab), the tab lights up, then `navigate` loads it in the same page. Without a frame on screen (IDE,
 * terminal) it just navigates. Returns whether the tab was clicked.
 */
export async function clickFrameTab(page: Page, which: 'docs' | 'demo', navigate?: () => Promise<unknown>): Promise<boolean> {
  const box = isLookB()
    ? ((await page
        .evaluate(
          ([hostId, tabId]) => {
            const el = document.getElementById(hostId)?.shadowRoot?.getElementById(tabId);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: r.left, y: r.top, w: r.width, h: r.height };
          },
          [FRAME_HOST_ID, FRAME_TAB_IDS[which]] as const,
        )
        .catch(() => null)) as { x: number; y: number; w: number; h: number } | null)
    : null;
  if (box) {
    await humanGlide(page, box.x + box.w * (0.3 + between(0, 0.3)), box.y + box.h / 2 + between(-4, 4));
    await humanClick(page, { hoverMs: [60, 140], log: false });
    await page
      .evaluate((w) => {
        (window as any).__arFrameActive = w;
        (window as any).__arFramePaint?.(true);
      }, which)
      .catch(() => {});
    logAction('click', `frame-tab:${which}`);
    await sleep(between(60, 140));
  }
  if (navigate) await navigate();
  return !!box;
}
