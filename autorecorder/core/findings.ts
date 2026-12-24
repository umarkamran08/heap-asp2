import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { DocEvidenceItem } from './doc-evidence';

/**
 * A page's finding data, read from the repo's assignment.json: the single record per page.
 *
 * Before this, the Notepad note, the doc evidence and the level-2 flag were three TypeScript tables
 * in each repo's actions file, next to the status/findings/links already kept in assignment.json,
 * and the review tooling scraped them back out of the source with regexes. Now they sit on the page:
 *
 *   "pages": [{ "id": "a2ui", "status": "❌", "findings": [4], "links": [...],
 *               "finding": { "level": 1,
 *                            "evidence": [{ "text": "...", "caption": "...", "clickTab": "..." }],
 *                            "note": ["doc says ...", "asked for ...", "why ..."] } }]
 *
 * - `level`: 1 = full finding clip (doc evidence + Notepad); 2 = already reported (KNOWN_ISSUE:
 *   doc → ide → demo, no highlight, no Notepad). Default 1.
 * - `evidence[].text` must be on the RENDERED doc page (CI holds the page otherwise).
 *   `evidence[].page`: the text is on another docs page (a docPath like the page's own, or a full URL); it
 *   is turned into a full URL here. `evidence[].endAt`: see core/doc-evidence.ts.
 * - `note`: the Notepad lines, written plainly (humanizeNote() gives the hurried style).
 * - `page`: the recorder page id, only when it differs from the assignment page's `id`. A page
 *   filmed in several clips puts a `finding` on each `links[]` entry instead, each with its `page`.
 *
 * An actions file keeps its old export names, so the rest of the recorder and the tools are unchanged:
 *   export const { FINDING_NOTES, FINDING_EVIDENCE, KNOWN_ISSUE } = loadFindings();
 *
 * Combined failure videos (owner, 2026-12-09; AUTORECORDER §2a): a page whose `sameAs` names another page
 * is not filmed; the main page's video covers it. `SAME_AS` (recorder id -> main recorder id) and
 * `COVERS` (main recorder id -> the covered pages, in assignment order) are derived here, so the main
 * page's record carries nothing new.
 */
export interface FindingRecord {
  level?: 1 | 2;
  evidence?: DocEvidenceItem[];
  note?: string[] | string;
  page?: string;
}

/** A page covered by a main page's video (`sameAs`): shown in the main video's `also` segment. */
export interface CoveredPage {
  /** Recorder page id. */
  id: string;
  /** The page's name in the docs (assignment `label`). */
  label: string;
  /** Its doc URL (docBase + docPath), null when the page has no docPath. */
  url: string | null;
  /** Its own doc evidence (the `also` segment travels to the first one, else to the first code block). */
  evidence: DocEvidenceItem[];
}

export interface Findings {
  FINDING_NOTES: Record<string, string>;
  FINDING_EVIDENCE: Record<string, DocEvidenceItem[]>;
  KNOWN_ISSUE: Set<string>;
  /** Recorder id of a `sameAs` page -> recorder id of its main page. */
  SAME_AS: Record<string, string>;
  /** Recorder id of a main page -> the pages its video covers. */
  COVERS: Record<string, CoveredPage[]>;
}

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

export function loadFindings(file = path.join(REPO_ROOT, 'assignment.json')): Findings {
  const out: Findings = { FINDING_NOTES: {}, FINDING_EVIDENCE: {}, KNOWN_ISSUE: new Set(), SAME_AS: {}, COVERS: {} };
  if (!existsSync(file)) return out;
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  const pages: any[] = doc.pages ?? [];
  const urlOf = (docPath: string): string => (/^https?:\/\//.test(docPath) ? docPath : String(doc.docBase ?? '') + docPath);
  const evidenceOf = (f: FindingRecord | undefined): DocEvidenceItem[] =>
    (f?.evidence ?? []).map((e) => (e.page ? { ...e, page: urlOf(e.page) } : e));
  const take = (id: string, f: FindingRecord | undefined) => {
    if (!f) return;
    const key = f.page ?? id;
    const note = Array.isArray(f.note) ? f.note.join('\n') : f.note;
    if (note) out.FINDING_NOTES[key] = note;
    if (f.evidence?.length) out.FINDING_EVIDENCE[key] = evidenceOf(f);
    if (f.level === 2) out.KNOWN_ISSUE.add(key);
  };
  for (const p of pages) {
    take(p.id, p.finding);
    for (const link of p.links ?? []) take(p.id, link.finding);
  }
  // sameAs (assignment ids) -> recorder ids. doctor.py checks the pairs (main exists, not excluded, not
  // itself sameAs, same findings and status); a broken pair is skipped here, never guessed.
  const recId = (p: any): string => p.finding?.page ?? p.id;
  const byId = new Map(pages.map((p) => [p.id, p]));
  for (const p of pages) {
    const main = p.sameAs ? byId.get(p.sameAs) : undefined;
    if (!main || main.sameAs || p.excluded || main.excluded) continue;
    const key = recId(main);
    out.SAME_AS[recId(p)] = key;
    const docPath: string | null = p.docPath ?? null;
    const url = docPath == null ? null : urlOf(docPath);
    (out.COVERS[key] ??= []).push({ id: recId(p), label: p.label ?? p.id, url, evidence: evidenceOf(p.finding) });
  }
  return out;
}
