/**
 * The real terminal of the server a failed take points at.
 *
 * start-all.sh runs each server through `.qa/tools/ptyrun.cjs`: a real PowerShell in a pseudo-terminal,
 * with the server's command typed at its prompt, the way a developer runs it in a terminal tab. Besides
 * the plain `<name>.log` it keeps `<name>.log.pty`: the raw terminal stream from that prompt on (the
 * command, colours, cursor moves, progress lines), exactly as the terminal got it.
 *
 * A failed take opens the terminal window on that stream: what the terminal holds right now, then
 * whatever the server keeps printing, live, until it goes quiet. The recorder writes nothing into it.
 * Quickstart and finding pages also show it briefly before the demo (`serversForPage`).
 *
 * Which server: the same pick as the log tail in the error log (pickLogs):
 * the log this take touched that holds an error, else the last one it touched.
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { type LogSource } from './failure-evidence';
import { logPort, pickLogs } from './failure-terminal';

/** Log files of harness helpers, not servers the doc asks for. */
const HELPER_LOG = /pool|doc-typecheck|record|start-all/i;

/** What a person scrolls back to in a server terminal. */
export const SERVER_ERROR_PATTERN = String.raw`\b(error|exception|traceback|fatal|failed)\b|\bTS\d{4}\b`;

export interface ServerTerminal {
  /** Tab title: the command the terminal is running. */
  name: string;
  /** Raw terminal stream file (`<log>.pty`). */
  ptyFile: string;
  cols: number;
  rows: number;
  /** A server this take touched printed an error (or crashed): only then is a terminal shown. */
  hasError: boolean;
}

/** The server terminal for this take, or null when start-all.sh did not run servers in a PTY. */
export function findServerTerminal(logs: LogSource[], takeText = ''): ServerTerminal | null {
  // Harness helpers (the model key pool) are not the doc's servers: never on camera.
  const withPty = logs.filter((l) => existsSync(`${l.path}.pty`) && !HELPER_LOG.test(l.title));
  if (!withPty.length) return null;
  const picked = pickLogs(withPty, 3, takeText);
  // No server printed an error: the agent backend, else the runtime, else what the take touched last.
  const rank = (l: LogSource): number => (/backend|agent/i.test(l.title) ? 0 : /runtime/i.test(l.title) ? 1 : 2);
  const fallback = [...(picked.logs.length ? picked.logs : withPty)].sort((a, b) => rank(a) - rank(b))[0];
  const src = picked.grepLog ?? fallback;
  return serverTerminal(src, Boolean(picked.grepLog));
}

function serverTerminal(src: LogSource, hasError: boolean): ServerTerminal {
  let meta: { name?: string; command?: string; cols?: number; rows?: number; mode?: string } = {};
  try {
    meta = JSON.parse(readFileSync(`${src.path}.pty.json`, 'utf8'));
  } catch {}
  // Typed into a shell: the tab is named after the very command it shows, without the `$env:X=..;` before it.
  const typed = meta.mode === 'shell' ? (meta.command ?? '').replace(/^(\$env:\w+=\S+; )+/, '') : '';
  return {
    name: typed || meta.name || meta.command || src.title.replace(/\.log$/, ''),
    ptyFile: `${src.path}.pty`,
    cols: meta.cols || 168,
    rows: meta.rows || 36,
    hasError,
  };
}

const FRONTEND_LOG = /frontend|vite|angular|metro|next/i;
const AGENT_LOG = /backend|agent/i;
const RUNTIME_LOG = /runtime/i;

/**
 * The servers a page runs on, for the short terminal beat before its demo: the frontend serving
 * `demoUrl` (React Native: Metro) first, then its Copilot Runtime and its agent server. The last two only
 * when it is certain which one the page uses: a port written in the page's own files (`sources`, what the
 * IDE shows) names a log, or the repo has a single server of that kind. Never a guess; [] when the
 * frontend has no terminal stream or none shows a typed command.
 */
