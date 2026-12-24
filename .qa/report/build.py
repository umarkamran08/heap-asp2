"""Build one framework's paste-friendly status HTML from per-repo assignment.json files.

Usage: python build.py <assignment.json>... --out file.html

Plain tables, inline styles, no classes/<th>/JS, so it pastes cleanly into the team Google Doc.
Framework-level settings (h1, title, style, quickstart table) come from the first assignment.
Pages with reachable "none" or an "excluded" reason are left out.
"""
import argparse, html, os, re, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import load, validate, page_url, visible

TD = 'border:1px solid #000;padding:6px 8px;vertical-align:top'
TABLE = 'border-collapse:collapse;margin-bottom:24px;width:100%'
STATUS_WORDS = {'✅': 'Working', '⚠️': 'Partially working', '❌': 'Not working'}
warnings = []


FRESH_ONLY = None  # report date (YYYY-MM-DD) when --fresh-only is given
TODAY_ONLY = None  # date (YYYY-MM-DD) when --today-only is given: rows not filmed that day get an empty result cell


def no_finding_refs(s):
    """Owner 2026-12-10: no finding numbers in the report docs. Drops 'FINDINGS.md #N' / 'finding #N'
    references from a note ('(FINDINGS.md #12; runs 1, 2)' -> '(runs 1, 2)', '(FINDINGS.md #12)' -> '')."""
    s = re.sub(r'\(\s*(?:see\s+)?(?:FINDINGS(?:\.md)?|findings?)\s*#\d+(?:\s*,\s*#\d+)*\s*\)', '', s)
    s = re.sub(r'(?:see\s+)?(?:FINDINGS(?:\.md)?|findings?)\s*#\d+(?:\s*,\s*#\d+)*\s*[;,]?\s*', '', s)
    return re.sub(r'\s+([.,;:])', r'\1', re.sub(r'  +', ' ', s)).strip()


def esc(s):
    # notes may carry `code` marks; the doc gets plain text
    return html.escape(no_finding_refs(s.replace('`', '')))


def href(l):
    return l['loom'] or '#LOOM-' + l['clip']


def td(v, extra=''):
    return f'<td style="{TD}{extra}">{v}</td>'


def row(cells):
    return '<tr>' + ''.join(cells) + '</tr>'


# ------------------------------------------------------------------ result cells
def team_cell(a, p):
    links = p.get('links', [])
    if any(not l.get('clip') for l in links):
        warnings.append(f"{a['repo']}: {p['id']}: clip not recorded yet, result cell left empty")
        return ''
    st = p['status']
    out = [st] if st else []
    for l in links:
        text = l.get('text') or (f"{p['label']} - {a['report'].get('linkSuffix', 'JS')}" if st == '✅' else 'Issue')
        out.append(f'<a href="{href(l)}">{esc(text)}</a>')
    out += [esc(n) for n in p.get('notes', [])]
    # `block` / `testedContext` (the old hard-failure block, removed 2026-12-12) may still sit in an assignment: ignored.
    return '<br>'.join(out)


def status_cell(a, p):
    st = p['status']
    links = p.get('links', [])
    head = st + (' ' + STATUS_WORDS[st] if st in STATUS_WORDS else '')
    if links and links[0].get('clip') is None and not links[0].get('loom'):
        warnings.append(f"{a['repo']}: {p['id']}: clip not recorded yet")
        links = []
    # status style: the link text is the status label (emoji + word). Owner 2026-11-23: on ✅ rows the
    # tick already says "working", so the link text is the page name (or the clip's own text) instead.
    if st == '✅':
        lab = lambda l: f"{st} {l.get('text') or p['label']}"
        first = [f'<a href="{href(l)}">{esc(lab(l))}</a>' for l in links] or [esc(st)]
    else:
        first = [f'<a href="{href(l)}">{esc(head)}</a>' for l in links] or [esc(head)]
    notes = [f'<span style="font-size:9pt">{esc(n)}</span>' for n in p.get('notes', [])]
    return '<br>'.join(first + notes)


def main_of(a, p):
    """The main page a `sameAs` page points at (AUTORECORDER §2a), or None."""
    return next((q for q in a['pages'] if q.get('id') == p.get('sameAs')), None) if p.get('sameAs') else None


def covered_by(a, p):
    """The visible pages whose `sameAs` is this page, in assignment order."""
    return [q for q in a['pages'] if q.get('sameAs') == p.get('id') and visible(q)]


