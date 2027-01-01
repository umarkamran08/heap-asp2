import { DOCS_HOST, FRAME_HEIGHT } from '../look';

/**
 * Look B (core/look.ts): the browser window frame drawn over doc and demo pages, laid out like the
 * owner's own Chrome (owner, 2026-12-10): tab strip (50 px, rounded tab pills, the active tab on the
 * window colour), toolbar (omnibox, zoom / star, extension icons, playlist, profile chip, menu) and
 * bookmarks bar (apps grid, one CopilotKit bookmark, All Bookmarks) = FRAME_HEIGHT px, in a shadow
 * root on <html> so the page's own CSS never touches it.
 *
 * Tabs: the docs tab, the demo ("localhost:<port>") tab and one New Tab. The active tab is the docs
 * tab on any page that is not the demo origin, the demo tab on the demo origin; its title is the
 * page's own document.title, the URL its own location (host bright, path grey, no scheme). The
 * inactive tab's title comes from the previous page (carried by look-b.ts before each navigation).
 * A doc-only clip never opens the app, so it has no demo tab: the docs tab and one New Tab (owner,
 * 2026-12-21). Should such a take land on the demo origin after all, the tab is there again.
 *
 * Page JS only (a string): runs from the look-B init script on every navigation.
 */

/** Ids inside the frame's shadow root, for clicks from Node (look-b.ts clickFrameTab). */
export const FRAME_HOST_ID = 'ar-browser-frame';
export const FRAME_TAB_IDS = { docs: 'tab-docs', demo: 'tab-demo' } as const;

/** Colours sampled from the owner's window. */
const C = {
  bg: '#263238', // strip, toolbar, bookmarks bar
  pill: '#37474f', // inactive tabs, tab-search, Ask Gemini, new-tab button
  omni: '#394449', // omnibox, profile chip
  text: '#cccccc',
  bright: '#ffffff',
  path: '#b5b9bb',
  icon: '#e3e6e8',
  dim: '#87929a',
};

