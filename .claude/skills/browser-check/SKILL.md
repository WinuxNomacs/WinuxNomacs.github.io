---
name: browser-check
description: Check a change to the site in headless Chromium - load the page, run the tour to the solar system or the Earth up close, pick bodies, read the markers and captions, take screenshots and catch console errors. Use before committing any change to docs/ that shows on the page.
---

# Browser check

`check.js` (next to this file) serves `docs/` on its own port, opens it in a fresh headless Chromium profile, goes
as far through the tour as asked, prints what the page shows at each step and saves screenshots. It exits 1 if the
page logged an error or a step timed out, and always stops its own server. Requests to github.com are answered
locally, so clicking the title (the coin's jump and redirect) sends nothing out.

## Running it

It needs Playwright with its Chromium. Point `PW` at the `playwright` module (where it lives on this machine is in
Claude's memory; without `PW` it falls back to `require('playwright')`). Put the output in the session's scratchpad:

```sh
PW=<path>/node_modules/playwright node .claude/skills/browser-check/check.js --out <scratch>/bc --stage solar --pick all
```

Options:

- `--stage landing|solar|globe`: the landing page; the solar system once the tour has reached the Earth; the Earth
  up close (after the dive).
- `--view desk|phone`: 1100x750 or 390x844.
- `--reduced`: "reduce motion" on (the tour cuts instead of flying; nothing should animate).
- `--pick "Mars,Sun,James Webb"` or `--pick all`: at the solar stage, pick each body by its name button and print
  its marker text and the screen-reader status. A wrong name lists the real ones.
- `--click "<selector>"`: at the stage, click this (a layer button, a label); repeat it for several clicks.
- `--eval "<expression>"`: print a value from the page at the end (a class, a computed style, a canvas size).
- `--wait <seconds>`: wait longer, then take one more screenshot (to see something move).
- `--frames <n>`: take n screenshots `--wait` seconds apart (printing `--eval` at each), to follow something moving.
- `--port <n>`: when running two at once, give each its own port.

A full tour takes about 30 s (about 10 s with `--reduced`). Desktop and phone runs can go in parallel on two ports.

## What to do with it

1. Run the stages the change touches, at both views, and with `--reduced` when it adds or changes motion.
2. Read the printed text: the markers, captions and status must say what the change intends.
3. Open the screenshots and look at them (overlaps, text off screen, the layout on the phone).
4. `errors []` and exit 0, or report what failed with its output.
5. Delete the output folder when done.

For something it doesn't cover (a frozen animation frame, a hover, a key press), copy `check.js` into the scratchpad
and add the step there; if the step will be needed again, add it to `check.js` as an option instead.

Headless Chromium draws WebGL in software at about 30 fps, so judge speed and smoothness on a real GPU, not here.
