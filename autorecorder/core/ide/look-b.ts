import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHighlighter, type BundledLanguage, type Highlighter, type ThemeRegistrationAny } from 'shiki';

/**
 * Look B (core/look.ts) for the simulated VS Code: a busier, real-looking window. Everything shown is
 * real: the terminal panel's prompt and command come from the repo's frontend package.json, its
 * output lines only from this run's own frontend server log (whitelisted, never invented), the extra
 * tabs and explorer entries are files and folders that exist in the repo. The generator calls
 * `lookBIdeParts` only for a look-B take; every other take's IDE HTML is unchanged.
 */

export interface IdeLookB {
  /** The integrated terminal panel at the bottom (absent = closed). */
  panel?: { prompt: string; command: string; lines: string[] };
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
const HIDDEN = /^(\.env.*|\.git|\.github|\.qa|autorecorder|narration|doc-snapshot|reference|report|out|plan-out|drift|harness|tools|ci|ci-logs|logs|assignment\.json|FINDINGS\.md|CLAUDE\.md|AGENTS\.md|node_modules|\.next|__pycache__|\.venv|uv\.lock|package-lock\.json)$/;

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
  // A Windows terminal moves the cursor instead of ending the line, and ptyrun.cjs strips that move from
  // the .log, so two lines arrive glued ("> next dev -p 3350▲ Next.js"): also break on a cursor move or a
  // lone \r, and before a banner marker that is not at the start of its line.
  raw = raw
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[\d*(?:;\d*)?[Hf]/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/([^\s])[ \t]*(?=▲|✓|- (?:Local|Network|Environments):)/g, '$1\n');
  const out: string[] = [];
  for (const l0 of raw.split(/\r\n|\r|\n/)) {
    const l = l0.replace(/\s+$/, '');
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

/** FNV-1a. */
function fnv(s: string): number {
  let h = 2166136261;
  for (const ch of s) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * The activity bar's two counts (decoration, not data: owner, 2027-01-01). Changed files: per project and
 * day, never below the `M` files the explorer shows. Extension updates: per day, the same in every project.
 */
export function activityCounts(project: string, shownChanges: number, now = new Date()): { changes: number; updates: number } {
  const day = new Date(now.getTime() + 5 * 3600 * 1000).toISOString().slice(0, 10);
  const changes = 6 + (fnv(`changes|${project}|${day}`) >>> 8) % 18;
  return { changes: Math.max(shownChanges, changes), updates: (fnv(`updates|${day}`) >>> 8) % 5 };
}

/**
 * The `HARNESS` label in the comments the editor shows, in plain words; what the comment says was changed
 * stays, so the viewer still reads which code is not the doc's. Code is never touched, files on disk keep
 * the label, and line numbers do not move.
 */
export function plainTags(code: string): string {
  return code
    // `// HARNESS: what changed` -> `// what changed`
    .replace(/((?:\/\/|#|\/\*|<!--|^[ \t]*\*)[ \t]*)HARNESS\b[ \t]*(?:\([^)\n]*\))?[ \t]*:[ \t]*/gm, '$1changed: ')
    // anywhere later in a comment, or a bare `// HARNESS`
    .replace(/((?:\/\/|(?:^|[ \t])#|\/\*|<!--|^[ \t]*\*)[^\n]*)/gm, (c) => c.replace(/\bHARNESS\b/g, 'changed here'));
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
/**
 * The Vue logo VS Code shows for .vue once the Vue (Official) extension is installed, as on the owner's
 * screen (owner, 2026-12-16): Seti's own vue glyph read as the wrong logo.
 */
export const VUE_LOGO_SVG = (px = 16): string =>
  `<svg width="${px}" height="${px}" viewBox="0 0 256 221" style="display:inline-block;vertical-align:middle"><path fill="#41B883" d="M204.8 0H256L128 220.8 0 0h97.92L128 51.2 157.44 0h47.36Z"/><path fill="#41B883" d="m0 0 128 220.8L256 0h-51.2L128 132.48 50.56 0H0Z"/><path fill="#35495E" d="M50.56 0 128 133.12 204.8 0h-47.36L128 51.2 97.92 0H50.56Z"/></svg>`;

export function setiIcon(fileName: string): string {
  const { map } = loadSeti();
  const n = fileName.toLowerCase();
  if (n.endsWith('.vue')) return `<i class="ar-seti" style="display:inline-flex;align-items:center;justify-content:center">${VUE_LOGO_SVG(16)}</i>`;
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
const CC_CHAT =
  '<svg width="21" height="21" viewBox="0 0 21 21" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"><path d="M11 3.5H4.5A1.7 1.7 0 0 0 2.8 5.2v7.3a1.7 1.7 0 0 0 1.7 1.7h1.6v3.6l3.9-3.6h6a1.7 1.7 0 0 0 1.7-1.7v-1.2"/><path fill="currentColor" stroke="none" d="M15 1.2l1 2.6 2.6 1-2.6 1-1 2.6-1-2.6-2.6-1 2.6-1zM18.6 6.6l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z"/></svg>';
const CC_CODE =
  '<svg width="20" height="18" viewBox="0 0 20 18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"><path d="M7.5 1.5H5.2L1 9l4.2 7.5h1.6L12.6 1.5h2.2L19 9l-4.2 7.5h-2.3"/></svg>';
const LIVE =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><circle cx="8" cy="8" r="1.4" fill="currentColor"/><path d="M5.2 5.2a4 4 0 0 0 0 5.6M10.8 5.2a4 4 0 0 1 0 5.6M3.3 3.3a6.6 6.6 0 0 0 0 9.4M12.7 3.3a6.6 6.6 0 0 1 0 9.4"/></svg>';

/*
 * The editor's look: VS Code's "Dark 2026" theme at 125 % display scale, as on the owner's screen
 * (owner, 2026-12-11; colours from the theme and from screenshots). Sizes are VS Code's own CSS px x 1.25,
 * written out (no zoom/transform), so the recorder's box and scroll maths stay plain pixels.
 */
const CODE_LINE = 23.75; // 19 px x 1.25
const SELECTION = '#245c74';

const BRACKETS = ['#ffd700', '#da70d6', '#179fff'];
const lastOf = (names: string[], re: RegExp): number => names.reduce((at, n, i) => (re.test(n) ? i : at), -1);
let dark2026: Promise<Highlighter> | null = null;

/** One HTML string per source line: Dark 2026 token colours plus VS Code's bracket-pair colours. */
export async function lookBHighlight(code: string, lang: BundledLanguage): Promise<string[]> {
  dark2026 ??= createHighlighter({
    themes: [JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'vscode-dark-2026.json'), 'utf8')) as ThemeRegistrationAny],
    langs: ['tsx', 'typescript', 'javascript', 'json', 'python', 'markdown', 'vue', 'html', 'css', 'scss', 'shellscript'],
  });
  const { tokens } = (await dark2026).codeToTokens(code, { lang, theme: 'vscode-dark-2026', includeExplanation: true });
  const open: string[] = [];
  const pair: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  return tokens.map((line) => {
    if (!line.some((t) => t.content.trim())) return '&nbsp;';
    return line
      .map((t) => {
        const color = t.color ?? '#bbbebf';
        const style = `color:${color}${(t.fontStyle ?? 0) & 1 ? ';font-style:italic' : ''}${(t.fontStyle ?? 0) & 2 ? ';font-weight:bold' : ''}`;
        const html = (t.explanation ?? [{ content: t.content, scopes: [] }])
          .map((x) => {
            const names = x.scopes.map((sc) => sc.scopeName);
            if (names.some((n) => n.startsWith('comment'))) {
              return esc(x.content).replace(/https?:\/\/[^\s`)]+/g, (u) => `<u>${u}</u>`);
            }
            const strAt = lastOf(names, /^string/);
            const embAt = lastOf(names, /^meta\.(embedded|template\.expression)/);
            if (lang === 'markdown' || strAt > embAt) return esc(x.content);
            return [...x.content]
              .map((ch) => {
                let depth = -1;
                if ('([{'.includes(ch)) depth = open.push(ch) - 1;
                else if (ch in pair && open.at(-1) === pair[ch]) {
                  open.pop();
                  depth = open.length;
                }
                return depth < 0 ? esc(ch) : `<b style="color:${BRACKETS[depth % 3]}">${ch}</b>`;
              })
              .join('');
          })
          .join('');
        return `<span style="${style}">${html}</span>`;
      })
      .join('');
  });
}

function lookBCss(mono: string): string[] {
  // Consolas, the owner's editor font, where the machine has it (Windows); the embedded Cascadia elsewhere.
  const code = `Consolas, ${mono}`;
  const ui = `'Segoe UI', 'AR Selawik', 'Noto Sans', system-ui, sans-serif`;
  const sel = (corner: string): string => `radial-gradient(circle at ${corner}, transparent 3.5px, ${SELECTION} 4px)`;
  return [
    `body,html{background:#191a1b;color:#bfbfbf;font-family:${ui};font-size:16.25px}`,
    '.ci{font-size:20px!important}',
    '.vscode-container{background:#191a1b}',
    // title bar
    '.titlebar{height:44px;flex:none;background:#191a1b;border-bottom:0;color:#8c8c8c;font-size:16.25px;padding:0 0 0 11px}',
    '.titlebar-left{gap:11px}.titlebar-left::before{width:22px;height:22px}',
    '.menubar{font-size:16.25px;color:#8c8c8c}.menubar span{padding:3px 10px}',
    '.titlebar-center{left:556px;transform:none;height:44px;gap:0;font-size:16.25px;color:#8c8c8c}',
    '.nav-arrows{gap:13px;width:62px;color:#8c8c8c}.nav-arrows .ci+.ci{color:#555!important}',
    '.cc-box{width:750px;height:30px;background:#191a1b;border:1px solid #2e3031;border-radius:8px;padding:0 0 0 12px;justify-content:flex-start;gap:0;color:#8c8c8c;font-size:15px}',
    '.cc-box .cc-r{margin-left:auto;height:100%;width:63px;border-left:1px solid #2e3031;display:flex;align-items:center;justify-content:space-evenly;color:#bfbfbf}.cc-box .cc-r .ci{font-size:16px!important}',
    '.ar-code{margin-left:18px;display:inline-flex;color:#8c8c8c}',
    '.titlebar-controls{height:44px;color:#8c8c8c}.titlebar-controls .lay{gap:12.5px;margin-right:11px}.titlebar-controls .lay .ci:last-child{order:-1}',
    '.titlebar-controls .cap{width:57px;height:44px}.titlebar-controls .cap svg{width:13px;height:13px}',
    '.ar-update{height:28px;padding:0 11px;margin-right:9px;border-radius:5px;background:#297aa0;color:#fff;font-size:15px;display:inline-flex;align-items:center}',
    // the two floating cards: activity bar + explorer, editor
    '.main-body{padding:0 2px 4px;min-height:0}',
    '.activity-bar{width:54px;flex:none;background:#191a1b;border:1px solid #2a2b2c;border-right-color:#252526;border-radius:8px 0 0 8px;padding:5px 0;color:#8c8c8c}',
    '.activity-group{gap:15px}.activity-icon{width:40px;height:40px;border-radius:6px}.activity-icon .ci{font-size:30px!important}.activity-icon svg{width:30px;height:30px}',
    '.activity-icon.active{background:#313233;color:#ececec}.activity-icon.active::before{display:none}',
    '.badge{background:#307e9f;font-size:11px;min-width:20px;padding:2px 4px;border-radius:10px;bottom:-3px;right:-5px}',
    '.sidebar{width:440px;flex:none;background:#191a1b;border:1px solid #2a2b2c;border-left:0;border-radius:0 8px 8px 0;margin-right:5px;overflow:hidden}',
    '.sidebar-header{height:44px;flex:none;padding:0 14px 0 17px;font-size:16.25px;font-weight:600;color:#bfbfbf}.sidebar-header>span:last-child{color:#8c8c8c!important}',
    '.sidebar-project{height:28px;flex:none;padding:0 0 0 14px;gap:2px;font-size:16.25px;font-weight:600;color:#bfbfbf;margin-bottom:4px}',
    '.file-tree{font-family:inherit;font-size:16.25px;line-height:27.5px;padding:0 6px;overflow:hidden}',
    '.tree-node{height:27.5px;color:#bfbfbf;border-radius:5px;gap:5px;padding-right:12px}.folder-name{color:#bfbfbf}',
    '.tree-node .ci{color:#bfbfbf!important;flex:none}.tree-node .file-icon{width:20px;flex:none;justify-content:center}',
    '.tree-node .tg{display:none;background:#585858;opacity:1}.tree-node .tg.on{display:block}',
    '.tree-node .gdot{width:9px;height:9px;opacity:.4;flex:none}.tree-node .gtag{color:#e5ba7d;font-size:15px}',
    '.tree-node.active-file{background:#2c2d2e;outline:0}.tree-node.active-file .file-label{color:#ededed!important}',
    '.pane-collapsed{height:35px;margin:0 6px;border-top-color:#2a2b2c;font-size:16.25px;font-weight:600;text-transform:none;color:#bfbfbf;gap:3px}',
    '.ar-seti{font-size:24.4px;line-height:27.5px;height:27.5px;width:20px}.tab .ar-seti,.breadcrumbs-bar .ar-seti{position:relative;top:2px}',
    // editor: tabs joined to the code below, breadcrumbs, code
    '.editor-pane{background:#121314;border:1px solid #2a2b2c;border-radius:8px;min-width:0}',
    '.tabs-bar{height:41px;flex:none;background:#202122;border-bottom:1px solid #2a2b2c}.tabs-left{height:41px}',
    '.tab{position:relative;height:41px;background:transparent!important;border:0!important;box-shadow:none!important;color:#8c8c8c!important;font-size:16.25px;padding:0 10px 0 13px;gap:7px;transition:none}',
    '.tab::after{content:"";position:absolute;right:0;top:9px;bottom:9px;width:1px;background:#2a2b2c}',
    '.tab.active{background:#121314!important;color:#bfbfbf!important;border-radius:7px 7px 0 0;z-index:1}.tab.active::after{display:none}',
    '.tab.active .file-icon::before,.tab.active .file-icon::after{content:"";position:absolute;bottom:1px;width:7px;height:7px}',
    '.tab.active .file-icon::before{left:-7px;background:radial-gradient(circle at 0 0,transparent 6.5px,#121314 7px)}.tab.active:first-child .file-icon::before{display:none}',
    '.tab.active .file-icon::after{right:-7px;background:radial-gradient(circle at 100% 0,transparent 6.5px,#121314 7px)}',
    '.tab .close-btn{color:#8c8c8c;margin-left:3px}.tabs-right-actions{gap:17px;padding-right:15px;color:#8c8c8c}',
    '.breadcrumbs-bar{height:27px;flex:none;background:#121314;border:0;padding:0 22px;font-family:inherit;font-size:16.25px;color:#8c8c8c;gap:3px}',
    '.breadcrumb-item.active,.breadcrumb-sep{color:#8c8c8c}.breadcrumb-item{gap:5px}',
    `.code-viewport{padding:0 0 200px;font-family:${code};font-size:17.5px;line-height:${CODE_LINE}px;-webkit-font-smoothing:auto;font-variant-ligatures:none}`,
    '.code-viewport::-webkit-scrollbar{width:12px;height:0}.code-viewport::-webkit-scrollbar-thumb{background:transparent}',
    `.code-line{height:${CODE_LINE}px;min-height:0;align-items:stretch}`,
    '.line-num{width:88px;padding-right:30px;font-size:17.5px;color:#858889}.line-num.highlighted{color:#858889}.line-num.current{color:#bbbebf}',
    '.line-content,.line-content.highlighted{color:#bbbebf}.line-content>span{position:relative;z-index:1}.line-content b{font-weight:400}',
    '.ig{z-index:0;background-image:linear-gradient(to right,#353536 0,#353536 1px,transparent 1px)}',
    '.code-line.current-line .line-content{box-shadow:none;background:#242526}',
    '.line-content.highlighted>span{background:none}',
    `.lbsel{position:absolute;left:0;top:0;bottom:0;background:${SELECTION};z-index:0}`,
    '.lbsel.tl{border-top-left-radius:4px}.lbsel.bl{border-bottom-left-radius:4px}.lbsel.tr{border-top-right-radius:4px}.lbsel.br{border-bottom-right-radius:4px}',
    '.lbsel.ct::before,.lbsel.cb::after{content:"";position:absolute;left:100%;width:4px;height:4px}',
    `.lbsel.ct::before{top:0;background:${sel('100% 100%')}}.lbsel.cb::after{bottom:0;background:${sel('100% 0')}}`,
    '.lbws{position:absolute;left:0;top:0;color:#8c8c8c4d;font-style:normal;z-index:1;pointer-events:none}',
    '.vs-caret{width:0;height:0;margin:0;background:none;position:relative}.vs-caret::after{content:"";position:absolute;left:0;bottom:-5px;width:2px;height:22px;background:#bbbebf}',
    '.minimap{background:#121314;border-left:0;width:84px;padding:4px 8px;opacity:.5}.minimap-line.active{background:#4a4a4a;box-shadow:none}',
    // terminal panel and status bar
    '.ar-panel{height:250px;flex:none;border-top:1px solid #2a2b2c;background:#191a1b;display:flex;flex-direction:column}',
    '.ar-ptabs{height:44px;display:flex;align-items:center;padding:0 10px 0 15px;gap:2px;font-size:15px;color:#8c8c8c}',
    '.ar-ptabs .pt{padding:0 11px;height:44px;display:flex;align-items:center;position:relative}',
    '.ar-ptabs .pt.on{color:#bfbfbf}',
    '.ar-ptabs .pt.on::after{content:"";position:absolute;left:11px;right:11px;bottom:6px;height:1px;background:#3994bc}',
    '.ar-ptabs .pr{margin-left:auto;display:flex;gap:13px;align-items:center;color:#8c8c8c}',
    '.ar-ptabs .sh{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:5px;font-size:15px}',
    `.ar-term{flex:1;padding:4px 25px;font-family:${code};font-size:17.5px;line-height:22px;color:#bfbfbf;white-space:pre;overflow:hidden}`,
    '.ar-term .cm{color:#e5e510}.ar-term .cur{display:inline-block;width:10px;height:19px;background:#bfbfbf;vertical-align:-3px;margin-left:1px}',
    '.statusbar{height:28px;flex:none;background:#191a1b;border-top:0;color:#8c8c8c;font-size:15px;padding:0 12px}.statusbar-left,.statusbar-right{gap:17px}',
    '.statusbar-left .statusbar-item:first-child{margin-left:-12px!important;padding:0 11px!important}',
    '.statusbar-item svg{width:18px;height:18px}',
  ];
}

const LANG_NAME: Record<string, string> = {
  tsx: 'TypeScript JSX', jsx: 'JavaScript JSX', ts: 'TypeScript', js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  json: 'JSON', py: 'Python', md: 'Markdown', vue: 'Vue', html: 'HTML', css: 'CSS', scss: 'SCSS', sh: 'Shell Script',
};

/**
 * Wraps the generator's selectIdeLines / switchIdeTab: the selection drawn as VS Code draws it (one block,
 * rounded, a character past each line end but the last, dots for spaces, only the drag-end line's number
 * bright, caret there), and the status bar and explorer guide kept in step with the open tab.
 */
export function lookBScript(tabs: { filePath: string; startLine: number }[], active: number): string {
  const info = tabs.map((t) => {
    const p = t.filePath.split('\\').join('/');
    const ext = p.split('.').pop() ?? '';
    return { dir: dirname(p), lang: LANG_NAME[ext] ?? 'Plain Text', spaces: ext === 'py' ? 4 : 2, line: t.startLine };
  });
  return `(function(){
    var T=${JSON.stringify(info).replace(/</g, '\\u003c')}, pos={};
    function text(id,s){var e=document.getElementById(id);if(e)e.textContent=s;}
    function status(i){var t=T[i];if(!t)return;
      text('lb-lang','{ } '+t.lang);text('lb-sp','Spaces: '+t.spaces);text('lb-ln',pos[i]||('Ln '+t.line+', Col '+end(i,t.line)));
      document.querySelectorAll('.tree-node .tg').forEach(function(g){g.classList.toggle('on',g.getAttribute('data-dir')===t.dir);});}
    function raw(row){var s=row&&row.querySelector('.line-content>span');var v=s?s.textContent:'';return v==='\\u00a0'?'':v;}
    function row(i,n){return document.querySelector('#ide-view-'+i+' .code-line[data-line="'+n+'"]');}
    function end(i,n){return raw(row(i,n)).length+1;}
    var sel=window.selectIdeLines, sw=window.switchIdeTab;
    window.switchIdeTab=function(i){sw(i);status(i);};
    window.selectIdeLines=function(i,from,to){
      sel(i,from,to);
      var view=document.getElementById('ide-view-'+i);if(!view)return;
      view.querySelectorAll('.lbsel,.lbws,.vs-caret').forEach(function(e){e.remove();});
      view.querySelectorAll('.line-num.current').forEach(function(e){e.classList.remove('current');});
      var rows=[],n,chars=0;
      for(n=from;n<=to;n++){var r=row(i,n);if(r)rows.push(r);}
      if(!rows.length)return;
      var probe=document.createElement('span');probe.textContent='0000000000';probe.style.cssText='position:absolute;visibility:hidden';
      rows[0].querySelector('.line-content').appendChild(probe);var ch=probe.getBoundingClientRect().width/10;probe.remove();
      var w=rows.map(function(r,k){var t=raw(r),s=r.querySelector('.line-content>span');chars+=t.length+(k<rows.length-1?1:0);
        return (t?s.getBoundingClientRect().width:0)+(k<rows.length-1?ch:0);});
      rows.forEach(function(r,k){
        if(!w[k])return;
        var box=r.querySelector('.line-content'),e=document.createElement('i'),c='lbsel',p=k?w[k-1]:0,q=k<w.length-1?w[k+1]:0;
        if(!k)c+=' tl';if(!q)c+=' bl';
        if(w[k]>p+4)c+=' tr';else if(k&&p>w[k]+4)c+=' ct';
        if(w[k]>q+4)c+=' br';else if(q>w[k]+4)c+=' cb';
        e.className=c;e.style.width=w[k]+'px';box.insertBefore(e,box.firstChild);
        var t=raw(r);
        if(/\\s/.test(t)){var d=document.createElement('i');d.className='lbws';d.textContent=t.replace(/[^ ]/g,'\\u00a0').replace(/ /g,'\\u00b7');box.appendChild(d);}
      });
      var last=rows[rows.length-1],num=last.querySelector('.line-num'),s=last.querySelector('.line-content>span');
      if(num)num.classList.add('current');
      if(s){var cr=document.createElement('span');cr.className='vs-caret';s.appendChild(cr);}
      pos[i]='Ln '+to+', Col '+end(i,to)+(chars?' ('+chars+' selected)':'');status(i);
    };
    status(${active});
  })();`;
}

export interface IdeLookBParts {
  css: string;
  titleExtra: string;
  /** The title bar's search box: the name on the left, the chat icon and arrow on the right. */
  commandBox: (project: string) => string;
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
    ...lookBCss(mono),
  ].join('');
  const tabsExtra = lb.openTabs
    .map((f) => {
      const name = basename(f);
      return `<div class="tab" ><span class="file-icon">${icon(name)}</span><span>${esc(name)}</span><span class="close-btn" style="visibility:hidden">${ci('ea76', 16)}</span></div>`;
    })
    .join('');
  const pt = lb.panel ?? { prompt: '', command: '', lines: [] };
  const [cmdHead, ...cmdRest] = pt.command.split(' ');
  const term =
    `<span>${esc(pt.prompt)} </span>` +
    (pt.command ? `<span class="cm">${esc(cmdHead)}</span><span> ${esc(cmdRest.join(' '))}</span>` : '<span class="cur"></span>') +
    (pt.lines.length ? '\n\n' + pt.lines.map((l) => esc(l)).join('\n') : '');
  const panel = !lb.panel ? '' :
    '<div class="ar-panel"><div class="ar-ptabs">' +
    ['Problems', 'Output', 'Debug Console', 'Terminal', 'Ports'].map((t) => `<span class="pt${t === 'Terminal' ? ' on' : ''}">${t}</span>`).join('') +
    `<span class="pr"><span class="sh">${ci('ea85', 14)} powershell</span>${ci('ea60', 16)}${ci('eab4', 16)}${ci('eb56', 16)}${ci('ea81', 16)}${ci('ea7c', 16)}${ci('eab7', 16)}${ci('ea76', 16)}</span></div>` +
    `<div class="ar-term">${term}</div></div>`;
  return {
    css,
    titleExtra: '<span class="ar-update">Update</span>',
    commandBox: (project) => `<div class="cc-box"><span>${esc(project)}</span><span class="cc-r">${CC_CHAT}${ci('eab4', 16)}</span></div><span class="ar-code">${CC_CODE}</span>`,
    activityExtra: `<div class="activity-icon">${ACT_REMOTE}</div><div class="activity-icon">${ACT_BOX}<span class="badge">2</span></div><div class="activity-icon">${ACT_CHAT}</div>`,
    tabsExtra,
    panel,
    statusRightExtra: `<span class="statusbar-item">${LIVE} Go Live</span>`,
  };
}
