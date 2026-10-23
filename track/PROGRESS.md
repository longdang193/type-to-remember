# Progress

| Phase | Status |
|---|---|
| 0 Scaffold | Done 2026-10-22 |
| 1 Content pipeline, line-by-line, session logging | Done 2026-10-22, awaiting review |
| 2 Trigger, pre-session bar, settings, opt-in | Done 2026-10-22, awaiting review |
| 3 Dashboard and heatmap | Done 2026-10-22, awaiting review |
| 4 Sidebar picker | Done 2026-10-23, awaiting review |
| 5–9 | Not started |

## Phase 1 checks
- `npm run build`, `npm run lint`, `npm test` (147 tests) pass.
- Real Obsidian 1.14.4 on macOS, isolated scratch vault, release files only:
  - command opens the practice view; typing, mistakes, backspace, Esc pause, Tab restart all behave;
  - a full session saved one summary to `sessions/2026-10.<deviceId>.json`; a second session appended; the first was untouched;
  - closing the tab mid-session saved the partial session;
  - notes were byte-identical before and after (SHA-256);
  - 5,000-word note: 100 chunks, first input in 18 ms, slowest keystroke 1.2 ms;
  - short note shows "Not enough text to practise"; renaming a note mid-session and unloading the plugin gave no console errors;
  - light and dark themes checked by screenshot (two community themes not yet tried).
- Not covered: Windows, Linux, mobile, IME input, community themes, real (not scripted) typing speed on a physical keyboard.

## Phase 2 checks
- `npm run build`, `npm run lint`, `npm test` (194 tests) pass.
- Real Obsidian 1.14.4 on macOS, isolated scratch vault, release files only:
  - bar renders; clicking a chip applies it, restarts the session and persists to `data.json`;
  - 15 s preset: countdown from 0:15, ended at 15 s, summary `time-15`; 25-word preset ended at exactly 25 words;
  - headings, tables and code toggles change the typed lines as expected;
  - opt-in detected by property and by inline tag; menu shows "Type to remember" under more-options only, and "Add to type to remember" only for notes not opted in;
  - the Add action changed only one line (`type-to-remember: true`) in a note with frontmatter, created a minimal block in a note without, and left other notes byte-identical;
  - settings tab renders natively, edits persist across a reload and reach the open practice bar; an invalid day start shows a validation message;
  - bar collapses and disables while typing, enables on pause, re-expands on results; real key events sent for typing, Esc and Tab;
  - no hard-coded colours in `styles.css`; light and dark screenshots; clean unload.
- The three-dot menu was tested by triggering `file-menu` with a stub (macOS native menus are not in the DOM), so the click path through a real native menu is untested.
- Not covered: Windows, Linux, mobile, IME, community themes.

## Phase 3 checks
- `npm run build`, `npm run lint`, `npm test` (272 tests) pass.
- Real Obsidian 1.14.4 on macOS, isolated scratch vault, release files only, with a seeded 14-month history in two device files:
  - every one of the 70 active calendar days matches an independent computation of minutes, words and chunks; days either side of month and year ends are correct; days outside the range are absent; a day with only a non-qualifying session is blank but listed with a badge; a session present in both device files counts once;
  - header tiles match the independent values (streak 8 with the freeze, 5 without, longest 40, 54 minutes this week; 1 h 33 min with a Sunday week start);
  - metric and range toggles, tooltip text and placement, day list, note link (opens the note), missing note label, keyboard navigation (real key events: arrows, Home, End), empty state;
  - a real practice session (real key events) updated an open dashboard: streak 8 to 9, today's cell lit;
  - 2,739 sessions in 96 files: full reload and render 175 to 340 ms, metric switch 16 ms, 28 MB heap;
  - light and dark screenshots; no colour literals in `styles.css`; clean unload with the dashboard open (no console output, tooltip and ribbon icon removed).
- Not covered: Windows, Linux, mobile, community themes, behaviour with very long histories (years of daily use), and sessions arriving from another device while the dashboard is open (they appear on refresh or focus only).

