# 05 Data contracts

Fixed interfaces between layers. Implement as TypeScript types in `src/core/types.ts`. Described here as tables.

## Chunk (output of content pipeline)
| Field | Type | Notes |
|---|---|---|
| id | string | `contentHash` plus a duplicate ordinal within the note (`<hash>:<n>`). Not the path, so renames keep progress (decided Phase 1) |
| notePath | string | Vault-relative path at time of extraction |
| headingPath | string[] | e.g. ["Networking", "TCP"] |
| text | string | Typeable text, after extraction rules |
| wordCount | number | 30–80 target; body words only, a typed heading line is not counted |
| keyTerms | string[] | For cloze; empty until Phase 7, when extraction records the marks |
| contentHash | string | Hash of text only (for edit tracking) |
| index | number | Order within note |

## Session summary (output of any typing mode)
| Field | Type | Notes |
|---|---|---|
| sessionId | string | Unique (uuid-like), for merge on sync |
| startedAt | ISO timestamp | Local time with offset |
| endedAt | ISO timestamp | |
| dayKey | string | Local date after applying "day starts at" setting |
| mode | enum | "line" / "inline" / "chat" |
| level | 1–5 | Recall level |
| preset | string | e.g. "time-60", "words-50", "none" |
| activeSeconds | number | Excludes pauses |
| chunks | array | Per chunk: chunkId, notePath, contentHash, words typed, accuracy, errors (count), recallScore (null at levels 1 and 2, never 0) |
| netWpm / rawWpm | number | |
| wpmKind | enum | "live" / "estimated" |
| accuracy | number | 0–1 |
| qualifies | boolean | Passed min accuracy and min length (for heatmap and streak) |
| source | enum | "note" / "multi" / "random" / "drill" (a key drill: its chunks belong to no note) |
| weakKeys | array | Optional, `{ key, strokes, errors, avgMs }`, at most 10 keys: the most often wrong, then clearly slow ones (Phase 7c, owner approved). An aggregate per session, not a keystroke sequence |
| weakWords | array | Optional, `{ word, errors }`, top mistyped words (cap at 10). Discarded with a restarted chunk attempt |

## Storage layout (inside the plugin's own folder)
- `data.json` — settings, saved presets, small state (index version, last-used options).
- `sessions/YYYY-MM.<deviceId>.json` — append-only `{ schemaVersion, sessions }` for that month, **one file per device** so a sync service never sees two devices change the same file (decided Phase 1). Loading merges every file for the month by `sessionId`. The device id is kept in local storage, not in synced data. The month comes from `dayKey`.
- ~~`chunk-state.json`~~ — dropped in Phase 6 (owner approved): the schedule is derived by replaying the session files (see 08), so there is nothing to merge or lose. `ChunkResult.completed` (optional) marks a chunk typed to the end.
- `daily-rollup.json` — optional totals per day for sessions older than 12 months, so old months can be archived.
- Every file has a `schemaVersion` and a migration function.

## Rules
- Never store per-keystroke data. One summary per session.
- Session files are append-only. Merge on load by `sessionId`; ignore duplicates.
- Writes are serialised and safe. Obsidian's `adapter.rename` fails when the target exists (verified 1.14.4), so: write a complete `.tmp`, copy the old file to `.bak`, write the target, delete the `.tmp`. On a parse failure the file is kept as `.corrupt`, a leftover `.tmp` or `.bak` is used, and reading never throws.
- Paths in saved presets are updated on `vault.on('rename')`; on `delete`, flag the entry rather than delete silently.
- Notes opt-in is stored in the note (frontmatter or tag), not duplicated in plugin data, except the menu action which writes the frontmatter property only after explicit user action.

## Settings (global defaults)
Mode, level, preset, include/exclude toggles, strictness settings, min accuracy for qualifying (default 70%), min session length
(default 20 s), day starts at (default 04:00), heatmap metric and range, streak freeze on/off, random mode default,
min note length (default 20 typeable words), key bindings, theme-following options.
