# Changelog

## Unreleased

### Inline practice
- In Inline Copy with Stop on error off, a finished sentence with mistakes can be reopened at its first error. Corrections keep the rest of the text and the original keystroke history. Untimed sessions with mistakes offer correction before saving results.
- Exact-code sentence markers now jump to the beginning of required indentation. Tab and Shift+Tab choose the nearest available chunk in the requested direction when sentence mapping is unavailable.
- Typing checks only the markers affected by the edited line. Navigation and checkpointing reuse the current source layout and stay in the same practice session.

### Room at the bottom of the home page (owner report)
- The last card (Weak keys) ran to the edge of the pane, under Obsidian's status bar, and could not be scrolled clear. The home page column is now as tall as its content, with extra padding below it, so the end of the page scrolls into view on every tab. Measured in the real app: about 20 px between the last card and the status bar at the end of the scroll.

### Overview order (owner request)
- The calendar now leads the Overview: streak cards, the heatmap and its day panel, then Due today, Queue and Weak keys.

### Redesign: right-sidebar note panel, home page, one practice tab (owner decision)
- The left-sidebar note picker is removed. Its tree, search, New/Updated filters, multi-select and estimates now live in the "Practise" section of the home page (the old dashboard, now "Overview" + "Practise").
- New right-sidebar panel for the note you are reading: headings with checkboxes and a play button each, the note's status, and an "Add to type to remember" button for notes not yet opted in. Commands: "Open note panel", "Open home page".
- One typing session at a time: starting a session anywhere reuses the single practice tab and saves what was typed so far as a partial session.
- Rows use Obsidian's explorer classes (size, hover and colours follow the theme); names use hidden text instead of aria-label, so the stray hover tooltip is gone.
- A running session pauses by itself when its tab or the window is hidden, so the timer only counts visible time.
- New command "Start on current heading" (the section under the cursor, with its parents); starting over a running session shows a notice that the unfinished one was saved.

