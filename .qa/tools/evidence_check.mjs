#!/usr/bin/env node
// Evidence check (CI plan job, after drift): is every FINDING_EVIDENCE `text` still on the live doc page?
// A finding clip whose highlight text is gone films a skipped drag-select, so such pages are held.
//
//   node .qa/tools/evidence_check.mjs --pages=a,b,c [--out=plan-out (default: <tmp>/evidence-check)] [--summary=$GITHUB_STEP_SUMMARY]
//     -> <out>/evidence.json  {page: [missing texts]}  (pages with no evidence or all found are absent)
//     -> <out>/evidence-keep.txt  pages minus those with missing evidence
//     -> markdown table appended to --summary
//   node .qa/tools/evidence_check.mjs --dump=meta.json
//   --evidence=test.json  ({page: [texts]}) replaces the table, to test the matcher
//     -> every recorder page {id, filename, docUrl, demoMayError, docOnlyAction, evidence, shape, level} (used by gate.py)
//        shape: the page config's `shape` (AUTORECORDER §2b; default "full"); level: 2 when the page is in KNOWN_ISSUE, else 1
//        findingFlow: "v2" for pages on the opt-in v2 finding flow (AUTORECORDER §2c), else null
//        look: the page config's `look` ("b": no Notepad, even on level 1; v2-marks.json `looks`), else null
//        docsAfterDemo: look B, the take goes back to the docs after the demo (the "why" and the covered pages)
//        added: v2 pages only, the number of ADDED / addedText blocks across the page's IDE tabs
//        covers: how many sameAs pages this page's video covers; sameAs: a covered page's main page (AUTORECORDER §2a)
//   v2 pages: their narration script must fit the v2 marks (../narrate/v2-marks.json); a page whose
//   script has a line the v2 take won't mark, or lacks a required line, is held like missing evidence.
//
// Run from the repo root. The evidence table is the `FINDING_EVIDENCE` export of
// autorecorder/actions/*.ts (page id -> [{ text, caption, clickTab? }]), read with tsx.
// Never blocks a run: on a tool fault or a fetch error it warns, writes no hold for that page, exits 0.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, "").split("=");
    return [k, v.length ? v.join("=") : true];
  }),
);
const REC = args.recorder || "autorecorder";
const warn = (m) => console.log(`::warning::evidence check: ${m}`);
// Without --out the files go to a temp folder, never into the repo (a local run left plan-out/ in the
// repo root, 2026-12-08). CI passes --out=plan-out.
const OUT_DIR = typeof args.out === "string" ? args.out : path.join(os.tmpdir(), "evidence-check");

function loadMeta() {
  const files = fs.readdirSync(path.join(REC, "actions")).filter((f) => f.endsWith(".ts"));
  const recAbs = path.resolve(REC);
  const url = (f) => JSON.stringify(pathToFileURL(path.join(recAbs, f)).href);
  const tmp = path.resolve(args.dump && args.dump !== true ? args.dump : path.join(OUT_DIR, "evidence-meta.json"));
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  const script = `import fs from 'node:fs';
import path from 'node:path';
const cfg = await import(${url("config/pages.config.ts")});
const tags = await import(${url("core/code-tags.ts")});
// AUTORECORDER §2a: sameAs pairs from assignment.json (covers = how many pages this page's video covers).
const F = (await import(${url("core/findings.ts")})).loadFindings();
// ADDED / addedText blocks across the page's IDE tabs (the engine selects each under its own added#n line).
const addedCount = (p) => {
  let n = 0;
  const tabs = [{ filePath: p.ideFile, addedText: p.ideAddedText }, ...(p.extraTabs || [])];
  for (const t of tabs) {
    if (!t || !t.filePath || t.scrollOnly) continue;
    const full = path.join(${JSON.stringify(path.dirname(recAbs))}, t.filePath);
    if (!fs.existsSync(full)) continue;
    n += tags.selectionsFor(fs.readFileSync(full, 'utf-8').split(/\\r?\\n/), t.addedText).blocks.length;
  }
  return n;
};
let ev = {};
const known = new Set();
for (const f of [${files.map((f) => url("actions/" + f)).join(",")}]) {
  try { const m = await import(f); if (m.FINDING_EVIDENCE) ev = { ...ev, ...m.FINDING_EVIDENCE }; for (const k of m.KNOWN_ISSUE || []) known.add(k); } catch (e) { console.error('skip ' + f + ': ' + e.message); }
}
const out = cfg.PAGES.map((p) => ({ id: p.id, filename: p.filename, docUrl: p.docUrl,
  demoMayError: !!p.demoMayError, docOnlyAction: !!p.docOnlyAction, evidence: ev[p.id] || [],
  shape: p.shape || 'full', level: known.has(p.id) ? 2 : 1, findingFlow: p.findingFlow || null, look: p.look || null, docsAfterDemo: p.look === 'b' && p.docsAfterDemo === true,
  added: p.findingFlow === 'v2' && (p.shape || 'full') !== 'doc' ? addedCount(p) : 0,
  covers: ((F.COVERS || {})[p.id] || []).length, sameAs: (F.SAME_AS || {})[p.id] || null }));
fs.writeFileSync(${JSON.stringify(tmp)}, JSON.stringify(out));
process.exit(0);
`;
  const sf = path.join(os.tmpdir(), `evidence-meta-${process.pid}.mts`);
  fs.writeFileSync(sf, script);
  try {
    execFileSync(process.platform === "win32" ? "npx.cmd" : "npx", ["tsx", sf], {
      cwd: recAbs, stdio: ["ignore", "inherit", "inherit"], shell: process.platform === "win32", timeout: 120000,
    });
  } finally { fs.rmSync(sf, { force: true }); }
  return JSON.parse(fs.readFileSync(tmp, "utf8"));
}

