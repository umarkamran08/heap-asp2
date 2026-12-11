# Flow: porting an improvement to the shared pipeline repo

## WORKFLOW port. Porting an improvement by hand
The shared pipeline repo (`CopilotkitPeer`, see WORKFLOW repos in [CORE.md](../CORE.md)) gets an improvement only when the owner wants it, one commit's diff at a time:

1. Commit the improvement here on its own (one improvement per commit, no voice/Notepad/review work mixed in).
2. `git show <commit> > C:/Users/QS/Desktop/port.diff` (inside the harness folder for a harness change).
3. In a session in `CopilotkitPeer`, give its agent the diff with: port the change, not whole files (its files are cut-down versions); skip voice/narration, Notepad, the failure terminal, event/UI logs, review, report, Loom, findings evidence, `briefs/`, `DECISIONS.md`; never touch `pages/`, `working.ts`, `expect-ui.ts`, `smoke.mts`, README, `CLAUDE.md`; no commit message or mention of where it came from; run `sync.sh`, `doctor.py`, `tsc --noEmit` and `npm test`; don't push.
4. The owner reviews and pushes there.
