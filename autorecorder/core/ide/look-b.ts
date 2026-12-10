import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Look B (core/look.ts) for the simulated VS Code: a busier, real-looking window. Everything shown is
 * real: the terminal panel's prompt and command come from the repo's frontend package.json, its
 * output lines only from this run's own frontend server log (whitelisted, never invented), the extra
 * tabs and explorer entries are files and folders that exist in the repo. The generator calls
 * `lookBIdeParts` only for a look-B take; every other take's IDE HTML is unchanged.
 */

export interface IdeLookB {
  /** The integrated terminal panel at the bottom. */
  panel: { prompt: string; command: string; lines: string[] };
  /** Extra open tabs (repo-relative paths of real files), shown in the tab bar, never walked. */
  openTabs: string[];
  /** Extra explorer entries: repo-relative paths (a trailing `/` = a folder, shown collapsed). */
  tree: string[];
}

const esc = (t: string): string =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');

/** Frontend-folder files shown although HIDDEN or dotted (names only, as in any project's tree). */
const SHOWN_IN_FRONTEND = /^(\.env\.local|\.gitignore|AGENTS\.md|package-lock\.json)$/;

/** Git-ignored files: greyed in the explorer. */
export const GREYED_FILE = /^(\.env(\..+)?|next-env\.d\.ts)$/;

/** Never shown in the explorer: harness folders, secrets, build output. */
const HIDDEN = /^(\.env.*|\.git|\.github|\.qa|autorecorder|narration|doc-snapshot|reference|report|out|tools|ci|ci-logs|logs|assignment\.json|FINDINGS\.md|CLAUDE\.md|AGENTS\.md|node_modules|\.next|__pycache__|\.venv|uv\.lock|package-lock\.json)$/;

/** The frontend folder that holds the page's code (the nearest package.json above `file`), or null. */
export function frontendDirFor(rootDir: string, file: string): string | null {
  let dir = dirname(file.split('\\').join('/'));
  for (;;) {
    if (dir === '.' || dir === '' || dir === '/') return null;
    if (existsSync(join(rootDir, dir, 'package.json'))) return dir;
    dir = dirname(dir);
  }
}

/** Lines `[from, to]` (1-based) of the `@copilotkit/*` entries in a package.json's dependencies, or null. */
export function copilotkitLines(text: string): { from: number; to: number } | null {
  const lines = text.split(/\r?\n/);
  let from = 0;
  let to = 0;
  let inDeps = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*"dependencies"\s*:/.test(lines[i])) inDeps = true;
    else if (inDeps && /^\s*}/.test(lines[i])) inDeps = false;
    else if (inDeps && /^\s*"@copilotkit\//.test(lines[i])) {
      if (!from) from = i + 1;
      to = i + 1;
    }
  }
  return from ? { from, to } : null;
}

/**
 * A few lines of this run's frontend server log that are safe to show: the start banner and ready
 * lines only, with no filesystem path at all (URLs are fine) and no network address other than
 * localhost. ANSI colours stripped. Empty when there is no log or nothing qualifies.
 */
export function frontendLogLines(rootDir: string, port: string): string[] {
  const dir = join(rootDir, 'logs');
  if (!existsSync(dir)) return [];
  const logs = readdirSync(dir).filter((f) => /^frontend.*\.log$/.test(f));
  const pick = logs.find((f) => port && f.includes(port)) ?? logs[0];
  if (!pick) return [];
  let raw = '';
  try {
    const st = statSync(join(dir, pick));
    raw = readFileSync(join(dir, pick), 'utf8').slice(0, Math.min(st.size, 200_000));
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const l0 of raw.split(/\r?\n/)) {
    // eslint-disable-next-line no-control-regex
    const l = l0.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\s+$/, '');
    if (!l.trim() || l.length > 120) continue;
    if (!/(Next\.js|Local:|Ready in|Starting\.\.\.|✓ Ready|ready - started|Compiled)/.test(l)) continue;
    if (l.includes('/home/') || /[A-Za-z]:\\/.test(l) || /Network:/.test(l)) continue;
    // Any path left once URLs are taken out disqualifies the line.
    if (/[\\/]/.test(l.replace(/https?:\/\/\S+/g, ''))) continue;
    if (/\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(l)) continue;
    if (!out.includes(l)) out.push(l);
    if (out.length >= 4) break;
  }
  return out;
}