## Practice view styling change (after Phase 3)
- Red letters without a box or underline; every space a centre dot (wrong spaces red); input exactly as wide as the prompt line, monospace, characters aligned column by column (measured: prompt text and input text start and end at the same x, 9.63 px per character).
- Checked in light and dark themes in the real app with real key events. Build, lint and 272 tests pass.

## Typing line position (after Phase 3)
- New setting `inputPosition` (under the active line, or below all lines), in the settings tab and the bar's gear panel (always enabled, never restarts the session).
- Real app, real key events: both layouts align the typed text with the active prompt line (same start and end x); switching mid-line kept the typed text, accuracy and focus; an external settings change redrew the lines and kept the typed text. Build, lint and 273 tests pass.

## Phase 4 checks
- `npm run build`, `npm run lint`, `npm test` (333 tests) pass.
- Real Obsidian 1.14.4 on macOS, isolated scratch vaults, release files only, real key events for keyboard checks:
  - the picker opens in the left sidebar and lists only opted-in notes (property or tag); notes appear and disappear live when opted in or out;
  - a click on a heading practises only that section (tab "Type: Networking > TCP", one chunk); a multi-select across folders runs one combined session, in tree order, saved as `multi` with both note paths;
  - folder checkboxes show none, mixed and all; short notes are disabled; the footer states size and estimated time;
  - New and Updated filters (an edit to a practised note marks it updated); search by name, path and heading; empty states;
  - rename of a note and of a folder, and deletion of a note and of a folder: tree, selection, expansion, open practice tab and rename log all follow; practised status survives a rename; the dashboard shows the renamed note as a working link and the deleted one as missing;
  - keyboard: single tab stop, arrows, Right and Left to expand, collapse or move to parent, Space to tick, Home and End;
  - integrated run with console and settings-write hooks: no errors, no settings writes; clean unload with the picker and dashboard open;
  - dark theme; no colour literals in `styles.css`.
- 5,000-note vault (4,800 opted in, 100 too short, 200 not opted in): first rows in 74 ms; background loading of all 4,800 notes in about 0.85 s with no long tasks and a worst frame gap of 20 ms; a filter opening 5,350 rows renders in 48 ms with 26 DOM rows; jumping through the whole list at most 22 ms per jump; search about 200 ms (150 ms of it debounce); ticking a folder a few ms; starting a 2,444-note session 35 ms; heap about 90 MB.
- Not covered: Windows, Linux, mobile, IME, screen readers (ARIA tree roles are set but untested with assistive tech), community themes, a restart of a very large vault (the index is not saved between restarts), renames made while Obsidian is closed.
- Unexplained: in one earlier test run the content toggles (headings, quotes, callouts) ended up off in the scratch vault. I could not reproduce it: a replay with a hook on every settings write, and the full 5,000-note run, wrote no settings. Its visible effect (practised notes reading "updated") is the known chunk identity limitation.

## Wide prompt lines (after Phase 4)
- 367 tests pass (width layout, re-flow rules including narrowing mid-line, exact word-limit finish, settings validation). Real app, real key events: lines fill the pane (about 96 characters at 1352 px with a 4-character right gap), narrowing mid-line re-cuts the active line and keeps the typed text, widening and sidebar toggles re-flow by themselves, "Short lines" and "Fit window" chips switch correctly, maximum length and end space work, a 25-word session ends at exactly 25 words, the overflow guard pulls lines in when characters are wider than measured. Not covered: Windows, Linux, IME, fonts other than the default monospace.

## Redesign (after Phase 4)
- Left picker removed; right-sidebar note panel and home-page Practise section added; one practice tab enforced (verified: two starts, one tab). 367 tests, lint and build clean. Not yet done: auto-pause when hidden, Start on current heading, queue, spec/doc updates, Windows/Linux checks.

## Queue
- Core, log, service, home tab, commands, panel buttons and optional mirror built. 389 tests. Real app: queue order, a queued-for-recall note excluded, finish recorded after a qualifying session, resting until the next week, notice with Practise next, notes untouched with mirroring off and status properties written with it on. Not verified: sync merge across two real devices, light/dark theme, Windows/Linux.
- Queue dates and two-way done flag: 404 tests. Real app: scheduled, overdue and numbered notes list in the right order; marking done in YAML finishes a note ("marked done"), setting it false after the grace period starts it again. Harness note: the launch script's trust-prompt reload creates a second device id, so two queue files appear in the scratch vault; reading merges them.

