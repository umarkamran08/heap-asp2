# Write answer sheets

You write, for each doc page in your list, what must be visible on screen when that page works. Someone else later judges a recording with your sheet, without knowing the page. Work from the page text only (`docs/<name>.md`). Open nothing else: no status, report, code or recording of ours.

For each page write `sheets/<name>.json` (UTF-8, valid JSON):

{
 "page": "<title>",
 "promise": "<one sentence: what the reader gets when the page works>",
 "quote": "<the page's own words for that result, copied exactly; use [...] for a cut>",
 "test": "<the steps that prove it, with the page's own prompt when it has one; say which clicks are required>",
 "must_see": ["<one thing visible on screen>", "..."],
 "fails_if": ["<what a failure would look like on screen>", "..."],
 "optional": ["<what may differ or be missing without it being a failure>", "..."]
}

- `must_see`: 1 to 4 items, only the page's main result. Prefer the page's "Try it" or check section when it has one. Each item can be judged from a picture, on its own.
- Describe the kind of result, never exact words or values: replies change from run to run. When the page promises data on a card or list, name that data (a temperature number, both airport codes), so an empty card does not pass.
- When a step by the user is part of the promise (a tap, an approval), its result is its own item.
- Several examples or variants on a page: say in `test` that any one of the main ones is enough, unless the page needs them all.
- Things a picture cannot show (types, server code, "is more reliable") are not items. When the page's result is mostly invisible, take the nearest thing a viewer can see and say so in `test`.
- A page that itself says the feature does not work on this framework: say that in `promise` and in `fails_if`.
- When the page's own code cannot give what the text promises, keep the promise as the item and mention the gap in `fails_if`.
- Do not turn small extras into items: styling, wording, other examples, install steps.

When a page has frontend tabs, use the one in the file name (`react__`, `vue__`, `angular__`, `react-native__`). Read several pages in one message and write several sheets in one message.

Final message: the number of sheets written, and any page you were unsure about in one line each. Nothing else.