/** Real sibling files worth having open next to the page's code (existing, non-empty). */
export function siblingTabs(rootDir: string, frontendDir: string | null, taken: string[]): string[] {
  const cands = [
    frontendDir ? `${frontendDir}/app/layout.tsx` : '',
    frontendDir ? `${frontendDir}/next.config.ts` : '',
    'backend/main.py',
    'backend/agent.py',
    'README.md',
  ].filter(Boolean);
  const have = new Set(taken.map((t) => t.split('\\').join('/')));
  const out: string[] = [];
  for (const c of cands) {
    if (have.has(c)) continue;
    try {
      if (existsSync(join(rootDir, c)) && statSync(join(rootDir, c)).size > 0) out.push(c);
    } catch {}
  }
  return out;
}

/** More of the real repo tree: the root's own entries and the frontend folder's, harness folders left out. */
export function treeExtras(rootDir: string, frontendDir: string | null): string[] {
  const out: string[] = [];
  const list = (rel: string): void => {
    const abs = rel ? join(rootDir, rel) : rootDir;
    let names: string[] = [];
    try {
      names = readdirSync(abs);
    } catch {
      return;
    }
    for (const n of names.sort()) {
      if ((HIDDEN.test(n) || n.startsWith('.')) && !(rel && SHOWN_IN_FRONTEND.test(n))) continue;
      const p = rel ? `${rel}/${n}` : n;
      let dir = false;
      try {
        dir = statSync(join(abs, n)).isDirectory();
      } catch {
        continue;
      }
      out.push(dir ? `${p}/` : p);
    }
  };
  list('');
  if (frontendDir) list(frontendDir);
  return out;
}

/*
 * File icons: VS Code's default file icon theme, Seti (its own font and name/extension table,
 * assets/seti.woff + seti-icons.json, MIT, seti-LICENSE.txt), so a file shows the icon VS Code shows.
 */
type SetiGlyph = [string, string];
let seti: { font: string; map: { default: SetiGlyph; name: Record<string, SetiGlyph>; ext: Record<string, SetiGlyph> } } | null = null;
function loadSeti() {
  if (!seti) {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');
    seti = {
      font: readFileSync(join(dir, 'seti.woff')).toString('base64'),
      map: JSON.parse(readFileSync(join(dir, 'seti-icons.json'), 'utf8')),
    };
  }
  return seti;
}

/** The icon for a file name: exact name first, then the longest extension, then the default. */
export function setiIcon(fileName: string): string {
  const { map } = loadSeti();
  const n = fileName.toLowerCase();
  let g = Object.hasOwn(map.name, n) ? map.name[n] : undefined;
  const parts = n.split('.');
  for (let i = 1; !g && i < parts.length; i++) {
    const e = parts.slice(i).join('.');
    if (Object.hasOwn(map.ext, e)) g = map.ext[e];
  }
  const [code, color] = g ?? map.default;
  return `<i class="ar-seti" style="color:${color}">&#x${code};</i>`;
}

/** Simple outline icons for the extra activity-bar entries (drawn here, no product artwork). */
const ACT_REMOTE =
  '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M8 20h8M12 16v4"/></svg>';
const ACT_CHAT =
  '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M4 5h16v10H9l-4 4v-4H4z"/><path d="M8 9h8M8 12h5" stroke-linecap="round"/></svg>';
const ACT_BOX =
  '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/></svg>';
const LIVE =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#cccccc" stroke-width="1.2" stroke-linecap="round"><circle cx="8" cy="8" r="1.4" fill="#cccccc"/><path d="M5.2 5.2a4 4 0 0 0 0 5.6M10.8 5.2a4 4 0 0 1 0 5.6M3.3 3.3a6.6 6.6 0 0 0 0 9.4M12.7 3.3a6.6 6.6 0 0 1 0 9.4"/></svg>';

export interface IdeLookBParts {
  css: string;
  titleExtra: string;
  activityExtra: string;
  tabsExtra: string;
  panel: string;
  statusRightExtra: string;
}

/**
 * The HTML pieces the generator splices in for look B. `icon(fileName)` and `ci(code, size)` are the
 * generator's own icon helpers, so the extra tabs and panel use the same glyphs.
 */
