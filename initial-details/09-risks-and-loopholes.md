# 09 Risks and loopholes (with agreed mitigations)

| # | Risk | Mitigation |
|---|---|---|
| 1 | Typing is copying, not remembering | Recall ladder (levels 2–5); recall score; grade caps at levels 1–2 |
| 2 | Markdown syntax is noise to type | Extraction pipeline strips syntax by default; code and tables opt-in |
| 3 | Long notes are demoralising | Chunking (30–80 words); presets; progress bar per note |
| 4 | Not all notes deserve practice | Opt-in via property, tag, or menu; exclusion folders |
| 5 | No forgetting model | Spaced repetition scheduler; due list on dashboard |
| 6 | Exact matching too harsh | Forgiving matching settings; normalisation of quotes, case, spaces |
| 7 | WPM not comparable across notes or modes | Track per mode; scheduling uses accuracy and recall only; heatmap uses minutes or quality-weighted |
| 8 | Keystroke capture clashes with Obsidian hotkeys | Real focused input; stop propagation only while focused |
| 9 | Editing notes mid-practice, or notes edited later | Read-only practice view; content-hash identity; "updated" flag; grace period before pruning |
| 10 | Heatmap gaming (key mashing) | Min accuracy and min length to qualify; configurable |
| 11 | Midnight and timezone errors | "Day starts at" setting; store local time with offset |
| 12 | Data growth | One summary per session; monthly files; daily rollups after 12 months |
| 13 | Sync conflicts across devices | Append-only monthly files, unique session ids, merge on load, atomic writes |
| 14 | Theme clashes | CSS variables only; test light, dark, two community themes |
| 15 | Empty or tiny pools, unsuitable notes | Live pool size, min length, skip code-only or table-only notes |
| 16 | Renamed or moved folders break presets | Rename and delete listeners; flag missing paths |
| 17 | Large vaults slow | Cached index, incremental update, lazy dashboard |
| 18 | Modes have different logic, scores differ | Per-mode state machines; shared chunk-in / summary-out contract; `wpmKind` field |
| 19 | IME and non-Latin input | Handle composition events; desktop Latin first; document limitations; test CJK and accents |
| 20 | Line breaks vary with pane width | Lines are cut to the measured pane width and cut again on resize (history, and the line being typed on while it fits, never change); a "short lines" option keeps the word-count layout |
| 21 | Accessibility (colour-only feedback, motion) | Non-colour error cues; reduced-motion; contrast checks |
| 22 | Scope creep from three modes and many features | Strict phases; line-by-line only until Phase 6; owner approval per phase |
| 23 | Performance of live matching on long chunks | Chunk caps; incremental diff; no re-render of full text per keystroke |
| 24 | Corrupt or partially written data files | Atomic write, `.bak`, schema versions, safe fallback |

## Things to keep honest
- Level 1–2 improves fluency, not recall. The UI must not claim otherwise.
- Estimated WPM in chat mode must be labelled as estimated.
- Streaks should encourage, not punish; keep the freeze option.