def same_as_cell(a, p, m):
    """Owner 2026-12-09: a covered row shows its main page's status and points at the main page's video.
    Owner 2026-12-10: it also states its own issue, so a reader doesn't have to open the other row."""
    links = [l for l in m.get('links', []) if l.get('clip') or l.get('loom')]
    name = esc(m['label'])
    ref = f'<a href="{href(links[0])}">{name}</a>' if links else name
    if not links:
        warnings.append(f"{a['repo']}: {p['id']}: sameAs {m['id']}, which has no clip yet")
    line = f'Same issue as {ref}'
    st = m['status']
    if a['report']['style'] == 'team':
        return '<br>'.join([st, line] + [esc(n) for n in p.get('notes', [])])
    return '<br>'.join([esc(st + (' ' + STATUS_WORDS[st] if st in STATUS_WORDS else '')), f'<span style="font-size:9pt">{line}</span>'] +
                       [f'<span style="font-size:9pt">{esc(n)}</span>' for n in p.get('notes', [])])


def not_available(p):
    """A page that says it is not available for the framework: no clip (AUTORECORDER §2b shape D)."""
    return (p['status'] == '❌' and not p.get('links')
            and any(re.search(r'not available|page says', n, re.I) for n in p.get('notes', [])))


def not_available_cell(a, p):
    """Owner 2026-12-10: never a video. Owner 2026-12-11: the rows read "❌" plus the note (was "N/A")."""
    if TODAY_ONLY and not any(l.get('filmed') == TODAY_ONLY for q in a['pages'] for l in q.get('links') or []):
        return ''
    notes = [esc(n) for n in p['notes']]
    if a['report']['style'] != 'team':
        notes = [f'<span style="font-size:9pt">{n}</span>' for n in notes]
    return '<br>'.join(['❌'] + notes)


def not_tested_cell(a, p):
    """A guide page never built because the quickstart is blocked (`notTested`): one blocked line, no clip."""
    text = f"🚫 Blocked: the quickstart gives no {a['framework']} setup, not tested"
    if a['report']['style'] != 'team':
        return f'<span style="font-size:9pt">{esc(text)}</span>'
    return esc(text)


def cell(a, p):
    # Owner, 2026-11-18: guide rows are no longer marked "❌ Blocked" when the quickstart is blocked
    # (old QA-RULES 8b). Each page shows its own result; the quickstart problem is reported once, on the
    # quickstart row. A page never built (notTested) just says so.
    if not_available(p):
        return not_available_cell(a, p)
    m = main_of(a, p)
    if m is not None:
        # a sameAs row is filled on the days its main page was filmed (--today-only)
        if TODAY_ONLY and not any(l.get('filmed') == TODAY_ONLY for l in m.get('links', [])):
            return ''
        return same_as_cell(a, p, m)
    if p.get('kind', 'guide') == 'guide' and p.get('notTested'):
        # Owner 2026-12-18: a guide page left untested because the quickstart is blocked is never
        # filmed, so it renders on every build, --today-only included.
        return not_tested_cell(a, p)
    if TODAY_ONLY and not any(l.get('filmed') == TODAY_ONLY for l in p.get('links', [])):
        return ''
    cov = covered_by(a, p)
    if cov:
        also = 'Also covers: ' + ', '.join(q['label'] for q in cov)
        out = (team_cell if a['report']['style'] == 'team' else status_cell)(a, p)
        if a['report']['style'] == 'team':
            return '<br>'.join([out, esc(also)]) if out else out
        return '<br>'.join([out, f'<span style="font-size:9pt">{esc(also)}</span>'])
    return (team_cell if a['report']['style'] == 'team' else status_cell)(a, p)



def label_cell(a, p):
    ch = p.get('child')
    text = ('- ' * ch if isinstance(ch, int) and not isinstance(ch, bool) else ('- ' if ch else '')) + p['label']
    u = page_url(a, p)
    return f'<a href="{html.escape(u)}">{esc(text)}</a>' if u else esc(text)


# ------------------------------------------------------------------ tables
SIDEBARS = {}  # id(assignment) -> parsed doc-snapshot/sidebar.json of that repo


#  owner 2026-12-08: only a few group heading rows stay (the rest cluttered the team doc: Basics,
#  Chat, Threads, Controlled, Agent capabilities, Other pages ... were removed by hand).
KEEP_GROUPS = {'custom look and feel', 'generative ui', 'shared state', 'human-in-the-loop', 'human in the loop'}


