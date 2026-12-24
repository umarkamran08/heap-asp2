# assignment.json

One file per repo (each repo is handed off separately). It is the single source of truth for everything the framework HTML shows; `build.py` combines the React and Vue files of one framework into one HTML. Formal schema: [assignment.schema.json](assignment.schema.json).

```json
{
 "framework": "LangGraph JS", "ui": "react", "repo": "LangGraph-react",
 "docBase": "https://docs.copilotkit.ai/langgraph-typescript/",
 "versions": {"@copilotkit/react-core": "1.84.1", "@copilotkit/runtime": "1.84.1", "...": "..."},
 "report": {
  "style": "team", "h1": "LangGraph", "title": "LangGraph JS testing",
  "quickstartHeading": "Quickstarts", "quickstartHeader": null,
  "guidesHeading": "React Guides", "columns": ["Page/Section", "LangGraph.python", "LangGraph.js"],
  "resultColumn": 2, "clipsToUpload": true
 },
 "sections": [{"label": "Basics", "cells": ["Section", "Section"]}, {"label": "Chat", "cells": ["Sub section", "Sub Section"]}],
 "pages": [{
  "id": "human-in-the-loop-useinterrupt", "label": "Pausing the agent state for input",
  "kind": "guide", "group": "Shared State", "child": true,
  "docPath": "human-in-the-loop/useInterrupt", "reachable": "sidebar",
  "status": "❌", "findings": [1, 7, 16],
  "notes": ["Issue: page says \"Not supported on LangGraph (TypeScript)\" ...", "With the showcase graph added it works."],
  "links": [{"text": "Issue", "clip": "LANGGRAPH-react-04-UseInterrupt",
             "loom": "https://www.loom.com/share/...", "narration": "narration/scripts/LANGGRAPH-react-04-UseInterrupt.json",
             "filmed": "2026-11-13"}],
  "review": {"verdict": null, "approvedAt": null, "by": null}
 }]
}
```

## Fields