// ---------- normalising (the browser shows decoded text; the HTML has entities, tags and the RSC payload) ----------
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", "#x27": "'", "#x2F": "/", "#47": "/" };
const decodeEntities = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => {
    if (ENT[e] !== undefined) return ENT[e];
    if (/^#x/i.test(e)) return String.fromCodePoint(parseInt(e.slice(2), 16));
    if (/^#\d/.test(e)) return String.fromCodePoint(parseInt(e.slice(1), 10));
    return m;
  });
const unescapeJs = (s) =>
  s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\r/g, "").replace(/\\(["'\\/])/g, "$1");
const collapse = (s) => s.replace(/[\s\u00a0\u200b]+/g, " ").trim();
const squash = (s) => s.replace(/[\s\u00a0\u200b]+/g, "");

// Only the server-rendered markup counts: the RSC payload in <script> tags also carries code the reader
// never sees (other demos' sources, hidden files), so matching it gives false "found".
// Code inside the markup can still be JS-escaped (inline JSON props), hence the unescaped forms too.
function haystacks(html) {
  const out = new Set();
  html = html.replace(/<script\b[\s\S]*?<\/script>/gi, " ").replace(/<style\b[\s\S]*?<\/style>/gi, " ");
  const forms = [html];
  let u = html;
  for (let i = 0; i < 3; i++) { u = unescapeJs(u); forms.push(u); }
  for (const f of forms) {
    out.add(f);
    out.add(decodeEntities(f));
    out.add(decodeEntities(f.replace(/<[^>]*>/g, "")));       // tags splitting tokens (highlighted code)
    out.add(decodeEntities(f.replace(/<[^>]*>/g, " ")));
  }
  return [...out].map((h) => ({ c: collapse(h), s: squash(h) }));
}
function found(text, hs) {
  const variants = new Set([text, decodeEntities(text), unescapeJs(text)]);
  for (const v of variants) {
    const c = collapse(v), s = squash(v);
    if (!s) return true;
    if (hs.some((h) => h.c.includes(c) || h.s.includes(s))) return true;
  }
  return false;
}

async function get(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { accept: "text/html" }, signal: AbortSignal.timeout(30000) });
      if (r.ok) return await r.text();
      if (r.status === 404) throw new Error("404");
    } catch (e) { if (i === 2 || String(e.message) === "404") throw e; }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("fetch failed");
}