def group_row(label, cols):
    if label.replace('- ', '').strip().lower() not in KEEP_GROUPS:
        return None
    return row([td(f'<b>{esc(label)}</b>').replace('<td ', f'<td colspan="{len(cols)}" ', 1)])


def extra_rows(a, p, child, cols, rc, center):
    """`report.extraRows` (owner 2026-12-22): fixed rows right below page `after`, for a video that isn't a
    page's own daily clip. Never filmed by CI; with --today-only the row shows only on its `filmed` day."""
    out = []
    for x in a['report'].get('extraRows') or []:
        if x['after'] != p.get('id'):
            continue
        # loom: a URL; "main" = page `after`'s own current video; left out = a row with no video.
        loom = x.get('loom')
        links = (p.get('links') or [])[:1] if loom == 'main' else \
            [{'text': None, 'clip': x['label'], 'loom': loom, 'filmed': x.get('filmed')}] if loom else []
        q = {'id': 'extra-row', 'label': x['label'], 'docPath': x.get('docPath') or p.get('docPath'), 'child': child,
             'status': x['status'], 'notes': x.get('notes') or [],
             'links': links}
        vals = [''] * len(cols)
        vals[0], vals[rc] = label_cell(a, q), cell(a, q)
        out.append(row(td(v, ';width:30%' if i == 0 else (center if i == rc else '')) for i, v in enumerate(vals)))
    return out


def sidebar_rows(a, pages, sb, cols, rc, center):
    """Rows in docs-sidebar order (doc-snapshot/sidebar-order.json from tools/sidebar_order.mjs):
    a bold group row for each section heading / folder when it is entered (not repeated when a
    page comes back up a level, e.g. Frontend-tools after the Threads folder), '- ' prefix for
    pages inside a folder (group path of 2+). Pages not in the sidebar go last."""
    root = '/' + sb['root'].strip('/')
    order, gpath, sbname = {}, {}, {}
    for i, sp in enumerate(sb['pages']):
        path = sp['url'].split('?')[0].rstrip('/')
        doc = path[len(root):].strip('/') if path.startswith(root) else path.strip('/')
        order.setdefault(doc, i)
        sbname.setdefault(doc, sp.get('name'))
        g = sp.get('group') or []
        g = g if isinstance(g, list) else g.split('>')  # sidebar-order.json: list; sidebar.json: "A > B"
        gpath.setdefault(doc, [x.strip() for x in g if x and x.strip()])
    norm = lambda d: (d or '').split('?')[0].strip('/')
    ranked = sorted(enumerate(pages), key=lambda t: (order.get(norm(t[1].get('docPath')), 10**6), t[0]))
    out, cur, tail, last = [], [], False, None
    for _, p in ranked:
        d = norm(p.get('docPath'))
        parts = gpath.get(d)
        if parts and parts[0] == 'Backend':  # owner 2026-11-23: the sidebar's Backend section is out of scope
            warnings.append(f"{a['repo']}: {p.get('id')} is under the sidebar's Backend section, skipped (mark it excluded)")
            continue
        if parts is None:
            if not tail:
                warnings.append(f"{a['repo']}: not in the docs sidebar, listed last: " +
                                ', '.join(q.get('id', '?') for q in pages if norm(q.get('docPath')) not in order))
                tail = True  # 'Other pages' heading dropped (owner 2026-12-08)
            parts = ['Other pages']
        c = 0
        while c < min(len(cur), len(parts)) and cur[c] == parts[c]:
            c += 1
        if not tail:
            for n in range(max(c, 0), len(parts)):
                if n == c and parts[n] == last:
                    continue  # folder labelled by its own page (e.g. Components and surfaces): that page row heads it
                g = group_row('- ' * max(0, n - 1) + parts[n], cols)  # folders 2+ deep indented like the sidebar
                if g:
                    out.append(g)
        cur, last = list(parts), sbname.get(d)
        q = dict(p, child=0 if tail else max(0, len(parts) - 1))  # one '- ' per folder level below the section
        vals = [''] * len(cols)
        vals[0], vals[rc] = label_cell(a, q), cell(a, q)
        out.append(row(td(v, ';width:30%' if i == 0 else (center if i == rc else '')) for i, v in enumerate(vals)))
        out += extra_rows(a, p, q['child'], cols, rc, center)
    return out