export function serversForPage(logs: LogSource[], demoUrl: string, sources: string[]): ServerTerminal[] {
  const typed = (l: LogSource): boolean => {
    try {
      return JSON.parse(readFileSync(`${l.path}.pty.json`, 'utf8')).mode === 'shell' && statSync(`${l.path}.pty`).size > 0;
    } catch {
      return false;
    }
  };
  const all = logs.filter((l) => !HELPER_LOG.test(l.title));
  let demoPort = '';
  try {
    demoPort = new URL(demoUrl).port;
  } catch {}
  const metro = all.filter((l) => /metro/i.test(l.title));
  const front = all.find((l) => demoPort && logPort(l) === demoPort) ?? (metro.length === 1 ? metro[0] : undefined);
  if (!front || !typed(front)) return [];
  const ports: string[] = [];
  for (const m of sources.join('\n').matchAll(/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|10\.0\.2\.2):(\d{4,5})\b/g)) ports.push(m[1]);
  const pick = (kind: RegExp): LogSource | undefined => {
    // `kind` against the server's own name, not a frontend that happens to carry the word (angular-headless).
    const pool = all.filter((l) => l !== front && kind.test(l.title) && !FRONTEND_LOG.test(l.title));
    const port = ports.find((p) => pool.some((l) => logPort(l) === p));
    return port ? pool.find((l) => logPort(l) === port) : pool.length === 1 ? pool[0] : undefined;
  };
  const rest = [pick(RUNTIME_LOG), pick(AGENT_LOG)].filter((l): l is LogSource => Boolean(l) && typed(l!));
  return [front, ...rest].map((l) => serverTerminal(l, false));
}

/** The start of a server's terminal (prompt, command, startup output), cut at a line end when it is long. */
export function terminalStart(term: ServerTerminal, maxBytes = 64_000): string {
  const size = statSync(term.ptyFile).size;
  const head = readRange(term.ptyFile, 0, Math.min(size, maxBytes));
  const text = size > maxBytes ? head.slice(0, head.lastIndexOf('\n') + 1) : head;
  // Next.js's note on how fast the build machine's disk is: about the machine, not the doc or the app.
  return text.replace(/[^\n]*Slow filesystem detected[^\n]*\n(?:[^\n]*local-development[^\n]*\n)?/g, '');
}

function readRange(file: string, from: number, to: number): string {
  const len = Math.max(0, to - from);
  if (!len) return '';
  const buf = Buffer.alloc(len);
  const fd = openSync(file, 'r');
  try {
    readSync(fd, buf, 0, len, from);
  } finally {
    closeSync(fd);
  }
  return buf.toString('utf8');
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Streams the terminal into `write`: first everything it holds (only its last `tailBytes`, from a line
 * boundary, when it is longer than that), then new output as it arrives. `onHead` runs once that first part
 * is handed over; `whole` = it began at the prompt. Returns once nothing new came for `quietMs`, or after
 * `maxLiveMs`.
 */
export async function streamServerTerminal(
  term: ServerTerminal,
  write: (data: string) => void,
  opts: { tailBytes?: number; quietMs?: number; maxLiveMs?: number; signal?: { aborted: boolean }; onHead?: (whole: boolean) => Promise<void> } = {},
): Promise<{ bytes: number }> {
  const tailBytes = opts.tailBytes ?? 400_000;
  const quietMs = opts.quietMs ?? 2500;
  const maxLiveMs = opts.maxLiveMs ?? 8000;
  let pos = statSync(term.ptyFile).size;
  let start = Math.max(0, pos - tailBytes);
  let head = readRange(term.ptyFile, start, pos);
  if (start > 0) {
    const nl = head.indexOf('\n');
    head = nl >= 0 ? head.slice(nl + 1) : head;
  }
  let bytes = head.length;
  if (head) write(head);
  if (opts.onHead) await opts.onHead(start === 0);
  const began = Date.now();
  let lastNew = Date.now();
  while (!opts.signal?.aborted && Date.now() - began < maxLiveMs && Date.now() - lastNew < quietMs) {
    await sleep(200);
    let size = pos;
    try {
      size = statSync(term.ptyFile).size;
    } catch {
      break;
    }
    if (size > pos) {
      const chunk = readRange(term.ptyFile, pos, size);
      pos = size;
      bytes += chunk.length;
      write(chunk);
      lastNew = Date.now();
    }
  }
  return { bytes };
}