// v2 finding flow (AUTORECORDER §2c, VOICE §5d): each v2 page's script against ../narrate/v2-marks.json.
function v2ScriptIssues(pages) {
  const out = {};
  if (!pages.length) return out;
  const specP = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "narrate", "v2-marks.json");
  let spec;
  try { spec = JSON.parse(fs.readFileSync(specP, "utf8")); } catch (e) { warn(`v2 marks spec unreadable (${e.message}); v2 scripts not checked`); return out; }
  const dir = path.join("narration", "scripts");
  const scripts = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.endsWith(".json") && !/\.(fit|rewritten)\.json$/.test(f))
        .map((f) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); } catch { return null; } }).filter(Boolean)
    : [];
  const base = (at) => at.split("#")[0];
  const top = spec;
  for (const p of pages) {
    const why = [];
    // Per-shape overrides (v2-marks.json `shapes`: `doc`, `build`); `full` uses the top-level keys.
    spec = { ...top, ...((top.shapes || {})[p.shape || "full"] || {}) };
    // Per-look overrides (v2-marks.json `looks.<look>`, then its `shapes.<shape>`), e.g. look "b": no Notepad.
    const lk = p.look && (top.looks || {})[p.look];
    if (lk) {
      const { shapes: lShapes, about: _a, ...rest } = lk;
      spec = { ...spec, ...rest, ...((lShapes || {})[p.shape || "full"] || {}) };
    }
    const s = scripts.find((x) => x.page === p.id) || scripts.find((x) => x.clip === p.filename);
    const segs = Array.isArray(s?.segments) ? s.segments : [];
    if (!segs.length) { out[p.id] = ["no narration script for this v2 page"]; continue; }
    const lv = `level${p.level === 2 ? 2 : 1}`;
    const labels = segs.filter((x) => x.at !== "+").map((x) => x.at);
    if (segs[0].at === "+") why.push("first line is '+'");
    for (const at of labels) {
      if (!spec.allowed.includes(base(at))) why.push(`line '${at}': the v2 take never emits this mark`);
      const n = Number(at.split("#")[1] || 1);
      if (base(at) === "evidence" && n > p.evidence.length) why.push(`line '${at}': only ${p.evidence.length} evidence spot(s)`);
    }
    for (const r of spec.required[lv] || []) if (!labels.some((at) => base(at) === r)) why.push(`no '${r}' line (required, ${lv})`);
    // Every ADDED / addedText block in the page's IDE tabs is selected under its own `added#n` line; a block
    // without one is scrolled past unvoiced (heap-ntg1 gui-from-a2ui, 2026-12-07).
    const addedLines = labels.filter((at) => base(at) === "added").length;
    if (p.added && addedLines < p.added) why.push(`${p.added} ADDED block(s) in the IDE tabs but only ${addedLines} 'added' line(s)`);
    for (const f of spec.forbidden[lv] || []) if (labels.some((at) => base(at) === f) && !((p.covers || p.docsAfterDemo) && (spec.coveringRequired || []).includes(f))) why.push(`'${f}' line on a ${lv} clip (never marked)`);
    // A combined failure video (AUTORECORDER §2a): the main page's `evidence` lines, then one `also#n` line
    // per covered page, all before `ide` (look B `docsAfterDemo`: after `result`). A page that covers nothing
    // never shows an `also` segment.
    const alsoLines = labels.filter((at) => base(at) === "also");
    if (p.covers) {
      for (const r of spec.coveringRequired || ["also"]) if (!labels.some((at) => base(at) === r)) why.push(`no '${r}' line (the video covers ${p.covers} sameAs page(s))`);
      for (const at of alsoLines) if (Number(at.split("#")[1] || 1) > p.covers) why.push(`line '${at}': only ${p.covers} covered page(s)`);
      if (alsoLines.length && alsoLines.length < p.covers) why.push(`${p.covers} covered pages but only ${alsoLines.length} 'also' line(s)`);
      const ideAt = labels.findIndex((at) => base(at) === "ide");
      if (ideAt >= 0 && !p.docsAfterDemo && labels.slice(ideAt).some((at) => base(at) === "also")) why.push("'also' line after 'ide' (the covered pages are shown in the doc step)");
    } else if (alsoLines.length) why.push("'also' line, but no page is sameAs this one (the take shows no covered pages)");
    const closing = (p.docsAfterDemo && spec.closingPlusAfterDocs) || (p.covers && (spec.closingPlusAfterCovering || {})[lv]) || spec.closingPlusAfter[lv];
    const lastAnchor = [...segs].reverse().find((x) => x.at !== "+")?.at;
    if (segs[segs.length - 1].at !== "+" || ![].concat(closing).includes(base(lastAnchor || "")))
      why.push(`the closing line must be a '+' after '${closing}'`);
    if (why.length) out[p.id] = why;
  }
  return out;
}

