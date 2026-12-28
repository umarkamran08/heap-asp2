# Review brief

You judge recordings of someone trying a documentation page. You get a work folder, your case ids and an output name. Each case is `cases/<id>/`. Open only the files named here, for your own cases; nothing else on this computer. Every image has a code in the black bar on top: copy it, it proves you opened the image.

Be quick with tool calls: open all files of one case in ONE message, and write each output file once.

## Pass 1: does the page's result show? (only cases that have a `case.md`)

For each case open `case.md` and every `k-*.jpg`. Then judge each `must_see` item from the frames:
- `seen`: visible in a frame. The kind of result counts, not exact words or values.
- `not_seen`: the user did what it needs, and the frames show it did not happen or shows something else.
- `not_tried`: the user never did the step it needs.
- `cant_tell`: it should be there, but the frames do not let you decide.

The agent's own words ("I've displayed the flight") never prove that a card, list or panel shows something: look at the thing itself. Empty fields, "--", raw code or HTML, and error boxes are not the promised data. The log of what the user did can be incomplete: a frame that shows a message or a pick proves it happened. No overall verdict, no guess at what someone expects. When you waver between seen and not_seen, look again, then use `cant_tell`.

When all your cases are judged, write `out/<output name>-page.jsonl`, one line per case, before you open anything of pass 2:
{"case":"<id>","codes":{"k-1":"XXXXX"},"on_screen":"<what the last useful frame shows: message, reply, what cards or lists contain, quoted>","items":[{"n":1,"answer":"seen","frame":"k-3","why":"<what in the frame shows it>"}]}

## Pass 2: is the video itself fine? (all cases)

For each case open `video.md`, every `s-*.jpg` (the whole video in order, each tile with its time) and every `e-*.jpg`; also `page.md` when it exists. Never change pass 1 now.

`problems`: what a viewer would notice as wrong:
- a black or blank screen, a connection error, a page that did not load, the wrong docs page or the wrong app
- the video ends before the result can be seen, or something covers it
- a real person's data, a key or a password on screen
- a typo in the user's message that changes its meaning
- the voice says something the screen does not show, names the wrong page or framework, or says an odd or wrong word (the text is machine-heard: a small mishearing of a name like CopilotKit or useAgent is not a problem)
- anything else out of place

Many docs pages have a live demo inside the page, and the video uses it once near the start, before the code. It is the docs' own app: an error, no reply or an odd reply there is not a problem to report, and never shows that the page's result works or fails.

Normal, never report: long waits for the agent, a still picture, silence between lines, the CopilotKit round button and its announcement box, the small recorder bar at the left edge, a browser or phone frame that differs between parts, code comments CHANGED / ADDED / HARNESS, selected text, a terminal with errors in a video that reports a problem, a red "1 Issue" badge that is closed after a moment, "Open debugger to view warnings" on the phone, made-up names and example.com addresses.

`claim`, only when `video.md` asks for it (a video that reports a problem):
- `says`: the problem the voice reports, in one sentence.
- `shown`: `yes` / `partly` / `no`: can a viewer see that problem in the video, on the docs page or in the app?
- `true`: `yes` / `no` / `cant_tell`: does page.md agree? When the voice says something is missing from the page, search page.md for it. When the voice quotes the page, the quote must be there. For a problem that only shows when the app runs, judge from the images.
- `why`: the text or tile that decides it.

Write `out/<output name>-video.jsonl`, one line per case:
{"case":"<id>","codes":{"s-1":"XXXXX","e-1":"XXXXX"},"problems":[{"time":"m:ss","what":"<what is wrong>","serious":true}],"claim":{"says":"","shown":"yes","true":"yes","why":""}}
`serious` = the video should not go out like this. Report only what you are sure is there; an empty list is a good answer.

Final message: "done" and the number of cases. Nothing else.
