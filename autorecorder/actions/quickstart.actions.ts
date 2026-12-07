import { type Page } from 'playwright';
import { type PageActionHandler } from '../core/types';
import { runStandardAction } from '../core/actions';
import { registerDocEvidence } from '../core/doc-evidence';
import { loadFindings } from '../core/findings';
import { closeNotepad, openNotepad, typeInNotepad } from '../core/overlays/notepad';
import { humanizeNote } from '../core/overlays/note-style';
import { mark } from '../core/timeline';
import { voiceGate } from '../core/voice';
import { beforeNotepad } from '../core/finding-flow';

/**
 * Finding data of every page group (quickstart, chat, genui, interact): the `finding` records in
 * assignment.json (evidence checked against the rendered pages; notes in the hurried style, AUTORECORDER §2).
 * Evidence is highlighted by the engine inside the doc step, before the IDE (AUTORECORDER §2).
 */
export const { FINDING_NOTES, FINDING_EVIDENCE, KNOWN_ISSUE } = loadFindings();
registerDocEvidence(FINDING_EVIDENCE, { skip: KNOWN_ISSUE });

const TYPING = { charDelayMs: 34, jitter: 0.65, thinkChance: 0.05 };

/** The Notepad note at the end of a ❌/⚠️ take (humanized), with its timeline marks. */
export async function writeFindingNote(page: Page, note: string | undefined, fileName: string, pageId?: string): Promise<void> {
  if (!note) return;
  if (pageId && KNOWN_ISSUE.has(pageId)) return; // level 2: the clip ends after the demo (AUTORECORDER §2)
  await beforeNotepad(page); // v2 finding flow only (AUTORECORDER §2c): a server's error terminal before the note
  await voiceGate('notepad');
  mark('notepad');
  await openNotepad(page, fileName);
  await typeInNotepad(page, humanizeNote(note), TYPING);
  await closeNotepad(page, 4000);
  mark('notepad-closed');
}

/** Quickstart: the doc's own server.ts (BuiltInAgent) and App.vue; ✅ with a minor note (FINDINGS.md #1). */
export const runVueQuickstartAction: PageActionHandler = async (page, config, root, ctx) => {
  await runStandardAction(page, config, root, ctx);
};