async function main() {
  const meta = loadMeta();
  if (typeof args.evidence === "string") {   // test hook: {page: [texts]} replaces the actions' table
    const t = JSON.parse(fs.readFileSync(args.evidence, "utf8"));
    for (const p of meta) p.evidence = (t[p.id] || []).map((text) => ({ text }));
  }
  if (args.dump) { console.log(`wrote ${args.dump} (${meta.length} pages)`); return; }
  const OUT = OUT_DIR;
  if (typeof args.out !== "string") console.log(`(no --out: writing to ${OUT})`);
  fs.mkdirSync(OUT, { recursive: true });
  const want = typeof args.pages === "string" ? args.pages.split(",").map((s) => s.trim()).filter(Boolean) : meta.map((p) => p.id);
  const byId = Object.fromEntries(meta.map((p) => [p.id, p]));
  const missing = {}, rows = [], errors = [];
  // sameAs pages are not filmed (their main page's video covers them), so their scripts are not checked.
  const v2 = v2ScriptIssues(meta.filter((p) => want.includes(p.id) && p.findingFlow === "v2" && !p.sameAs));
  for (const id of want) {
    const p = byId[id];
    if (!p || !p.evidence.length) continue;
    const pageHs = {}; // an item may be on another docs page (`page`, a full URL from core/findings.ts)
    for (const ev of p.evidence) {
      const url = (ev.page || p.docUrl).split("#")[0];
      if (!(url in pageHs)) {
        try { pageHs[url] = haystacks(await get(url)); }
        catch (e) {
          // The page that proves the finding is gone: held like a missing text. Any other fetch trouble never holds.
          pageHs[url] = ev.page && String(e.message) === "404" ? [] : null;
          if (!pageHs[url]) { errors.push(id); warn(`${id}: could not fetch ${url} (${e.message}); recording anyway`); }
        }
      }
      const hs = pageHs[url];
      if (!hs) continue;
      if (ev.endAt && !found(ev.endAt.text, hs) && !String(ev.clickTab ?? "").includes(" > ")) warn(`${id}: endAt text "${ev.endAt.text}" is not on ${url}: the hand stays on the highlight`);
      let ok = found(ev.text, hs);
      // Code inside a Demo/Code viewer tab loads on the click, so the fetched page never holds it: not checkable here.
      if (!ok && hs.length && String(ev.clickTab ?? "").includes(" > ")) { warn(`${id}: text is inside tab "${ev.clickTab}", not checked`); ok = true; }
      rows.push({ id, ok, text: ev.text });
      if (!ok) (missing[id] ||= []).push(ev.text);
    }
  }
  fs.writeFileSync(path.join(OUT, "evidence.json"), JSON.stringify(missing, null, 2));
  const keep = want.filter((id) => !missing[id] && !v2[id]);
  fs.writeFileSync(path.join(OUT, "v2-script.json"), JSON.stringify(v2, null, 2));
  fs.writeFileSync(path.join(OUT, "evidence-keep.txt"), keep.join(","));
  const esc = (s) => s.replace(/\|/g, "\\|").replace(/`/g, "'");
  let md = `### Evidence check (FINDING_EVIDENCE vs the live doc page)\n\n${rows.length} texts on ${new Set(rows.map((r) => r.id)).size} pages, ${rows.filter((r) => !r.ok).length} missing${errors.length ? `, fetch failed (recorded anyway): ${errors.join(", ")}` : ""}.\n\n`;
  if (Object.keys(missing).length) {
    md += `**Held: evidence not on the live page** (not recorded; update FINDING_EVIDENCE or the finding)\n\n| Page | Missing text |\n|---|---|\n`;
    for (const [id, ts] of Object.entries(missing)) for (const t of ts) md += `| ${id} | \`${esc(t)}\` |\n`;
    // AUTORECORDER §2a: a sameAs page whose doc text is gone may no longer fail like its main page.
    for (const id of Object.keys(missing)) if (byId[id]?.sameAs) md += `\n**split: ${id} no longer matches ${byId[id].sameAs}** (its evidence text left the doc): check it, give it its own video if it differs\n`;
  }
  if (Object.keys(v2).length) {
    md += `\n**Held: v2 narration script does not fit the v2 marks** (fix narration/scripts, then narrate.py tts)\n\n| Page | Problem |\n|---|---|\n`;
    for (const [id, ts] of Object.entries(v2)) for (const t of ts) md += `| ${id} | ${esc(t)} |\n`;
  }
  if (args.summary && args.summary !== true) fs.appendFileSync(args.summary, md + "\n");
  console.log(md);
}

main().catch((e) => { warn(`tool crashed (${String(e.message || e).slice(0, 200)}); recording every page`); process.exit(0); });