const stroke = (w = 1.8, c = C.icon): string =>
  `fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;

const ICON = {
  chevron: `<svg width="18" height="18" viewBox="0 0 20 20" ${stroke(2)}><path d="m5.5 8 4.5 4.5L14.5 8"/></svg>`,
  globe: `<svg width="18" height="18" viewBox="0 0 20 20" ${stroke(1.5, '#b9c2c8')}><circle cx="10" cy="10" r="7.6"/><path d="M2.4 10h15.2M10 2.4c2.6 2.6 2.6 12.6 0 15.2M10 2.4c-2.6 2.6-2.6 12.6 0 15.2"/></svg>`,
  // Chrome's own mark in one colour, as on a real New Tab.
  chrome: `<svg width="18" height="18" viewBox="0 0 18 18"><circle cx="9" cy="9" r="8.6" fill="${C.bright}"/><g stroke="${C.pill}" stroke-width="1.5" fill="none"><circle cx="9" cy="9" r="4.2"/><path d="M9 4.8h8.6"/><path d="M9 4.8h8.6" transform="rotate(120 9 9)"/><path d="M9 4.8h8.6" transform="rotate(240 9 9)"/></g></svg>`,
  close: `<svg width="16" height="16" viewBox="0 0 16 16" ${stroke(1.5, C.text)}><path d="m4 4 8 8M12 4l-8 8"/></svg>`,
  plus: `<svg width="18" height="18" viewBox="0 0 18 18" ${stroke(1.6, C.text)}><path d="M9 3.5v11M3.5 9h11"/></svg>`,
  min: `<svg width="14" height="14" viewBox="0 0 14 14"><path d="M1 7.5h12" stroke="${C.icon}" stroke-width="1.2"/></svg>`,
  max: `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="${C.icon}" stroke-width="1.2"><rect x="1" y="3.6" width="9.4" height="9.4" rx="2"/><path d="M4 3.6V2.6A1.6 1.6 0 0 1 5.6 1h5.8A1.6 1.6 0 0 1 13 2.6v5.8A1.6 1.6 0 0 1 11.4 10h-1"/></svg>`,
  x: `<svg width="14" height="14" viewBox="0 0 14 14"><path d="m1.5 1.5 11 11M12.5 1.5l-11 11" stroke="${C.icon}" stroke-width="1.2"/></svg>`,
  back: `<svg width="22" height="22" viewBox="0 0 22 22" ${stroke(2, C.dim)}><path d="M18 11H4.6M10.4 5 4.5 11l5.9 6"/></svg>`,
  fwd: `<svg width="22" height="22" viewBox="0 0 22 22" ${stroke(2, C.dim)}><path d="M4 11h13.4M11.6 5l5.9 6-5.9 6"/></svg>`,
  reload: `<svg width="22" height="22" viewBox="0 0 22 22" ${stroke(2)}><path d="M17.5 8.6A7 7 0 1 0 18 12.8"/><path d="M18.2 3.8v5h-5" fill="none"/></svg>`,
  tune: `<svg width="18" height="18" viewBox="0 0 18 18" ${stroke(1.6)}><path d="M3 5.5h6.2M13.4 5.5H15M3 12.5h1.6M8.8 12.5H15"/><circle cx="11.3" cy="5.5" r="2"/><circle cx="6.7" cy="12.5" r="2"/></svg>`,
  info: `<svg width="18" height="18" viewBox="0 0 18 18" ${stroke(1.6)}><circle cx="9" cy="9" r="6.8"/><path d="M9 8.2v4.2M9 5.6v.2"/></svg>`,
  zoomIn: `<svg width="21" height="21" viewBox="0 0 20 20" ${stroke(1.7)}><circle cx="8.2" cy="8.2" r="5.6"/><path d="m16.8 16.8-4.5-4.5M6 8.2h4.4M8.2 6v4.4"/></svg>`,
  zoom: `<svg width="21" height="21" viewBox="0 0 20 20" ${stroke(1.7)}><circle cx="8.2" cy="8.2" r="5.6"/><path d="m16.8 16.8-4.5-4.5M6 8.2h4.4"/></svg>`,
  star: `<svg width="21" height="21" viewBox="0 0 20 20" ${stroke(1.6)}><path d="m10 2.9 2.2 4.6 5 .7-3.7 3.4.9 5-4.4-2.4-4.4 2.4.9-5-3.7-3.4 5-.7z"/></svg>`,
  puzzle: `<svg width="22" height="22" viewBox="0 0 22 22" ${stroke(2)}><path d="M3 5h4.700a2.300 2.300 0 0 1 4.600 0H17v5a2.300 2.300 0 0 1 0 4.600V19H3v-4.600a2.300 2.300 0 0 0 0-4.600z"/></svg>`,
  ext: `<svg width="21" height="21" viewBox="0 0 22 22"><rect x=".5" y=".5" width="21" height="21" rx="4" fill="#0fa17e"/><path d="M11 3.4 17.6 7.2v7.6L11 18.6l-6.6-3.8V7.2z" fill="#fff"/><path d="M11 4.8 16.4 8v6L11 17.2 5.6 14V8z" fill="#e8262b"/><path d="M9.2 8.3v5.4l4.6-2.7z" fill="#fff"/></svg>`,
  queue: `<svg width="22" height="22" viewBox="0 0 20 20" ${stroke(1.6)}><path d="M2.5 4.8h9M2.5 8.8h9M2.5 12.8h5.5"/><path d="M14.6 13.2V4.4l3 1.2"/><circle cx="12.7" cy="14.2" r="2" fill="${C.icon}" stroke="none"/></svg>`,
  dots: `<svg width="20" height="20" viewBox="0 0 20 20" fill="${C.icon}"><circle cx="10" cy="4.2" r="1.7"/><circle cx="10" cy="10" r="1.7"/><circle cx="10" cy="15.8" r="1.7"/></svg>`,
  grid: `<svg width="20" height="20" viewBox="0 0 20 20" ${stroke(1.7)}><rect x="2" y="2" width="6" height="6" rx="1.3"/><rect x="12" y="2" width="6" height="6" rx="1.3"/><rect x="2" y="12" width="6" height="6" rx="1.3"/><rect x="12" y="12" width="6" height="6" rx="1.3"/></svg>`,
  folder: `<svg width="22" height="22" viewBox="0 0 22 22" ${stroke(1.6, C.text)}><path d="M2.5 5.5a1.5 1.5 0 0 1 1.5-1.5h4.2l2 2H18a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 18 18H4a1.5 1.5 0 0 1-1.5-1.5z"/></svg>`,
  gemini: `<span style="width:20px;height:20px;display:block;background:conic-gradient(from 0deg,#e8554e 0deg,#4a86f7 50deg,#3f85f5 150deg,#35a85a 185deg,#7fb53f 215deg,#f9bb06 262deg,#f39a2d 300deg,#e8554e 345deg);clip-path:path('M10 0C10.6 5.6 14.4 9.4 20 10C14.4 10.6 10.6 14.4 10 20C9.4 14.4 5.6 10.6 0 10C5.6 9.4 9.4 5.6 10 0z')"></span>`,
};

export interface FrameStatic {
  /** Demo origin, e.g. http://localhost:3040: pages on it are the demo tab. */
  demoOrigin: string;
  /** Doc-only clip: no demo tab in the strip. */
  docOnly?: boolean;
  /** Data URL of the docs site's favicon (tab and bookmark). */
  favicon: string;
  /** Data URL of the app's own favicon (demo tab); empty = Chrome's globe, as for a site without one. */
  demoFavicon: string;
  /** Profile chip: letter, circle colour, label. */
  profile: { letter: string; color: string; label: string };
}

/** Page JS that defines `window.__arFrame(on)` (build/repaint). `S` is fixed per take. */
export function frameBuilderJs(S: FrameStatic): string {
  const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const fav = S.favicon
    ? `<img src="${S.favicon}" width="18" height="18" style="display:block">`
    : ICON.globe;
  const css = [
    ':host{all:initial}',
    `.f{position:fixed;left:0;top:0;width:100vw;height:${FRAME_HEIGHT}px;background:${C.bg};font-family:"AR Selawik","Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;color:${C.text};user-select:none;-webkit-font-smoothing:antialiased;box-sizing:border-box;overflow:hidden}`,
    `.ts{position:absolute;left:8px;top:8px;width:34px;height:34px;border-radius:10px;background:${C.pill};display:flex;align-items:center;justify-content:center}`,
    '.tabs{position:absolute;left:57px;top:8px;height:34px;display:flex;gap:20px;align-items:center}',
    '.tab{position:relative;width:277px;height:34px;display:flex;align-items:center;gap:10px;padding:0 10px 0 14px;box-sizing:border-box;font-size:15px;border-radius:10px;background:#37474f;flex:none}',
    '.tab .t{flex:1;min-width:0;white-space:nowrap;overflow:hidden;-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 24px),transparent)}',
    '.tab .fv{width:18px;height:18px;display:flex;flex:none}',
    '.tab .cx{width:20px;height:20px;display:flex;align-items:center;justify-content:center;flex:none}',
    `.tab.on{background:transparent;color:${C.bright}}`,
    `.nt{width:34px;height:34px;border-radius:50%;background:${C.pill};display:flex;align-items:center;justify-content:center;flex:none;margin-left:-8px}`,
    `.gm{position:absolute;right:196px;top:8px;height:34px;border-radius:12px;background:${C.pill};padding:0 14px 0 12px;display:flex;align-items:center;gap:7px;font-size:15px;font-weight:600}`,
    '.wc{position:absolute;right:0;top:0;height:50px;display:flex}',
    '.wc span{width:57px;height:50px;display:flex;align-items:center;justify-content:center}',
    '.bar{position:absolute;left:0;right:0;top:50px;height:54px;display:flex;align-items:center}',
    '.ib{position:absolute;top:8px;width:42px;height:42px;display:flex;align-items:center;justify-content:center;margin-left:-21px}',
    `.om{position:absolute;left:152px;right:332px;top:8px;height:42px;border-radius:21px;background:${C.omni};display:flex;align-items:center;font-size:17px;box-sizing:border-box;padding:0 8px 0 5px;gap:12px}`,
    `.om .si{width:32px;height:32px;border-radius:50%;background:${C.bg};display:flex;align-items:center;justify-content:center;flex:none}`,
    '.om .u{flex:1;min-width:0;white-space:nowrap;overflow:hidden;letter-spacing:.1px}',
    `.om .h{color:${C.bright}}.om .p{color:${C.path}}`,
    '.om .ic{width:34px;height:34px;display:flex;align-items:center;justify-content:center;flex:none;margin:0 3px}',
    `.sep{position:absolute;top:18px;width:3px;height:20px;background:#37474f;border-radius:2px}`,
    `.chip{position:absolute;right:63px;top:8px;height:42px;border-radius:21px;background:${C.omni};padding:0 14px 0 6px;display:flex;align-items:center;gap:10px;font-size:16px;color:${C.bright}}`,
    '.av{width:24px;height:24px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:13px;color:#fff;margin-left:3px}',
    '.bm{position:absolute;left:0;right:0;top:104px;height:41px;display:flex;align-items:center;font-size:15px;color:#fff}',
    '.bm .g{position:absolute;left:14px;top:10px}',
    '.bm .s1{position:absolute;left:53px;top:10px;width:1px;height:21px;background:#47555c}',
    '.bm .one{position:absolute;left:69px;top:10px}',
    '.bm .s2{position:absolute;right:160px;top:9px;width:3px;height:20px;border-radius:2px;background:#37474f}',
    '.bm .all{position:absolute;right:14px;top:9px;display:flex;align-items:center;gap:10px;height:22px}',
  ].join('');
  const tab = (id: string, favHtml: string, title: string): string =>
    `<div class="tab" id="${id}"><span class="fv">${favHtml}</span><span class="t">${title}</span><span class="cx">${ICON.close}</span></div>`;
  const html =
    `<style>${css}</style><div class="f">` +
    `<span class="ts">${ICON.chevron}</span><div class="tabs">` +
    tab('tab-docs', fav, '') +
    tab('tab-demo', S.demoFavicon ? `<img src="${S.demoFavicon}" width="18" height="18" style="display:block">` : ICON.globe, '') +
    tab('tab-new', ICON.chrome, 'New Tab') +
    `<span class="nt">${ICON.plus}</span></div>` +
    `<div class="gm">${ICON.gemini}<span>Ask Gemini</span></div>` +
    `<div class="wc"><span>${ICON.min}</span><span>${ICON.max}</span><span>${ICON.x}</span></div>` +
    `<div class="bar"><span class="ib" style="left:28px">${ICON.back}</span><span class="ib" style="left:73px">${ICON.fwd}</span><span class="ib" style="left:118px">${ICON.reload}</span>` +
    `<div class="om"><span class="si" id="si"></span><span class="u"><span class="h" id="uh"></span><span class="p" id="up"></span></span><span class="ic" id="zm">${ICON.zoom}</span><span class="ic">${ICON.star}</span></div>` +
    `<span class="ib" style="left:calc(100% - 288px)">${ICON.ext}</span><span class="ib" style="left:calc(100% - 242px)">${ICON.puzzle}</span><span class="sep" style="right:210px"></span><span class="ib" style="left:calc(100% - 176px)">${ICON.queue}</span>` +
    `<div class="chip"><span class="av" style="background:${S.profile.color}">${esc(S.profile.letter)}</span><span>${esc(S.profile.label)}</span></div><span class="ib" style="left:calc(100% - 26px)">${ICON.dots}</span></div>` +
    `<div class="bm"><span class="g">${ICON.grid}</span><span class="s1"></span><span class="one">${S.favicon ? `<img src="${S.favicon}" width="20" height="20" style="display:block">` : ''}</span><span class="s2"></span><span class="all">${ICON.folder}<span>All Bookmarks</span></span></div>` +
    `</div>`;

  return `
  window.__arFrame = function (on) {
    var root = document.documentElement;
    if (!root || window.top !== window) return null;
    var host = document.getElementById('${FRAME_HOST_ID}') || window.__arFrameHost;
    if (!on) { if (host) host.remove(); return null; }
    if (!host) {
      host = document.createElement('div');
      host.id = '${FRAME_HOST_ID}';
      host.style.cssText = 'position:fixed!important;left:0!important;top:0!important;width:100vw!important;height:${FRAME_HEIGHT}px!important;z-index:2147483644!important;pointer-events:auto!important;display:block!important;';
      var sr = host.attachShadow({ mode: 'open' });
      sr.innerHTML = ${JSON.stringify(html)};
      var swallow = function (e) { if (e.stopPropagation) e.stopPropagation(); if (e.preventDefault) e.preventDefault(); };
      host.addEventListener('mousedown', swallow, true);
      host.addEventListener('mouseup', swallow, true);
      host.addEventListener('click', swallow, true);
      host.addEventListener('wheel', swallow, { capture: true, passive: false });
      window.__arFrameHost = host;
    }
    if (!host.isConnected) root.appendChild(host);
    window.__arFramePaint();
    return host;
  };
  window.__arFramePaint = function (force) {
    var host = window.__arFrameHost;
    if (!host || !host.shadowRoot) return;
    var sr = host.shadowRoot;
    var carry = window.__arFrameCarry || {};
    var demoOrigin = ${JSON.stringify(S.demoOrigin)};
    var demoHost = demoOrigin.replace(/^https?:\\/\\//, '');
    var isDemo = location.origin === demoOrigin;
    var active = window.__arFrameActive || (isDemo ? 'demo' : 'docs');
    var title = (document.title || '').trim();
    var key = location.href + '|' + title + '|' + active;
    if (!force && host.__arKey === key) return;
    host.__arKey = key;
    var docsT = isDemo ? (carry.docTitle || 'CopilotKit Docs') : (title || location.host);
    var demoT = isDemo ? (title || demoHost) : (carry.demoTitle || demoHost);
    var set = function (id, txt) { var t = sr.getElementById(id); if (t) { var s = t.querySelector('.t'); if (s) s.textContent = txt; } };
    set('tab-docs', docsT);
    set('tab-demo', demoT);
    var demoTab = sr.getElementById('tab-demo');
    if (demoTab) demoTab.style.display = ${JSON.stringify(Boolean(S.docOnly))} && !isDemo ? 'none' : '';
    var ids = ['tab-docs', 'tab-demo', 'tab-new'];
    var on = active === 'demo' ? 'tab-demo' : 'tab-docs';
    for (var i = 0; i < ids.length; i++) {
      var el = sr.getElementById(ids[i]);
      if (el) el.classList.toggle('on', ids[i] === on);
    }
    var url = location.href.replace(/^https?:\\/\\//, '');
    var cut = url.indexOf('/');
    var hostPart = cut < 0 ? url : url.slice(0, cut);
    var pathPart = cut < 0 ? '' : url.slice(cut);
    if (pathPart === '/') pathPart = '';
    var uh = sr.getElementById('uh'); if (uh) uh.textContent = hostPart;
    var up = sr.getElementById('up'); if (up) up.textContent = pathPart;
    var zm = sr.getElementById('zm');
    if (zm) zm.innerHTML = location.hostname === ${JSON.stringify(DOCS_HOST)} ? ${JSON.stringify(ICON.zoomIn)} : ${JSON.stringify(ICON.zoom)};
    var si = sr.getElementById('si');
    if (si) si.innerHTML = location.protocol === 'https:' ? ${JSON.stringify(ICON.tune)} : ${JSON.stringify(ICON.info)};
  };
  `;
}
