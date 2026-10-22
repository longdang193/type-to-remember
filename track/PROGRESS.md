# Progress

| Phase | Status |
|---|---|
| 0 Scaffold | Done 2026-10-22 |
| 1 Content pipeline, line-by-line, session logging | Done 2026-10-22, awaiting review |
| 2 Trigger, pre-session bar, settings, opt-in | Not started |
| 3–9 | Not started |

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