| Field | Meaning |
|---|---|
| `versions` | From the repo's FINDINGS.md `Stack:` line. |
| `report.style` | `team`: LangGraph rows (emoji on its own line, then link(s), then notes), as in instructions/REPORT.md. `status`: the Antigravity section of the team doc (link text `✅ Working` / `⚠️ Partially working` / `❌ Not working`, small note). Both render with inline styles, no classes, no `<th>`. |
| `report.*` framework keys | `h1`, `title`, `style`, `quickstartHeading`, `quickstartHeader`, `clipsToUpload` are read from the **first** assignment passed to build.py; keep them identical across a framework's repos. `guidesHeading`, `columns`, `resultColumn` are per repo. |
| `report.extraRows` | Optional (owner 2026-12-22, Antigravity React): fixed rows printed right below the page in `after`, for a video that isn't a page's own daily clip (the Standard catalog overview video). `label`, `status`, `loom` (a URL; `"main"` = the current video of page `after`; left out = no video), optional `docPath`, `filmed`, `notes`. CI never films them; with `--today-only` a row is filled only on its `filmed` day. Sidebar-ordered reports only, not `teamRows`. |
| `report.oneTable` | Optional (owner 2026-12-24, Deep Agents React Native): no separate Quickstart table and no `h1`; the quickstart rows open the guides table, as in the team doc. |
| `report.teamRows` | Optional (owner 2026-12-21, LangGraph Python React Native): the team doc's own table, row for row, so the owner can paste the result column straight over it. `build.py` prints exactly these rows in one table (Quickstart included) instead of the sidebar rows: `label` as the team doc writes it, `page` (its result fills the cell; an excluded page leaves it empty) or `cell` (`Section`), plus `docPath`, `link`, `bold`, `center`, `indent`. Pages with no row are left out and listed as a warning. When the team doc's table changes, change this list. |
| `sections` | Grouping rows in display order. Every section is printed (even with no pages, e.g. `Basics` as a parent), followed by the pages whose `group` equals its label. Pages with `group: null` come first. |
| `pages[]` order | Display order within a section. `kind: "quickstart"` pages go to the shared Quickstarts table (one row per repo). |
| `reachable` | `sidebar` / `in-content` (linked from page content) / `none`. `none` pages stay in the file (history, findings) but are left out of the HTML and of delivery. |
| `excluded` | Optional reason string: the owner took the page out of scope (e.g. not in the team list). Left out of the HTML, delivery and CI recording, like `none`. |
| `notTested` | Optional `true`, guide pages only (owner 2026-12-18, e.g. Google ADK JS React Native): the quickstart is blocked and the owner chose not to test the guides on a harness-built setup, so the page is never built, filmed or given findings. Keep `status: "–"`, `links: []`, no route or recorder entry. CI's page planner skips it; `build.py` renders the row as "🚫 Blocked: the quickstart gives no <framework> setup, not tested" on every build, `--today-only` included. The repo also sets the top-level `quickstartBlocked` (QA-RULES §8b). |
| `status` | `✅` `⚠️` `❌` (QA-RULES section 8), `N/A` (overview page, nothing to run; a page that says it is not available is `❌` + `Note: page says …`), `–` (parent row with no result of its own). |
| `notes` | One string per line, in order. Backticks mark code and are stripped in the HTML. |
| `block`, `testedContext` | Unused since 2026-12-12 (the hard-failure block was removed). Old assignments may still carry them; `build.py` ignores them. |
| `links[]` | One per clip shown in the cell. `text: null` derives it (`<label> - JS` for ✅, else `Issue`; status style: the status words). `clip: null` = not recorded yet: team style leaves the result cell empty (as report.py did). `loom: null` = not uploaded: the link becomes `#LOOM-<clip>` and the clip is listed under "Clips to upload". The clip id is the file stem in `3-output/<date>/deliver/` and the Loom title. `filmed` (optional, `YYYY-MM-DD`): the day that Loom clip was filmed; `apply_loom.py` sets it to today when it writes a link. With `scope=auto` and no CopilotKit change, CI also films every ✅ page whose newest `filmed` is missing or 4+ days old. |
| `finding` | The finding a ❌/⚠️ clip shows, kept on the page (or on one `links[]` entry when a page is filmed in several clips): `level` (1 full clip, 2 already reported), `evidence[]` (`text` on the rendered doc page, `caption`, `clickTab`; v2 only: `select`, `pointBelow`, `quickScroll`, `page` (the text is on another docs page: a `docPath` like the page's own, or a full URL; the hand clicks the link to it, and a later item without `page` goes back), `endAt` (on the last item, `{text, select?, pointBelow?}` on the page that is open: where the hand goes under the closing `+` line; `text` alone rests beside it); look B `docsAfterDemo` pages: `after: "demo"`, see `core/doc-evidence.ts`), `note` (Notepad lines), `page` (recorder id when it differs). Read by `autorecorder/core/findings.ts`; not rendered in the HTML. The clip shape (AUTORECORDER §2b) is not kept here: it is `shape` in the recorder page config (`recorder/SCHEMA.md`). `doctor.py` requires it on every ❌/⚠️ page with a clip. |
| `sameAs` | Combined failure video (AUTORECORDER §2a, owner 2026-12-09): the id of the main page whose video covers this page. Only for pages that fail for exactly the same reason (same `findings` set, same status, same visible failure; `doctor.py` checks the first two). The page is not filmed; CI gives it a quick check each day and flags `split: <page> no longer matches <main>` in the run summary. Its own `finding`, `links` and earlier Loom stay as they are. The main page gets nothing new: `build.py` derives "Also covers: …" for its row and renders this row as the main page's status + "Same issue as [<main>](<main Loom>)", then its own one-line issue (with `--today-only`: filled when the main page was filmed that day). |
| `review` | Owner sign-off per page. `deliver.py --only-approved` delivers only `verdict: "approved"`. |
