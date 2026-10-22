# 02 Features and scope

## Tier 1 — MVP (usable end to end)
- Command and three-dot-menu entry "Type to remember" on the active note.
- Content pipeline: markdown to typeable text, chunking by heading and paragraph (30–80 words).
- **Line-by-line mode**, recall level 1 (Copy). Prompt line with an input line under it; a window of one finished line, the active line and four upcoming lines (owner decision; it was 3–4 lines in the first draft).
- Pre-session bar: preset (15 s, 30 s, 60 s, 120 s, word count 25/50/100, no limit), include/exclude toggles
  (headings, lists, quotes, tables, callouts; code blocks off by default).
- Live stats: WPM, accuracy, time, progress. Results screen.
- Forgiving matching settings (case, punctuation, backspace).
- Session summary logging to monthly files.
- Settings tab (global defaults). Grey prompt text using theme variables.

## Tier 2 — v1
- Dashboard tab: streak, due today, this week minutes, **heatmap** (metric and range toggles).
- Sidebar picker: tree of opted-in notes with headings, multi-select, filters (due, weak, new).
- Opt-in: frontmatter property `type-to-remember: true`, tag `#remember`, or menu action "Add to type to remember". Practising a note directly never requires opt-in; opt-in feeds the picker and random pools.
- **Random practice** with include/exclude folders, tag filters, saved presets, live pool size.
- Random modes: true random, weighted (default), neglected first, shuffle bag.
- **Spaced repetition** per chunk and note (see 08).
- Recall levels 2 (Fade), 3 (Hint) in line-by-line mode.

## Tier 3 — Later
- **Chat / bottom input mode** with levels 3–5 (Hint, Cloze, Blind) and a compare/diff view.
- **Inline (Monkeytype) mode** for levels 1–2.
- Mistake replay, mix mode (chunks from many notes), zen mode.
- Topic heatmap (folders or tags by week), weak-word tracking.
- Stats export to a note (markdown table, Bases/Dataview-friendly).
- Optional AI helpers: generate cloze deletions, pick key sentences.
- Mobile (hidden input fix, IME handling).

## Explicitly rejected
- Per-keystroke storage; global WPM comparison across modes; editing notes during practice.
