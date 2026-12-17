# 07 Dashboard and UI

## Entry points
- Three-dot menu on a note: "Type to remember" (and "Add to type to remember" when not opted in; sentence case is required by the plugin linter). Shown only for the three-dot menu, not the file explorer.
- Command palette: Start on current note, Open dashboard, Random practice, Practise due notes.
- Ribbon icon opens the dashboard.

## Practice view
- Own tab (ItemView). Calm, centred column, readable width, theme-aware.
- **Pre-session bar at the top** (like Monkeytype): time/word presets, "no limit", level selector, mode selector (once multiple exist),
  and toggles for headings, lists, quotes, tables, callouts, code blocks. Collapsible so it stays light.
- **Gear icon top right** opens the matching options (case, strict punctuation, backspace, stop on error). Everything else is in the plugin's settings tab. The bar and the settings tab edit the same stored settings (decided Phase 2), so there is no separate "last used" layer. Controls are disabled while typing and enabled when paused, on the results screen and before the first keystroke; the bar collapses on the first keystroke.
- Esc pauses. Tab moves to the next unfinished sentence; Shift+Tab moves to the previous. Paused input keeps normal focus traversal. Restart chunk is an explicit control.
- Prompt text in mild grey with spaces shown as centre dots; correct text normal; errors in the theme's error colour (red letter, or red dot for a wrong space), with no box or underline. Line practice uses one Inline prompt and input surface. Caret visible, respects reduced-motion.
- Live row: time, WPM, accuracy, progress through chunk and note. Minimal and unobtrusive while typing.
- Results screen: net WPM, raw WPM, accuracy, weak words, "retype mistakes", "next chunk", "back to dashboard". Show per-chunk recall score if applicable.
- Esc to pause, Tab/Shift+Tab to navigate sentences, Enter on results to continue. Keyboard-first.
- Accessibility: sufficient contrast, screen-reader label for progress. The original spec asked for a non-colour error cue (underline or marker). The owner chose a Monkeytype-style look instead, so a wrong letter is marked by colour alone; wrong spaces are also marked by their dot. Revisit if a non-colour cue is wanted (for example a bold or underlined wrong letter, switchable in settings).

## Dashboard (main tab)
Top to bottom:
1. Header strip: current streak (with longest) and minutes this week. A due card (count, Practise due notes, due and weak list) sits above the header strip (Phase 6).
2. **Heatmap** (GitHub-style): metric toggle (minutes, words, chunks reviewed, quality), range toggle (3/6/12 months). Quality is minutes multiplied by accuracy.
   Tooltip with date, minutes, words, avg WPM, accuracy, notes practised. Click a day to list sessions; click a session to open the note.
   Colours from `--interactive-accent` with opacity steps. "Day starts at" respected.
3. **Random practice panel**: include/exclude folder tree, tag filters, mode (true random / weighted / neglected first / shuffle bag),
   count (one note or N chunks), saved presets, live pool size, a large "Surprise me" button.
4. Due and weak notes list.
5. Per-note strength bars and WPM trend (collapsible; WPM trends are per mode).
6. Later: topic heatmap (folders or tags by week).

## Home page, note panel and queue (replaces the left sidebar picker, owner decision)
The left-sidebar picker was dropped. The dashboard became the home page with three tabs: Overview, Practise (the picker below, with more room) and Queue. A right-sidebar note panel follows the current note (headings with checkboxes, status, queue and opt-in buttons). One practice tab only, and a running session pauses when hidden. Queue rules: see 08 and the README. The picker notes below still describe the tree and its rules.

## Practise tab (was: sidebar picker)
- Tree: folders > notes > headings of opted-in notes, with a search box.
- Click a note or heading to start; checkboxes for multi-select and a "Practise selected" button.
- Filters: All, New and Updated now; Due and Weak join with the scheduler in Phase 6. Badges are text: "new", "updated", "too short" and chunk and word counts (in the tooltip when the sidebar is narrow). Strength bars arrive in Phase 6.
- Reuses the same tree component as the random panel's folder filter (a generic virtualised tree).

### Decisions made in Phase 4
- Only opted-in notes are listed; any note can still be practised directly from its menu. Obsidian's "Excluded files" setting has no public API, so the picker does not honour it.
- Headings shown are those that contain typeable text, taken from the note's chunks. A tiny section merged into the previous chunk belongs to that chunk's first heading and has no row of its own.
- A heading checkbox selects that section and its sub-headings. A selected note, or a selected parent heading, locks the headings beneath it (shown ticked, not changeable); clear the parent to pick sections.
- A folder checkbox acts on the notes the current search and filter show, and never on notes too short to practise. A folder is "mixed" when only some are chosen.
- New means no chunk of the note was ever typed in a qualifying session. Updated means a chunk you typed has since changed or gone and there is now a chunk you have not typed. Both come from the session history, so changing the content toggles (which changes chunk text) can make practised notes read as updated until Phase 6 settles chunk identity.
- Notes are practised in the order the tree shows them. The Practise button states the size ("Practise 12 notes") and the footer estimates the time at 40 wpm.
- A selection is saved in the tab for up to 100 notes; larger ones are used but not kept across a restart.
- Renames are recorded as they happen (a per-device `aliases.<deviceId>.json`), so history written under an old path, including practised status and the dashboard's note links, follows the note. Renames made while Obsidian is closed cannot be seen.
- Open practice tabs follow their note when it is renamed or moved.

## Empty and edge states (design these)
No opted-in notes (explain how to opt in); empty pool; note too short; deleted note referenced in history (show as "missing", keep stats);
first run with no sessions (hide heatmap noise, show a friendly start prompt).

## Styling
Single `styles.css`, prefixed `ttr-`. Only CSS variables. Test light, dark, and at least two popular community themes.

## Decisions made in Phase 3
- The week starts on Monday by default (setting: Monday or Sunday); it drives the calendar layout and "this week".
- The calendar and streaks count only sessions whose stored `qualifies` is true. The value is fixed when a session is saved, so changing a threshold later affects new sessions only.
- The day list shows every session on a day, with a badge on those that do not count.
- Notes are stored by path at the time of the session. A renamed or deleted note shows as "missing" in the day list; the stats are kept. Phase 4's note index can resolve renames through chunk hashes.
- Sessions saved on another device appear when the dashboard is opened or focused, or through the refresh button; there is no typed API for plugin-folder file events.
- Day cells are buttons with one tab stop and arrow-key movement; each carries its full description as its accessible label, and a shared tooltip repeats it visually.