export function lookBIdeParts(
  lb: IdeLookB,
  icon: (fileName: string) => string,
  ci: (code: string, size?: number, extra?: string) => string,
  mono: string,
): IdeLookBParts {
  // The window's own logo (the generator's simplified one is hidden for look B).
  let logo = '';
  try {
    const f = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'icons', 'vscode.svg');
    logo = `data:image/svg+xml;base64,${readFileSync(f).toString('base64')}`;
  } catch {}
  const css = [
    `@font-face{font-family:'AR Seti';src:url(data:font/woff;base64,${loadSeti().font}) format('woff');font-display:block}`,
    ".ar-seti{font-family:'AR Seti';font-style:normal;font-weight:400;font-size:19.5px;line-height:22px;height:22px;width:16px;display:inline-block;flex:none;-webkit-font-smoothing:antialiased}",
    logo ? `.titlebar-left .vs-logo{display:none}.titlebar-left::before{content:"";width:17px;height:17px;background:url("${logo}") center/contain no-repeat;flex:none}` : '',
    '.ar-update{height:22px;padding:0 9px;margin-right:12px;border-radius:4px;background:#0078d4;color:#fff;font-size:12px;display:inline-flex;align-items:center}',
    '.ar-panel{height:238px;flex:none;border-top:1px solid #2b2b2b;background:#181818;display:flex;flex-direction:column}',
    '.ar-ptabs{height:35px;display:flex;align-items:center;padding:0 8px 0 12px;gap:2px;font-size:11px;letter-spacing:.3px;color:#9d9d9d}',
    '.ar-ptabs .pt{padding:0 9px;height:35px;display:flex;align-items:center;text-transform:uppercase;position:relative}',
    '.ar-ptabs .pt.on{color:#e7e7e7}',
    '.ar-ptabs .pt.on::after{content:"";position:absolute;left:9px;right:9px;bottom:4px;height:1px;background:#e7e7e7}',
    '.ar-ptabs .pr{margin-left:auto;display:flex;gap:10px;align-items:center;color:#cccccc}',
    '.ar-ptabs .sh{display:inline-flex;align-items:center;gap:4px;padding:2px 6px;border-radius:4px;background:#2b2b2b;color:#cccccc;text-transform:none;letter-spacing:0;font-size:12px}',
    `.ar-term{flex:1;padding:4px 20px;font-family:${mono};font-size:13px;line-height:19px;color:#cccccc;white-space:pre;overflow:hidden}`,
    '.ar-term .cm{color:#dcdcaa}.ar-term .cur{display:inline-block;width:8px;height:15px;background:#cccccc;vertical-align:-2px;margin-left:1px}',
  ].join('');
  const tabsExtra = lb.openTabs
    .map((f) => {
      const name = basename(f);
      return `<div class="tab" style="background:#181818;border-top:1px solid transparent;color:#9d9d9d;"><span class="file-icon">${icon(name)}</span><span>${esc(name)}</span><span class="close-btn" style="visibility:hidden">${ci('ea76', 16)}</span></div>`;
    })
    .join('');
  const [cmdHead, ...cmdRest] = lb.panel.command.split(' ');
  const term =
    `<span>${esc(lb.panel.prompt)} </span>` +
    (lb.panel.command ? `<span class="cm">${esc(cmdHead)}</span><span> ${esc(cmdRest.join(' '))}</span>` : '<span class="cur"></span>') +
    (lb.panel.lines.length ? '\n\n' + lb.panel.lines.map((l) => esc(l)).join('\n') : '');
  const panel =
    '<div class="ar-panel"><div class="ar-ptabs">' +
    ['Problems', 'Output', 'Debug Console', 'Terminal', 'Ports'].map((t) => `<span class="pt${t === 'Terminal' ? ' on' : ''}">${t}</span>`).join('') +
    `<span class="pr"><span class="sh">${ci('ea85', 14)} powershell</span>${ci('ea60', 16)}${ci('eab4', 16)}${ci('eb56', 16)}${ci('ea81', 16)}${ci('ea7c', 16)}${ci('eab7', 16)}${ci('ea76', 16)}</span></div>` +
    `<div class="ar-term">${term}</div></div>`;
  return {
    css,
    titleExtra: '<span class="ar-update">Update</span>',
    activityExtra: `<div class="activity-icon">${ACT_REMOTE}</div><div class="activity-icon">${ACT_BOX}<span class="badge">2</span></div><div class="activity-icon">${ACT_CHAT}</div>`,
    tabsExtra,
    panel,
    statusRightExtra: `<span class="statusbar-item">${LIVE} Go Live</span>`,
  };
}
