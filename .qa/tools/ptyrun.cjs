#!/usr/bin/env node
// Runs one server the way a developer runs it: in a terminal tab, typed into a real shell.
//
//   node .qa/tools/ptyrun.cjs <log> [--name <tab title>] -- [KEY=VALUE ...] <command> [args...]
//
// It opens an interactive PowerShell (pwsh, else Windows PowerShell) in a pseudo-terminal, waits for its
// prompt, types the command and presses Enter. `KEY=VALUE` words before the command are typed too, as
// `$env:KEY=VALUE; <command>`: only for settings a viewer may see (PORT), never for a secret.
//
// Writes three files next to each other:
//   <log>          plain text (escape codes stripped), only what the command itself printed: the same as
//                  `cmd > <log> 2>&1`, so every tool that reads server logs keeps working
//   <log>.pty      the raw terminal stream from the prompt on (prompt, typed command, colours, cursor
//                  moves, and the prompt coming back when the server dies): what the terminal tab really
//                  shows. The recorder replays it in the clip's terminal window (core/server-terminal.ts).
//   <log>.pty.json { name, command, cols, rows, pid, mode, started }   mode: shell | pty | pipe
//
// Exits with the server's exit code; SIGINT/SIGTERM/SIGHUP stop the whole server tree.
// Falls back to running the command directly in the pseudo-terminal (mode pty) when there is no
// PowerShell, its prompt does not come up in 20 s, QA_PTY_SHELL=0, or the log is a harness helper's (the
// model key pool, never on camera); and to a plain pipe without node-pty, so start-all.sh never breaks.
// Terminal size: QA_PTY_COLS x QA_PTY_ROWS (default 168 x 36), the size the clip's window uses.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");

const argv = process.argv.slice(2);
const sep = argv.indexOf("--");
if (sep < 1 || sep === argv.length - 1) {
  console.error("usage: ptyrun.cjs <log> [--name <title>] -- [KEY=VALUE ...] <command> [args...]");
  process.exit(2);
}
const opts = argv.slice(0, sep);
const cmd = argv.slice(sep + 1);
const typedEnv = {};
while (cmd.length > 1 && /^[A-Za-z_]\w*=/.test(cmd[0])) {
  const kv = cmd.shift();
  typedEnv[kv.slice(0, kv.indexOf("="))] = kv.slice(kv.indexOf("=") + 1);
}
const log = path.resolve(opts[0]);
const ni = opts.indexOf("--name");
const name = ni >= 0 && opts[ni + 1] ? opts[ni + 1] : path.basename(cmd[0]);
const cols = Number(process.env.QA_PTY_COLS) || 168;
const rows = Number(process.env.QA_PTY_ROWS) || 36;
/** Log files of harness helpers, not servers the doc asks for (same rule as core/server-terminal.ts). */
const HELPER_LOG = /pool|doc-typecheck|record|start-all/i;

/** One word of the command as PowerShell reads it back unchanged. */
const psWord = (w) => (/^[\w./:=+-]+$/.test(w) && !/^-[^-].*[.:]/.test(w) ? w : `'${w.replace(/'/g, "''")}'`);
/** The line typed into the shell: exactly what runs. */
const command = [
  ...Object.entries(typedEnv).map(([k, v]) => `$env:${k}=${/^\d+$/.test(v) ? v : `'${v.replace(/'/g, "''")}'`};`),
  ...cmd.map(psWord),
].join(" ");

fs.mkdirSync(path.dirname(log), { recursive: true });
const plain = fs.createWriteStream(log, { flags: "w" });
const raw = fs.createWriteStream(log + ".pty", { flags: "w" });

