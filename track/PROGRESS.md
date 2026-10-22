# Progress

| Phase | Status |
|---|---|
| 0 Scaffold | Done 2026-10-22 |
| 1 Content pipeline, line-by-line, session logging | Done 2026-10-22, awaiting review |
| 2 Trigger, pre-session bar, settings, opt-in | Done 2026-10-22, awaiting review |
| 3 Dashboard and heatmap | Done 2026-10-22, awaiting review |
| 4–9 | Not started |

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