def guides_table(a):
    r, cols = a['report'], a['report']['columns']
    status = r['style'] == 'status'
    rc = r.get('resultColumn', len(cols) - 1)
    center = ';text-align:center' if status else ''
    out = [f'<table style="{TABLE}">', row(td(f'<b>{esc(c)}</b>', center if status else '') for c in cols)]
    pages = [p for p in a['pages'] if p.get('kind', 'guide') == 'guide' and visible(p)]
    if r.get('oneTable'):  # owner 2026-12-24: the quickstart rows open the guides table
        out += quickstart_rows(a, center)

    sb = SIDEBARS.get(id(a))
    if sb:  # owner 2026-11-23: rows follow the live docs sidebar order (doc-snapshot/sidebar-order.json)
        out += sidebar_rows(a, pages, sb, cols, rc, center)
        out.append('</table>')
        return out

    def page_rows(group):
        for p in pages:
            if p.get('group') == group:
                vals = [''] * len(cols)
                vals[0], vals[rc] = label_cell(a, p), cell(a, p)
                out.append(row(td(v, ';width:30%' if i == 0 else (center if i == rc else '')) for i, v in enumerate(vals)))

    page_rows(None)
    for s in a['sections']:
        # owner 2026-11-23: grouping rows are one bold label across the whole row; no "Section" /
        # "Sub section" cells (they made an extra narrow column in the Google Doc). s['cells'] is ignored.
        g = group_row(s['label'], cols)
        if g:
            out.append(g)
        page_rows(s['label'])
    out.append('</table>')
    return out


def team_layout_table(a):
    """`report.teamRows` (owner 2026-12-21): the team doc's own table, row for row, so our column pastes
    straight over theirs. Row names, order and Section rows come from the layout; the result cells come
    from the pages as usual. A page the layout has no row for is left out and listed as a warning."""
    r, cols = a['report'], a['report']['columns']
    rc = r.get('resultColumn', len(cols) - 1)
    mid = ';text-align:center'
    pages = {p['id']: p for p in a['pages']}
    out = [f'<table style="{TABLE}">', row(td(f'<b>{esc(c)}</b>', mid) for c in cols)]
    used = set()
    for t in r['teamRows']:
        p = pages.get(t.get('page'))
        if t.get('page') and p is None:
            sys.exit(f"{a['repo']}: report.teamRows: no page \"{t['page']}\" in assignment.json")
        label = esc(t['label'])
        if t.get('bold'):
            label = f'<b>{label}</b>'
        doc = t.get('docPath') or (p.get('docPath') if p and t.get('link', True) else None)
        if doc:
            label = f'<a href="{html.escape(page_url(a, {"docPath": doc}))}">{label}</a>'
        label = '&nbsp;' * 4 * t.get('indent', 0) + label
        vals = [''] * len(cols)
        extra = ''
        if p is not None:
            used.add(p['id'])
            vals[rc] = cell(a, p) if visible(p) else ''
        elif t.get('cell'):
            vals[rc] = f"<b>{esc(t['cell'])}</b>" if t.get('bold') else esc(t['cell'])
            extra = mid
        vals[0] = label
        out.append(row(td(v, (';width:45%' + (mid if t.get('center') else '')) if i == 0 else (extra if i == rc else ''))
                       for i, v in enumerate(vals)))
    out.append('</table>')
    left = [p['id'] for p in a['pages'] if visible(p) and p['id'] not in used]
    if left:
        warnings.append(f"{a['repo']}: no row in report.teamRows, left out: " + ', '.join(left))
    return out


def quickstart_rows(a, center):
    return [row([td(label_cell(a, p), ';width:30%'), td(cell(a, p), center)])
            for p in a['pages'] if p.get('kind') == 'quickstart' and visible(p)]


def quickstart_table(assignments):
    r0 = assignments[0]['report']
    status = r0['style'] == 'status'
    center = ';text-align:center' if status else ''
    out = [f'<table style="{TABLE}">']
    if r0.get('quickstartHeader'):
        out.append(row(td(f'<b>{esc(c)}</b>', ';text-align:center') for c in r0['quickstartHeader']))
    for a in assignments:
        out += quickstart_rows(a, center)
    out.append('</table>')
    return out