// CSI / OSC / other escapes out, \r-overwritten progress lines collapsed to their last state.
const ESC = /\x1b\[[0-?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_78=>]/g;
let carry = "";
function toPlain(chunk) {
  const s = (carry + chunk).replace(ESC, "");
  const nl = s.lastIndexOf("\n");
  carry = nl < 0 ? s : s.slice(nl + 1);
  if (nl < 0) return "";
  return s
    .slice(0, nl + 1)
    .split("\n")
    .map((l) => { const parts = l.replace(/\r$/, "").split("\r"); return parts[parts.length - 1]; })
    .join("\n");
}

function loadPty() {
  const roots = [path.resolve(__dirname, "..", "..", "autorecorder", "node_modules"), path.resolve(process.cwd(), "node_modules")];
  for (const r of roots) {
    try { return require(path.join(r, "node-pty")); } catch {}
  }
  try { return require("node-pty"); } catch { return null; }
}

function meta(pid, mode) {
  fs.writeFileSync(log + ".pty.json", JSON.stringify({ name, command, cols, rows, pid, mode, started: new Date().toISOString() }));
}

let finished = false;
/** Set once a signal came in: the server tree being stopped, and when to stop waiting for it. */
let stopping = null;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
function finish(code) {
  if (finished) return;
  // The shell can go before the server under it: never leave one behind on its port.
  if (stopping && Date.now() < stopping.until && stopping.tree.some(alive)) { setTimeout(() => finish(code), 100); return; }
  finished = true;
  const rest = carry.replace(ESC, "");
  if (rest) plain.write(rest);
  plain.end(); raw.end(() => process.exit(code ?? 0));
}

/** Every process below `pid`, children first. */
function descendants(pid) {
  let table = "";
  try { table = execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" }); } catch { return []; }
  const kids = new Map();
  for (const l of table.split("\n")) {
    const [p, pp] = l.trim().split(/\s+/).map(Number);
    if (p) kids.set(pp, [...(kids.get(pp) || []), p]);
  }
  const out = [];
  (function walk(p) { for (const k of kids.get(p) || []) { walk(k); out.push(k); } })(pid);
  return out;
}

/** The shell sits between us and the server, so a signal is passed to the whole tree, then forced. */
function stopTree(pid, sig) {
  if (process.platform === "win32") {
    try { execFileSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
    return;
  }
  const tree = [...descendants(pid), pid];
  if (!stopping) stopping = { tree: tree.slice(0, -1), until: Date.now() + 4800 };
  for (const p of tree) { try { process.kill(p, sig); } catch {} }
  setTimeout(() => { for (const p of tree) { try { process.kill(p, "SIGKILL"); } catch {} } }, 4000);
}
function onSignals(pid) {
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(sig, () => {
      stopTree(pid, sig);
      setTimeout(() => finish(128 + ({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 })[sig]), 5000);
    });
  }
}

/** The server alone in a pseudo-terminal, no shell around it. */
function runDirect(pty) {
  let file = cmd[0];
  let args = cmd.slice(1);
  if (process.platform === "win32" && !/\.(exe|cmd|bat)$/i.test(file)) {
    // ConPTY needs a real executable: run through the shell that started us.
    file = process.env.COMSPEC || "cmd.exe";
    args = ["/d", "/s", "/c", ...cmd];
  }
  const child = pty.spawn(file, args, {
    name: "xterm-256color", cols, rows, cwd: process.cwd(),
    env: { ...process.env, ...typedEnv, TERM: "xterm-256color", FORCE_COLOR: process.env.FORCE_COLOR ?? "1" },
  });
  meta(child.pid, "pty");
  child.onData((d) => { raw.write(d); const p = toPlain(d); if (p) plain.write(p); });
  child.onExit(({ exitCode }) => finish(exitCode));
  onSignals(child.pid);
}

function runPipe() {
  const child = spawn(cmd[0], cmd.slice(1), { stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32", env: { ...process.env, ...typedEnv } });
  meta(child.pid, "pipe");
  const on = (d) => { const s = d.toString("utf8"); raw.write(s.replace(/\n/g, "\r\n")); const p = toPlain(s); if (p) plain.write(p); };
  child.stdout.on("data", on); child.stderr.on("data", on);
  child.on("exit", (code) => finish(code));
  onSignals(child.pid);
}

// ---------------------------------------------------------------------------- the shell

function findShell() {
  const onWin = process.platform === "win32";
  try {
    const out = execFileSync(onWin ? "where" : "which", ["pwsh"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split(/\r?\n/)[0].trim();
    if (out && fs.existsSync(out)) return out;
  } catch {}
  if (!onWin) return null;
  const ps = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return fs.existsSync(ps) ? ps : null;
}

/**
 * Same prompt as the recorder's own PowerShell window (core/failure-terminal.ts powershellStartup): the
 * real one on Windows, elsewhere a Windows-style path to this folder (<repo>\<subfolder>). No command
 * suggestions and no history file: nothing on the line but the command.
 */
function startup() {
  const root = path.resolve(__dirname, "..", "..");
  const rel = path.relative(root, process.cwd());
  const folder = [path.basename(root), ...(rel && !rel.startsWith("..") ? rel.split(path.sep) : [])]
    .map((p) => p.replace(/[^A-Za-z0-9._-]/g, "")).join("\\");
  return [
    `if ($IsLinux -or $IsMacOS) { function global:prompt { 'PS C:\\Users\\QS\\Desktop\\${folder}> ' } }`,
    "try { Set-PSReadLineOption -HistorySaveStyle SaveNothing } catch {}",
    "try { Set-PSReadLineOption -PredictionSource None } catch {}",
    "Clear-Host",
  ].join("; ");
}

/**
 * PowerShell's line editor asks the terminal where the cursor is (ESC[6n) and waits for the answer. A bare
 * PTY has nobody to give it (Windows' ConPTY answers itself), so follow the output closely enough to reply:
 * the same tracker as core/cli/cursor.ts, which this standalone script cannot import.
 */
function cursorTracker() {
  let row = 1, col = 1, saved = [1, 1], pending = "";
  const clamp = (v, max) => Math.max(1, Math.min(max, v));
  const lf = () => { if (row < rows) row++; };
  return (data) => {
    const replies = [];
    const s = pending + data;
    pending = "";
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === "\x1b") {
        const rest = s.slice(i, i + 4096);
        if (rest.length < 2) { pending = rest; break; }
        if (rest[1] === "[") {
          const m = /^\x1b\[([?>=]?)([0-9;]*)([ -\/]*)([@-~])/.exec(rest);
          if (!m) {
            if (rest.length < 32) { pending = rest; break; }
            i += 2;
            continue;
          }
          i += m[0].length;
          if (m[1]) continue;
          const p = m[2].split(";").map((x) => (x === "" ? NaN : Number(x)));
          const n = (k) => (Number.isFinite(p[k]) && p[k] > 0 ? p[k] : 1);
          switch (m[4]) {
            case "n": if (p[0] === 6) replies.push(`\x1b[${row};${Math.min(col, cols)}R`); break;
            case "A": row = clamp(row - n(0), rows); break;
            case "B": row = clamp(row + n(0), rows); break;
            case "C": col = clamp(col + n(0), cols); break;
            case "D": col = clamp(col - n(0), cols); break;
            case "E": row = clamp(row + n(0), rows); col = 1; break;
            case "F": row = clamp(row - n(0), rows); col = 1; break;
            case "G": col = clamp(n(0), cols); break;
            case "d": row = clamp(n(0), rows); break;
            case "H": case "f": row = clamp(n(0), rows); col = clamp(n(1), cols); break;
            case "s": saved = [row, col]; break;
            case "u": [row, col] = saved; break;
          }
          continue;
        }
        if (rest[1] === "]") {
          const end = rest.search(/\x07|\x1b\\/);
          if (end < 0) { if (rest.length < 4096) { pending = rest; break; } i += 2; continue; }
          i += end + (rest[end] === "\x07" ? 1 : 2);
          continue;
        }
        if (rest[1] === "7") saved = [row, col];
        else if (rest[1] === "8") [row, col] = saved;
        i += 2;
        continue;
      }
      if (ch === "\r") col = 1;
      else if (ch === "\n") lf();
      else if (ch === "\b") col = Math.max(1, col - 1);
      else if (ch === "\t") col = Math.min(cols, (Math.floor((col - 1) / 8) + 1) * 8 + 1);
      else if (ch >= " " && ch !== "\x7f") {
        if (col > cols) { col = 1; lf(); }
        col++;
      }
      i++;
    }
    return replies;
  };
}

/** The server typed into an interactive shell; `fallback` runs it directly when no prompt comes up. */
function runInShell(pty, file, fallback) {
  const env = { ...process.env, TERM: "xterm-256color", FORCE_COLOR: process.env.FORCE_COLOR ?? "1", POWERSHELL_TELEMETRY_OPTOUT: "1", POWERSHELL_UPDATECHECK: "Off" };
  const args = ["-NoLogo", "-NoProfile", ...(process.platform === "win32" ? ["-ExecutionPolicy", "Bypass"] : []), "-NoExit", "-Command", startup()];
  let child;
  try {
    child = pty.spawn(file, args, { name: "xterm-256color", cols, rows, cwd: process.cwd(), env });
  } catch { return fallback(); }
  const track = process.platform === "win32" ? null : cursorTracker();
  const strip = (x) => x.replace(ESC, "");

  // boot -> (prompt) typed -> (Enter) running -> (prompt again: the server ended) leaving
  let state = "boot";
  let buf = "";
  let prompt = "";
  let tail = "";
  let quiet = null;
  let code = null;
  const giveUp = setTimeout(() => {
    if (state !== "boot") return;
    state = "abandoned";
    stopTree(child.pid, "SIGKILL");
    fallback();
  }, 20000);

  const onPrompt = () => {
    clearTimeout(giveUp);
    state = "typed";
    prompt = /PS [^\n]*>\s*$/.exec(strip(buf))[0].trim();
    // Everything before the prompt is the shell's own start; the tab begins at the prompt (top left after Clear-Host).
    raw.write(buf.slice(buf.lastIndexOf("PS ")));
    meta(child.pid, "shell");
    onSignals(child.pid);
    setTimeout(() => {
      child.write(command);
      setTimeout(() => { state = "running"; child.write("\r"); }, 700);
    }, 300);
  };

  // The prompt is back and stays: the server ended. Its .pty keeps the prompt, then the shell is left
  // off the record with the server's exit code.
  const onBack = () => {
    if (state !== "running") return;
    state = "leaving";
    child.write("exit $(if ($null -ne $LASTEXITCODE) { $LASTEXITCODE } else { 1 })\r");
    setTimeout(() => { stopTree(child.pid, "SIGKILL"); finish(code ?? 1); }, 8000);
  };

  child.onData((d) => {
    if (track) for (const r of track(d)) child.write(r);
    if (state === "abandoned" || state === "leaving") return;
    if (state === "boot") {
      buf += d;
      clearTimeout(quiet);
      if (/PS [^\n]*>\s*$/.test(strip(buf))) quiet = setTimeout(() => { if (state === "boot") onPrompt(); }, 250);
      return;
    }
    raw.write(d);
    if (state !== "running") return;
    tail = (tail + d).slice(-4000);
    clearTimeout(quiet);
    const last = strip(tail).trimEnd();
    if (last.endsWith(prompt)) quiet = setTimeout(onBack, 700);
    const p = toPlain(d);
    if (p) plain.write(p);
  });
  child.onExit(({ exitCode }) => {
    if (state === "abandoned") return;
    if (state === "boot") { state = "abandoned"; clearTimeout(giveUp); return fallback(); }
    code = exitCode;
    if (carry.trimEnd().endsWith(prompt)) carry = "";
    finish(exitCode);
  });
}

const pty = process.env.QA_PTY === "0" ? null : loadPty();
if (!pty) runPipe();
else {
  const shell = process.env.QA_PTY_SHELL === "0" || HELPER_LOG.test(path.basename(log)) ? null : findShell();
  if (shell) runInShell(pty, shell, () => runDirect(pty));
  else runDirect(pty);
}
