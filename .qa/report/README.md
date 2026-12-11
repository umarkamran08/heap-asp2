# qa-kit/report

Reporting and delivery stage: per-repo `assignment.json` → framework HTML for the team Google Doc, plus clip delivery for manual Loom upload. Format rules: [instructions/REPORT.md](../../instructions/REPORT.md). Data format: [SCHEMA.md](SCHEMA.md).

| File | Does |
|---|---|
| `assignment.schema.json`, `SCHEMA.md` | the per-repo data file |
| `build.py A.json [B.json] --out X.html` | framework HTML (Quickstarts, one guides table per repo, Clips to upload) |
| `compare.py old.html new.html` | diff of visible text + links, ignoring markup |
| `deliver.py --date D --from DIR...` | dry-run plan / `--apply` copy of final clips to `3-output/<D>/deliver/` + `manifest.json` |
| `speed.py <in.mp4> <out.mp4>` | sped-up copy (1.2x, `speed.SPEED`) of one narrated clip, e.g. into `3-output/<D>/work/`; used by `deliver.py`. `--run <run>` (CI report job): every narrated clip to `<run>/deliver/<clip>.mp4` |
| `apply_loom.py A.json matches.json` | writes found Loom URLs into an assignment ([loom-match.md](loom-match.md)) |

## Flow

```sh
W=C:/Users/QS/Desktop/Copilotkit; F=$W/1-frameworks; D=2026-11-08; O=$W/3-output/$D
python 2-shared/qa-kit/report/build.py $F/langgraph/react/assignment.json $F/langgraph/vue/assignment.json --out $O/report/LangGraph-testing-doc.html
python 2-shared/qa-kit/report/build.py $F/antigravity/react/assignment.json $F/antigravity/vue/assignment.json --out $O/report/Antigravity-status.html
cp $O/report/*.html $W/3-output/latest/

# clips from the downloaded CI run (3-output/<date>/runs/<repo>/), narrated mp4 preferred over raw webm
python 2-shared/qa-kit/report/deliver.py --date $D --from $O/runs/*   --only-approved $F/*/*/assignment.json            # dry run; add --apply to copy into 3-output/<date>/deliver/
# owner uploads 3-output/<date>/deliver/ to Loom → loom-match.md → apply_loom.py → build.py again
```

Notes
- Put narrated dirs first in `--from`: `.mp4` beats `.webm` anyway, and among mp4s the first dir wins. Dirs aren't searched recursively, so `_not-for-upload` folders are never picked.
- **Daily: always `deliver.py --all`** from that day's scheduled full run, upload every clip and `apply_loom.py --overwrite`, so the report links only today's videos (owner, 2026-11-09). Without `--all`, `deliver.py` copies only clips with no Loom URL; the manifest lists all, with `needs_upload`, `sha256`, and `alternatives` (other copies found).
- **Delivery speed:** CI makes the 1.2x copy of every narrated clip (`<run>/deliver/`); `deliver.py` copies it when its marker matches the chosen source's sha256, whatever the look. Otherwise (an older run, or a clip re-mixed after the run) look B decides: a ❌/⚠️ clip whose timeline has `page.look: "b"` (found next to the source, in its run's `videos/`, or in a `--from` dir) is delivered at 1.2x under the same file name (`speed.py`: video `setpts=PTS/1.2`, audio `atempo=1.2`, x264 crf 20, aac 160k, checked for both streams and a duration of input/1.2 ± 0.3 s); its manifest entry has `"speed": 1.2`. The take, timeline, fit, checks and review stay at 1x. No timeline found: delivered at 1x, said in the listing (`speedNote`). The sped file carries the comment `qa-speed=1.2 src=<source sha256>`: a source with that marker is copied as is, and a target already sped from the same source is not redone.
- **Deliver the 1.2x version only.** The 1x file is for timelines, review and re-mixes, never for upload.
- **Wait cut:** `speed.wait_cut(run, clip)` returns the silent agent wait of a look-B take (`sent` to `result`, keeping 3 s on each side; None when it is short or a line plays in it); `speed_copy(src, dst, cut=...)` removes it while speeding up. `speed.py --run` and the Windows filming job do both; `deliver.py`'s own fallback copy does not cut.
- Two row styles exist on purpose: LangGraph uses the REPORT.md `team` style; the team doc's Google Antigravity section uses the older `status` style, which `style: "status"` reproduces (inline styles, no `<th>`/classes). Switch the Antigravity files to `team` if the owner wants REPORT.md's style there too (link texts then need setting).
- No secrets are read or printed; nothing here commits or touches the repos.

- Guide rows follow the live docs sidebar: `build.py` reads `doc-snapshot/sidebar-order.json` (from `tools/sidebar_order.mjs`), falls back to `doc-snapshot/sidebar.json`, then to assignment order (REPORT.md §2).

## Names of delivered failure videos
`names.py <folder>` renames finished clips as the last step: `ANTIGRAVITY-react-10-Components.1.2x.mp4` becomes `antigravityreact components error.mp4`. Clip ids stay the same everywhere else; `names.json` in the folder maps each new name to its clip id (for Loom links).