def build(assignments):
    r0 = assignments[0]['report']
    for a in assignments[1:]:
        for k in ('style', 'h1', 'title'):
            if a['report'].get(k) != r0.get(k):
                warnings.append(f"{a['repo']}: report.{k} differs from the first assignment; using the first")
    h = ['<!doctype html>', f'<html><head><meta charset="utf-8"><title>{esc(r0["title"])}</title></head>',
         '<body style="font-family:Arial,sans-serif;font-size:11pt;max-width:1100px;margin:16px auto;padding:0 16px">',
         *([] if all(a['report'].get('oneTable') for a in assignments) else [f'<h1>{esc(r0["h1"])}</h1>'])]
    # a team layout and a oneTable report hold their own Quickstart row
    qs = [a for a in assignments if not (a['report'].get('teamRows') or a['report'].get('oneTable'))]
    if qs:
        h.append(f'<h2>{esc(r0.get("quickstartHeading", "Quickstarts"))}</h2>')
        h += quickstart_table(qs)
    for a in assignments:
        if a['report'].get('teamRows'):
            h.append(f'<h2>{esc(a["report"]["guidesHeading"])}</h2>')
            h += team_layout_table(a)
        elif any(p.get('kind', 'guide') == 'guide' and visible(p) for p in a['pages']) or a['sections']:
            h.append(f'<h2>{esc(a["report"]["guidesHeading"])}</h2>')
            h += guides_table(a)
    if r0.get('clipsToUpload'):
        body = '\n'.join(h)
        used = sorted(set(re.findall(r'#LOOM-([\w-]+)', body)))
    if r0.get('clipsToUpload') and used:  # every clip on Loom: no empty "Clips to upload" section
        h += ['<h2>Clips to upload</h2>',
              '<p>Each link above points at #LOOM-&lt;clip&gt;. Replace it with the Loom URL of that clip '
              '(approved clips are in 3-output/&lt;date&gt;/deliver/).</p>',
              f'<table style="{TABLE}">', row([td('<b>Clip</b>'), td('<b>Placeholder</b>')])]
        h += [row([td(c + '.*'), td('#LOOM-' + c)]) for c in used]
        h.append('</table>')
    h.append('</body></html>')
    return '\n'.join(h)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('assignments', nargs='+')
    ap.add_argument('--out', required=True)
    ap.add_argument('--fresh-only', metavar='DATE', help='blocked-quickstart guide rows not filmed on DATE: no clip, "not retested"')
    ap.add_argument('--today-only', metavar='DATE', help='rows with no link filmed on DATE keep their label but get an empty result cell')
    args = ap.parse_args()
    global FRESH_ONLY, TODAY_ONLY
    TODAY_ONLY = args.today_only
    FRESH_ONLY = args.fresh_only
    assignments = [load(p) for p in args.assignments]
    for p, a in zip(args.assignments, assignments):
        snap = os.path.join(os.path.dirname(os.path.abspath(p)), 'doc-snapshot')
        for name in ('sidebar-order.json', 'sidebar.json'):  # crawled visual order first, drift baseline second
            if os.path.exists(os.path.join(snap, name)):
                SIDEBARS[id(a)] = load(os.path.join(snap, name))
                if name == 'sidebar.json':
                    warnings.append(f'{p}: no doc-snapshot/sidebar-order.json, using sidebar.json (order/groups may be off)')
                break
        else:
            warnings.append(f'{p}: no doc-snapshot/sidebar-order.json or sidebar.json next to it, rows keep assignment order')
    errs = [e for p, a in zip(args.assignments, assignments) for e in validate(a, p)]
    errs += [f"{p}: report.extraRows: no page \"{x['after']}\"" for p, a in zip(args.assignments, assignments)
             for x in a['report'].get('extraRows') or [] if x['after'] not in {q['id'] for q in a['pages']}]
    if errs:
        sys.exit('invalid assignment:\n  ' + '\n  '.join(errs))
    doc = build(assignments)
    with open(args.out, 'w', encoding='utf8', newline='\n') as f:
        f.write(doc)
    rows = sum(1 for a in assignments for p in a['pages'] if visible(p))
    placeholders = len(set(re.findall(r'#LOOM-([\w-]+)"', doc)))
    print(f'wrote {args.out}: {rows} page rows, {placeholders} clips without a Loom URL')
    for w in warnings:
        print('  warn:', w)


if __name__ == '__main__':
    main()