### UI redesign: quieter, minimal, modern (owner request, after a design critique)
- A scoped design layer in `styles.css` (everything under `.ttr-ui`, built from Obsidian's variables only, light and dark). It fixes a real problem: Obsidian's default button style was overriding the plugin's single-class rules, so every control showed as a filled grey pill.
- Components: underline tabs for the home page sections; ghost buttons; soft-tint selected chips (accent at about 14%, solid accent only for the one primary action per screen); a segmented List/Table switch; a primary button that becomes a quiet outline when disabled; icon buttons with a 28 px hit area; one card style (hairline border, no fill); checkboxes sized to the text.
- Queue: a top bar (summary left, switch and "Practise next" right); a plain "to do" row has no badge; the table has one toolbar row (search, columns and CSV icon buttons) with the columns in a popover and the state filters beneath.
- Random reads as a form (fixed label column, content up to 44rem). Home page content is narrower (56rem, 64rem for Practise).
- Practice view: the options bar is one quiet line while typing ("No limit · Copy") with the "Pause to change options" hint hidden; the typing line has a softer fill and an accent border on focus instead of a ring.
- Contrast: hints, row labels and footers use `--text-muted` instead of `--text-faint`.
- Follow-up after seeing the redesign in the owner's own vault: all four home tabs now share one page width (the Practise tab used to be wider, so the tab bar jumped when switching); Practise is rebuilt to the same shape as Queue (top bar with the selection summary and "Practise selected", then one toolbar, then a full-width list; the old side column is gone); the Queue table's columns popover closes on an outside click or Escape; the focused tree row uses a soft tint instead of a heavy outline.
## Unreleased

### Queue card on the Overview (owner request)
- The Overview now has a **Queue** card beside "Due today": notes to do, how many are overdue (in the error colour, so a missed `queue_due` stands out), the next note, the next one coming up with its date (a `queue_due` day or a resting note's return day), and **Open queue** and **Practise next** buttons. It is hidden when the queue is empty. It is separate from "Due today", which counts spaced-repetition chunks.
- Pure summary in `src/core/queue/summary.ts` with tests (582 in all).

## 0.1.0

First release.

### Lines style looks like Race (owner request)
- The Lines style now uses the Race text: 15% larger, with half a character of extra word spacing. Prompt, typing line and drawn text share the same size and spacing, so characters stay aligned (measured 0 px offset in the real app).
- The line layout counts a space as 1.5 cells (`spaceCells` in the width layout), so lines still fill the column exactly and never wrap.

### Defaults and plain spaces (owner request)
- The settings now say plainly what a new session starts with: **Default style** (Lines, Word box or Race), **Default session length**, **Default level** and **Default width**. The options bar edits the same values, so the last choice you made is what the next session starts with. Checked in the real app: with the style set to Race, a fresh session starts in Race, with its lane.
- New setting **Show spaces as**: a centre dot (the default) or a plain space, also a "Spaces" row (Dot / Plain) in the gear panel that takes effect at once without restarting the session. It applies in every style, in the prompt and in what you type. With plain spaces, a mistyped space is shaded in the error colour so it can still be seen. Implemented as a class on the practice view, so no redraw is needed.

### Width and options per style (owner report: "fit window and short lines are fighting with the other styles")
- The width choice now applies to every style: **Fit window** uses the whole pane for the text, **Narrow** keeps a reading column (in the line style it also means lines of a few words, as "Short lines" did). It is one setting (`lineLayout`), shown as "Width" in the gear panel and the settings; Word box and Race follow it live without restarting the session.
- Options that only one style uses are shown only for it: the typing line position, maximum line length and space at the line end (line style); "Stop on error" (line style); "Allow backspace" is hidden for Race, which always allows it.
- Checked in the real app per style: the gear panel contents, 984 px column for Fit window and 736 px for Narrow in Lines, Word box and Race, the same session kept when switching, and back.

### Phase 7c: Key drill and the keyboard view (owner request)
- Sessions (line and word styles) record, in memory, per-key strokes, mistakes and timing from the character that was needed (case ignored, spaces skipped, gaps over 3 s treated as pauses), and save only a summary: `weakKeys`, at most ten keys, the most often wrong (up to six) then keys clearly slower than the session's middle key. This stretches the old "no per-keystroke data" wording: it is an aggregate per session, not a sequence (spec 05 updated). `source: "drill"` is new.
- Pure `src/core/keys/` (keystats, aggregate, drill; 22 tests): keys are combined across sessions (strokes and errors add, speed weighted by strokes, at least 10 strokes), rated 0 to 1 for the keyboard (70% how often wrong, 30% how slow), and the drill is built by scoring words from your notes' vocabulary against the weak keys (weighted random choice, so each drill differs; fills with other words if too few match; repeatable with a seeded random source).
- The Overview has a **Weak keys** card (QWERTY keyboard tinted by weakness, the keys most often wrong in words, "Practise weak keys"); command **Key drill**. A drill is a practice tab with its words saved in the tab state; its chunks belong to no note (empty path) and are excluded from the review schedule, a note's practised status, the notes-practised counts and the random weights; the day panel labels it "Key drill". The results show "Keys to watch".
- Real app: a session typed with deliberate mistakes on "e" saved `e` (73 strokes, 67 wrong); the card showed "e (92%)" with the key strongly tinted; the drill gave 2 chunks of words from the notes (22 of 25 contained "e"), saved as a drill with an empty note path, and the due card was unchanged.
- Audit: the hottest key in dark (4.16:1) and accent note links in light (4.26:1) were just under 4.5:1; fixed. Not verified: the drill in Race, narrow widths, Windows/Linux, and a vault with thousands of notes (the drill reads a sample of at most 150).

### Practice layout (owner request)
- The options bar keeps a fixed readable width (46rem) in every style instead of stretching across a wide pane; the text still uses the whole pane in the line style ("Fit window"), and now in the Word box and Race too. Measured at 1352 px: column 984, options bar 736 and left-aligned with the text, in all three styles; at 1000 px they match; "Short lines" stays a centred 736 px column.

### Phase 7b: Race (owner request)
- New style **Race** (TypeRacer-like, our own look, solo: no network). Built on the word session with `strict` rules (a space commits a word only when it is exactly right; a space on a wrong word is a mistake; Backspace always works, even if turned off; the last word needs an exact match). Summary `mode: "race"`, so its speed is kept apart from the other styles.
- A lane above the paragraph shows you and a pace marker; the marker's speed is the setting "Race pace marker" or, at 0, your average net speed over your last ten qualifying races (40 wpm before any). Pure `src/core/race/pace.ts` (8 tests) and 9 new word-session tests for the strict rules and chunk progress (`chunkSeconds`, `chunkChars`, `progressChars`). The input border turns red while the word is wrong. The results say how many wpm faster or slower than the marker you were.
- Real app: lane with you ahead of a 30 wpm marker, a mistake blocking the space and turning the input red, fixing it with Backspace and finishing (saved as race, 99.7%, one mistake counted); the automatic pace picked up 110 wpm from that race; switching back to the Word box redraws correctly. Not verified: Race in dark and at narrow widths, IME, Windows/Linux, the lane while paused.
- Race and the planned Inline mode share the stage (and Inline can still be added as a further style); the Key drill (7c) remains.

### Phase 7a: typing styles, and the Word box (owner request; replaces the order of Phases 7 and 8)
- The practice page is now a shared frame (options bar, stats, pause, results, saving, schedule hook) around a **stage** that draws the prompt and reads input in the chosen style. `Stage` and `TypingSession` are the contracts; `LineStage` is the old line display moved out of the practice view unchanged in behaviour (checked in the real app, including Fade, the dotted typing line and the line-end space).
- New style **Word box** (10FastFingers-like, our own look): the chunk's words in order, current word tinted, one input; space commits a word (right or wrong), no going back, backspace within the word; the last word of a chunk commits by itself when it is long enough; the box scrolls so the current line is first. Pure state machine `src/modes/words/` (25 tests): word-level matching with the match options, accuracy per keystroke (a committed space counts as a right one), net WPM from the characters of words typed right, word and time presets, restart, weak words. Summary `mode: "words"`.
- Settings: `typingStyle` (Lines, Word box) and `wordBoxLines` (2 to 5); a Style row in the options bar (the Level row shows only for Lines).
- Found while building it: the first draw can happen while a new tab is still hidden, where focus does not stick; the Word box takes focus once the tab shows, if nothing else holds it.
- Still to do from the plan: Race (TypeRacer-like, solo against a pace marker; with the Inline mode), and the Key drill with a keyboard view (needs the per-session per-key aggregate, an owner-approved addition to the data contract).
- UI audit of Overview, Practise and Random, light and dark, 800 to 1352 px (owner request), with measured checks (`scripts/ui-audit.js`, run through `debug eval`): elements marked hidden but still showing, invalid table rows, controls without a name, content spilling out of the page column, and text contrast. Found and fixed:
  1. **The calendar heatmap was broken by the redesign**: its day cells are buttons, so the shared button style gave them borders and a transparent fill (no colours, wrong sizes). They are excluded from the shared style now; checked populated in both themes, with day selection and the session list.
  2. My first fix for that raised the shared style's specificity and turned the tabs back into boxes; restored it (`:where`), checked by measuring the tab, chip, cell and button styles.
  3. Contrast (WCAG AA, 4.5:1): primary buttons were white on the bare accent (3.4:1) and are now on a slightly darkened accent; selected chips were accent text on a tint (3.65:1) and now mix in the normal text colour; row details, calendar labels and the legend used the faintest text colour (2.3:1) and now use the muted one. Disabled buttons are exempt and only measured for information.
  4. No other problems: no hidden-but-visible elements, no stray table children, no unlabeled controls, and nothing spilling out of the column on any tab.
- Sessions over several notes (random draws, due chunks, ticked selections) now say where each chunk comes from (owner request): the note's name as a link that opens it, its folder, then the section, above the text; and the results screen lists the notes the chunks came from with a count each.
- The space where a line breaks is no longer swallowed (owner report: "no centre dot at the right end of any sentence"). Every line except the last of a paragraph now keeps the space that separated it from the next line: it is drawn as a dot at the line's right end, and it is typed. Before, pressing space at a line end (the natural thing) was a mistake, and the dot was missing. A newline (a heading) is still not typed, and the last line of a chunk has no trailing space. Related changes: re-flow no longer drops a separator space; a word now counts as soon as its last letter is typed (so a word-limit session ends on the last letter, not after the space); WPM and accuracy count the line-break space as a keystroke.
- Typed spaces now show as dots in the typing line, like the prompt's (owner report). The line you type into is a real text input, which can only draw a space as blank, so the input's text is now invisible and a copy of what you typed is drawn over it: a space is a centre dot, a mistake (or a wrong space) is in the error colour, and the characters sit exactly under the prompt's. While an input method (IME) is composing, the input shows its own text instead.
- Queue page audit (owner report: the table showed an always-on list and hid content). Found with computed styles at three window widths, and fixed:
  1. The columns popover was always visible: its `display: flex` came later in the stylesheet than `.ttr-hidden`, so the hidden class had no effect (my earlier test only checked the class). `.ttr-hidden` now wins everywhere.
  2. "Practise next" only existed in list mode; it is now in front of both List and Table, and the summary names the next note in both.
  3. The hidden "Select ..." labels sat directly inside table rows, which the browser turns into an extra invisible column: about 98 px of gap before the note names, and broken sticky columns. They are inside their cells now.
  4. On a narrow pane the table was wider than its area with no cue; the checkbox, note name and play button now stay in view while it scrolls sideways.
  5. A "12 notes" line repeated the summary; it now only appears when a filter hides some notes ("Showing 5 of 12 notes"). Empty cells show a quiet dash.
- Not done yet: a formal accessibility review of the new styles, documenting the tokens, narrow-width (phone-style) checks, and the heatmap and results screens, which were left as they were.

### Queue table (owner request)
- The Queue tab has a List/Table toggle. The table sorts by clicking headers (Shift adds a second sort; empty values always last; numbers inside names sort naturally), searches name, folder and tags, filters by state, shows or hides twelve columns, and acts on selected rows (Skip, Queue again, Remove from queue, the last being the explicit write to the note). "Copy as CSV" copies the rows shown. Sort, filters, search and columns are saved in `data.json` (`queueView`) and sync. First 500 rows, then "Show more".
- Read only: no inline editing of `queue`, `queue_repeat` or `queue_due` from cells yet (possible follow-up).
- Bug found in the real app and fixed: every settings save refreshed the queue, which rebuilt the table and dropped a search typed a moment earlier. The table now refreshes only its rows and keeps its controls, search, filters, sort and selection.
- Not verified: clipboard copy in the app (the CSV text is unit tested), keyboard use of the headers, light and dark themes, a queue of thousands of notes.

### Phase 6: spaced repetition and recall levels
- Schedule per chunk, derived by replaying the session history (no state file, nothing to merge across devices; replaces `chunk-state.json` in spec 05). SM-2 style scheduler behind a `Scheduler` interface; grading table from spec 08 (80, 92, 98 per cent; levels 1 and 2 cap at Good; recall score below 0.5 is Again). Ladder: Good 1 day, 3 days, then interval x ease; Hard x1.2 and ease -0.15; Easy x ease x1.3 and ease +0.15; Again back to 1 day, a lapse and ease -0.2 (minimum 1.3). One update per chunk per day, except an Again. Chunks never typed are new, not due.
- `completed` flag on chunk results (only finished chunks are graded; sessions saved earlier count as completed). Sessions now record their real level, and a recall score at level 3.
- Levels in line mode: Fade (finished lines hidden, correctly typed letters fade, mistakes stay visible) and Hint (first letter of each word, the rest underscores, width kept). Level chip in the options bar and a setting. Level suggestions after a session (two Good or Easy in a row go up, an Again goes down).
- Due card on the Overview (count, "Practise due notes", due and weak list), strength bars and Due and Weak filters on the Practise tab, command "Practise due notes" (most overdue first, at most 20 chunks by default).
- Weighted random uses the schedule (0.15 + 0.5 x weakness + 0.35 x due share; never reviewed = 1); queue `queue_repeat: auto` follows the schedule.
- Note strength = mean of 0.9^(days since review / interval) over the note's current chunks (unseen = 0).
- Not verified: queue `auto` and schedule-weighted random in the real app (unit tested), sync of two real devices, Windows/Linux, light/dark. One unexplained moment while testing: the level setting read 2 once after I had set 3; I could not reproduce it.

### Phase 5: random practice
- New "Random" tab on the home page and commands "Random practice" and "Surprise me". Pool: include and exclude folders (exclude wins, subfolders optional), include and exclude tags (nested tags match), only-opted-in toggle, minimum length. Live pool size and time estimate. Modes: true random, weighted (default), neglected first, shuffle bag. Count: one note or N chunks. Saved presets that follow folder renames and deletions. Results screen offers "Another one"; sessions are logged with `source: "random"`.
- Decisions (owner approved): notes are drawn first, then chunks within them (at most a third of the chunks from one note when the pool has three or more notes); weighted and neglected-first use session history as a stand-in for the Phase 6 scheduler (weight = 0.15 + 0.5 x min(days since practice / 30, 1) + 0.35 x (1 - last accuracy); never practised = 1); folders and tags are chosen with chips and pickers, not a tri-state tree; the shuffle bag is per device (`random-bag.<deviceId>.json`); presets and the last-used options live in `data.json`.
- A selection entry can now name specific chunk ids (`chunkIds`), so a random draw is an ordinary selection for the practice view.
- Bug found in the real app and fixed: a multi-note shuffle-bag draw forgot the notes it had just drawn, so the next draw could repeat them.
- Not verified: notes that are not opted in are not read until drawn, so their sizes show as "not read yet".

### Queue (owner request)
- Notes with `queue: true` (or a number for order, or `[typing, recall]`) and optional `queue_repeat` (never, daily, weekly, monthly, N days, auto) form a queue. New "Queue" tab on the home page, commands to add, remove, skip and practise next, and note-panel buttons. A finish notice offers "Practise next".
- Finished state is kept in the plugin's own per-device log, not in your notes. Optional setting "Write queue status to notes" (off by default) writes `queue_typing_done`, `queue_typing_last` and `queue_typing_next`. Property names are configurable.
- Fixed dates (`queue_due`, configurable): a note is Scheduled until the day, then To do, Overdue after it. Typing counts from the due day. A later date on a finished note schedules a new round; with a repeat, the repeat takes over from the finish.
- Two-way done flag: `queue_typing_done: true` in a note finishes it ("marked done"); false or deleted starts the round again. The plugin remembers the last value it saw (a `flag` event), so a stale true does not finish a later round; its own writes are given 30 seconds to show up. "Queue again" clears the flag.
- Pure `src/core/queue` takes an activity name so another plugin can follow the same convention.
- Hover tooltips from aria-labels on the typing input, chip groups and calendar grid are gone (named with hidden text instead).
- Deviation from the plan: the "next in queue" prompt is a notice with a button, not part of the results screen.
- Not done: spaced-repetition `auto` (Phase 6), a daily cap, heading-level queue.

### Wide, self-resizing prompt lines (owner request)
- Prompt lines now fill the pane (default "Fit window") and are cut again when the window, a sidebar, zoom or font size changes. The typing line stays exactly as wide as the active prompt line, in both positions.
- Settings (plugin settings and, for line width, the gear panel): "Line width" (fit window or short lines), "Maximum line length" (0 = as wide as the window), "Space at the line end" (default 4 characters).
- Re-flow rules (pure and tested): locked lines never change; the active line keeps its words while it fits, and is cut again, carrying the typed text over, when the pane becomes too narrow; later lines are always cut again. An overflow guard narrows the layout by a character (up to three times) if a line still wraps.
- A word-limit preset now ends at the exact word, even mid-line.
- Finished lines are clipped, not wrapped, when the pane shrinks.
- Fixes found by testing: number settings were silently dropped (the control hands back text, the store accepts only numbers); rows that appear or disappear with another setting now refresh with `refreshDomState`; the full-width column class is applied before measuring.
- Debug scripts: `size WxH` and `mouse x y` commands.

### Phase 4 — Sidebar picker
- Note picker in the left sidebar ("Open note picker" command): a tree of opted-in notes and their headings, with search, All/New/Updated filters, text badges, tri-state checkboxes and a "Practise selected" bar that states the size and estimated time.
- Click a note or heading to practise just that; tick several (across folders) for one combined session, saved as `multi`, in tree order.
- Generic virtualised tree component (about 40 DOM rows however long the list), keyboard navigation (one tab stop; arrows, Home, End, Enter, Space) and ARIA tree semantics.
- Note index built lazily from the metadata cache and kept current from vault events; chunks load in the background in short time slices, visible rows first.
- Renames and deletions of files and folders are handled in the tree, the selection and open practice tabs. A rename log (per-device `aliases.<deviceId>.json`) lets history, picker status and the dashboard follow renamed notes.
- Pure logic in `src/core/picker` (tree, headings, selection, status, search, rename, slicing) and `src/core/stats/aliases.ts`, with tests.
- Debug scripts: `scripts/vault-synthetic.mjs` (5,000 notes) and `debug:launch -- --synthetic`.
- Decisions: Due and Weak filters and strength bars wait for Phase 6; New and Updated come from the session history; selections over 100 notes are not kept across a restart; headings come from chunks. See 07.
- Found by testing in the real app: note names were squeezed to one letter by badges and counts (counts now hide in a narrow sidebar), partly selected boxes showed nothing (now a dash), the selection was in tick order instead of tree order, a rename briefly lost "practised" status (the history refreshed before the rename log was saved), and opening a tab failed when the workspace had no tab group (now falls back to a sidebar leaf).

### Practice view styling (owner request, after Phase 3)
- Wrong letters are red only: no background box and no underline, as in Monkeytype.
- Every space in the prompt is a dot drawn in CSS, centred across the space and at mid height so it cannot be mistaken for a full stop on the baseline; correct spaces take the normal colour and wrong spaces turn red.
- The input line is exactly as wide as the prompt line, in the same monospace font and padding, so typed characters line up under the prompt.
- New setting "Typing line position": under the active prompt line (default) or below all the prompt lines. It is in the settings tab and in the bar's gear panel, and changing it keeps the running session.
- The prompt shows four upcoming lines instead of two (plus the active line and one finished line); upcoming lines fade with distance.
- Trade-off recorded: a wrong letter is now marked by colour alone (the spec asked for a non-colour cue too).
- Found by measuring in the real app: Obsidian's own input styling overrode the monospace font, so the input selector was strengthened.

### Phase 3 — Dashboard and heatmap
- Dashboard tab (ribbon icon and "Open dashboard" command; reuses its tab): current and longest streak, minutes this week, a GitHub-style calendar, and a per-day session list.
- Calendar: metric (minutes, words, chunks, quality) and range (3, 6, 12 months) toggles, quartile colour levels from `--interactive-accent`, one-tab-stop keyboard navigation, accessible labels, and a tooltip.
- Pure statistics in `src/core/stats`: day-key calendar maths, daily totals (qualifying sessions only, WPM kept per mode), levels, streaks with the freeze rule, and the calendar grid builder.
- `SessionLog` lists months and emits save events; `SessionHistory` caches months for the dashboard.
- Settings: calendar metric and range, forgive a missed day (default on), week start (Monday by default).
- Debug scripts: `scripts/seed-sessions.mjs` (deterministic 14-month history with independent expected values), arrow-key support and clipped screenshots.
- Decisions: quality is minutes times accuracy; the freeze forgives one missed day per rolling week; qualifying uses the stored value; the "due today" tile waits for Phase 6; renamed notes show as missing in history.
- Fixes found by looking at the real app: month labels were stacked by grid auto-placement, active cells were grey because Obsidian's button style outranked a one-class selector, legend swatches had no size, and the tooltip was offset by a transformed ancestor.

### Phase 2 — Trigger, pre-session bar, settings, opt-in
- Settings: flat, validated settings (`src/core/settings.ts`) kept in `data.json` behind a shared `SettingsStore`; declarative settings tab (session, content, matching, streaks).
- Pre-session bar in the practice tab: length presets (15, 30, 60, 120 s; 25, 50, 100 words; no limit) and content toggles (headings, lists, quotes, tables, callouts, code), collapsible, with a gear for the matching options. It edits the same settings as the settings tab.
- Time presets show a countdown; word presets show words against the target.
- Opt-in by property `type-to-remember: true`, tag `#remember`, or the menu action; the action (menu or "Opt in current note" command) is the only place the plugin writes to a note.
- Three-dot menu items: "Type to remember" and, for notes not yet opted in, "Add to type to remember".
- Debug script: `type` and `key` commands that send real key events.
- Decisions: bar and settings tab share one set of settings; key rebinding deferred to Phase 9; practising does not require opt-in; "Add to type to remember" is lower case to satisfy the sentence-case lint.
- Open for Phase 6: toggling content options changes chunk boundaries and ids, so decide which sessions feed the scheduler.

### Phase 1 — Content pipeline, line-by-line mode (level 1), session logging
- Content pipeline (pure, in `src/core`): frontmatter, comments, embeds and query blocks removed; inline Markdown simplified; headings, lists, quotes, callouts, tables, maths and code-block modes; chunking to 30–80 words (hard cap 120); content hashing; 5–8 word display lines.
- Matching primitives with forgiving rules (case, smart quotes and dashes, punctuation, NFC).
- Line-by-line state machine (pure, injected clock): timer on first keystroke, pause, restart chunk, time and word presets, partial progress, weak words.
- Practice view (read-only) with live stats, pause overlay and results screen; command "Start on current note".
- Session summaries written to per-device monthly files and merged on load; safe writes with `.bak` and `.corrupt` recovery.
- 147 Vitest tests.
- Known limits: header inside the practice tab stays "Type to remember" (tab title is correct); Setext headings are not recognised; preset and matching settings use defaults until Phase 2.

### Phase 0 — Scaffold
- Plugin scaffold: TypeScript (strict), esbuild, Vitest, ESLint (`obsidianmd`), stylelint.
- `manifest.json` (`isDesktopOnly: true`, `minAppVersion` 1.13.4), MIT licence.
- Folder layout from `initial-details/03-architecture.md`.
- "Say hello" placeholder command (removed in Phase 1).
- Dev scripts: `vault:create`, `debug:launch`, `debug` (isolated Obsidian driven over CDP).

### Decisions recorded
- `src/main.ts` and `eslint.config.mts` are the only allowed default exports (Obsidian requires it for the plugin class).
- Chunk `id` becomes content hash plus duplicate ordinal (not note path), so renames keep progress. Contract in 05 to be updated in Phase 1.
- Session logs are per device: `sessions/YYYY-MM.<deviceId>.json`, merged by `sessionId` on load.
- `recallScore` is `null` at levels 1–2 (not 0).
- `adapter.rename` fails when the destination exists (verified on macOS, Obsidian 1.14.4), so atomic writes use write-temp, copy to `.bak`, then write the target.