## Phase 5 (random practice)
- 435 tests then 437 (pool, weights, modes, bag, draw, presets). Real app on a 2,000-note synthetic vault: pool size 1880 (1920 opted in minus 40 too short), include/exclude-wins, each mode draws in a few ms and stays in the chosen folder, six chunks from three notes, preset followed a folder rename, random session logged with source random and counted, Another one works, one practice tab. Not verified: tag filters in the app (unit tested), non-opted-in notes in the pool, two devices, light/dark, Windows/Linux.

## Phase 6 (spaced repetition, Fade and Hint)
- 477 tests (grading boundaries, SM-2 ladder, replay order independence and 50,000-chunk speed, strength, due lists, level suggestions, hint text, session completed/level/recall, schedule weights, queue auto). Real app: a session moved to 5 days ago gave due 1, 4 days overdue, strength 59% (0.9^5); Practise due notes selects the chunk; Hint prompt shows first letters at full width; Fade fades typed letters and keeps mistakes; a Hint session saved level 3 with recall 0.993; a partial Fade session saved completed false and is ignored; strength bar and filters on the Practise tab. Not verified: queue auto and schedule-weighted random in the app, two devices, light/dark, Windows/Linux.

## Queue table
- 497 tests (rows, sorting, filtering, shift-sort, CSV, saved view). Real app with 40 queued notes: sorting both ways with aria-sort, shift-sort ranks, search, state filters (Scheduled 5 of 40, Overdue found the one overdue note), columns, bulk skip, bulk remove (property removed from the note, tags kept), view persisted across reload, search no longer lost to a refresh. Not verified: clipboard copy, themes, very large queues.

## Release-readiness pass (before a first release)
- Dark theme checked on the Queue table, Random tab, a Fade session and the note panel. Light theme checked earlier on every other screen. Plugin disabled and re-enabled with no console messages and no plugin elements left in the page. README intro updated. Still to do before publishing: a second-device sync test, Windows and Linux, README screenshots, version decision (0.1.0), creating the public GitHub repo (needs owner approval).

## UI redesign
- Design layer and components added; Queue, Random, Practise, Overview, practice view and note panel restyled; checked in light and dark in the real app (before and after screenshots). 497 tests unchanged. Still to do: accessibility review skill pass, token documentation, narrow-width check, heatmap and results polish.

## Phase 7a (typing styles: frame and stage, Word box)
- 531 tests (word session: commit, backspace, accuracy, WPM, presets, restart, weak words, summary contract; settings). Real app: Word box wraps, current word tinted, typed word in the input, a full 51-word session with one wrong word saved as mode words (99.7%, weak word noted) and shown on the results; the Lines style after the refactor (Fade, dotted typing line, line-end space, focus) unchanged. Not verified: Word box in dark, IME in the Word box, narrow widths, Windows/Linux.

## Phase 7b (Race)
- 549 tests (strict word rules, chunk progress, pace maths, settings). Real app: lane, pace marker, blocked space with red input, fix and finish, saved as race, automatic pace from earlier races, results note. Not verified: dark, narrow widths, IME, Windows/Linux.

## Phase 7c (Key drill, keyboard view)
- 575 tests (key recorder, combining, heat, vocabulary, drill builder, drill chunks, both sessions' weak keys, drill excluded from the schedule). Real app: weak key recorded and shown, keyboard card, drill from notes, saved as a drill with an empty note path, day panel label. Contrast audit clean after two fixes. Not verified: a very large vault, Race drill, narrow widths, Windows/Linux.

## Width and per-style options
- One width setting for every style, options shown only where they apply; measured per style in the real app. 575 tests unchanged.

## Defaults and plain spaces
- Default style/length/level/width labelled in settings; spaceMarker setting (dot or plain space) with a gear-panel row; applied live in all styles; wrong spaces shaded when plain. 577 tests.

## Lines style text matches Race
- Larger text and word spacing; width layout counts spaces as 1.5 cells; alignment measured.
