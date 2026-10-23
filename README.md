# Type to Remember

Practise recall by typing your own notes. Type to Remember turns a note into short typing exercises (in the style of Monkeytype), so you actively retrieve what you wrote instead of re-reading it. Spaced repetition, a progress heatmap and random practice are planned.

Status: early development. Desktop only (Obsidian 1.13.4 or later).

## Using it
1. Open a note and run **Start on current note** from the command palette, or open the note's three-dot menu and choose **Type to remember**.
2. Choose a length and what to include (headings, lists, quotes, tables, callouts, code) in the bar at the top, then start typing the grey text. The timer starts on your first keystroke.
3. Esc pauses. Tab restarts the current chunk. When the session ends you see net and raw WPM, accuracy and the words you mistyped.

More options are in **Settings > Type to Remember**: where the typing line sits (under the active line or below all lines), matching rules (case, punctuation, backspace, stop on error), what counts towards streaks, and when your day starts.

Typing the text with the prompt in view builds fluency; it is not a test of recall.

### Note picker
Open it with the **Open note picker** command. It lists your opted-in notes in a tree, with their headings. Click a note or heading to practise just that; tick several (even in different folders) and choose **Practise selected** for one combined session. Search finds notes and headings; the **New** and **Updated** filters show what you have not practised yet and what you have edited since. It follows renames, moves and deletions.

### Dashboard
Open it from the ribbon icon or the **Open dashboard** command. It shows your current and longest streak, minutes this week, and a calendar of the last 3, 6 or 12 months by minutes, words, chunks or quality (minutes multiplied by accuracy). Choose a day to see its sessions and jump to the notes. Only sessions that meet the accuracy and length thresholds count towards the calendar and streaks.

### Opting notes in
Notes you want in future pickers and random pools can be opted in three ways: the frontmatter property `type-to-remember: true`, the tag `#remember`, or the three-dot menu item **Add to type to remember** (or the command **Opt in current note**), which adds the property. You can practise any note without opting it in.

## Privacy and what it touches
- No network requests, accounts, payments, ads or telemetry.
- Practice reads your notes and never changes them. The one exception is the opt-in action above, which adds a single frontmatter property, and only when you choose it.
- It stores settings and one summary per session (no keystrokes) in its own plugin folder inside your vault's configuration folder. Nothing is written outside the vault.

## Development
```sh
npm install
npm run build        # type-check and production build
npm test             # Vitest
npm run lint         # ESLint and stylelint
npm run vault:create # throwaway test vault in dev/testvault
npm run debug:launch # isolated Obsidian on a scratch copy, then: npm run debug -- status
```

Licence: MIT.
